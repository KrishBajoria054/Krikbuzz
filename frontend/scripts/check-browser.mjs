import { chromium, expect } from "@playwright/test";
import { checkPush } from "./check-push.mjs";
import { checkVoice } from "./check-voice.mjs";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { app } from "../../backend/dist/app.js";
import { getDatabase } from "../../backend/dist/db.js";
import { attachHub } from "../../backend/dist/live/hub.js";
import { advance, testMatch } from "../../backend/test/db/match-fixture.js";

process.env.CHAT_MODERATOR = "local";
process.env.MATCH_AI = "off";
const email = "web-" + randomUUID() + "@example.invalid";
const password = randomUUID();
const cleanup = [];
const db = getDatabase();

try {
  const id = await testMatch({ after: (fn) => cleanup.push(fn) }, 2);
  // Only this test server maps the demo alias to our own short game. No posts
  // or predictions are written in the public demo, and time advances on demand.
  const server = createServer((req, res) => {
    // The development proxy varies static modules by Origin. Exercise the same cache key here.
    if (req.url.startsWith("/assets/")) res.setHeader("Vary", "Origin");
    req.url = req.url.replace("/api/matches/demo/", "/api/matches/" + id + "/");
    app(req, res);
  });
  attachHub(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanup.push(() => new Promise((resolve) => server.close(resolve)));
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });
  cleanup.push(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const play = async (...draws) => {
    for (const draw of draws) await advance(id, "admin", () => draw);
  };
  await play(0.8, 0.4);
  // Fail the initial snapshot once, then simulate a transport loss between balls.
  await page.route("**/api/matches/demo/centre", (route) => route.abort(), { times: 1 });
  await page.addInitScript(() => {
    const NativeSocket = window.WebSocket;
    window.WebSocket = class extends NativeSocket {
      constructor(...args) {
        super(...args);
        window.scoreSocket = this;
      }
    };
  });
  await page.goto("http://127.0.0.1:" + server.address().port);
  await expect(page.locator(".notice")).toContainText("unavailable");
  await button("Retry").click();
  await expect(page.locator(".live-tag")).toHaveText("Live");
  await expect(page.locator(".runs")).toContainText("5/0");
  for (const width of [320, 360, 390, 430, 768, 820, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const el of await page.locator(".panel, .tabs, .score-banner, .header-inner").all()) {
      expect(
        await el.evaluate((e) => e.scrollWidth - e.clientWidth),
        "Overflow at " + width,
      ).toBeLessThanOrEqual(1);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".match-context")).toContainText("Partnership 5 (2)");
  await button("Scorecard").click();
  await button("Playing XIs").click();
  await expect(dialog.locator("tbody tr")).toHaveCount(11);
  await expect(dialog.locator("tbody tr").first()).toContainText("Abhishek Sharma");
  await expect(dialog.locator("tbody tr").first()).toContainText("192.20");
  await dialog.getByRole("button", { name: "Australia" }).click();
  await expect(dialog.locator("tbody tr")).toHaveCount(11);
  await expect(dialog).toContainText("Adam Zampa");
  await page.setViewportSize({ width: 320, height: 844 });
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".totals")).toContainText("5/0");
  await button("Commentary").click();
  await page.getByLabel("Filter deliveries").selectOption("Boundaries");
  await expect(page.locator(".delivery")).toHaveCount(1);
  await button("Live").click();
  await button("Ask the match").click();
  await button("Top scorer?").click();
  await expect(page.locator(".answer")).toContainText("Abhishek Sharma");
  await checkVoice(browser, page.url());
  await button("Sign in").click();
  await button("New here? Create an account").click();
  await dialog.getByLabel("Name").fill("Browser Fan");
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByLabel("Password").fill(password);
  await button("Create account").click();
  await expect(dialog).not.toBeVisible();
  await button("Predictions").click();
  await dialog.getByRole("button", { name: "0–5" }).click();
  await dialog.getByRole("button", { name: "Lock prediction" }).click();
  await expect(dialog).toContainText("Prediction locked");
  await page.keyboard.press("Escape");
  await play(0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  await button("Leaderboard").click();
  await expect(dialog).toContainText("10 pts");
  await button("Close").click();
  await button("Fan chat").click();
  await page.getByLabel("Message", { exact: true }).fill("Great shot!");
  await button("Send message").click();
  await expect(page.getByRole("log")).toContainText("Great shot!");
  await page.getByLabel("Message", { exact: true }).fill("You are trash");
  await button("Send message").click();
  await expect(page.locator(".chat [role=alert]")).toContainText("respectful");
  await button("Dark theme").click();
  await page.reload();
  await expect(button("Light theme")).toBeVisible();
  await button("Browser Fan").click();
  await button("Sign out").click();
  await button("Sign in").click();
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByLabel("Password").fill(password);
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(button("Browser Fan")).toBeVisible();
  await page.evaluate(() => window.scoreSocket.close(4000, "Test network drop"));
  await play(0.9);
  await expect
    .poll(() => page.evaluate(() => new URL(window.scoreSocket.url).searchParams.get("since")))
    .toBe("12");
  await expect(page.locator(".match-info")).toContainText("Australia won");
  // The chase-ending delivery arrived over WebSocket after the last HTTP snapshot.
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const context = page.context();
  const cached = await page.evaluate(async () => {
    const keys = (await caches.keys()).filter(k => k.startsWith("krikbuzz-shell-"));
    const shell = await caches.open(keys[0]);
    return (await shell.keys()).map(request => new URL(request.url).pathname);
  });
  expect(cached).toContain("/offline.html");
  expect(cached).toContain("/manifest.webmanifest");
  expect(cached.some(url => url.startsWith("/api/"))).toBe(false);
  const savedGame = () => page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open("krikbuzz");
    open.onsuccess = () => {
      const read = open.result.transaction("scores").objectStore("scores").get("demo-v1");
      read.onsuccess = () => { open.result.close(); resolve(read.result); };
      read.onerror = () => reject(read.error);
    };
    open.onerror = () => reject(open.error);
  }));
  await expect.poll(async () => (await savedGame())?.lastSeq).toBe(13);
  const saved = await savedGame();
  expect(saved.balls).toHaveLength(13);
  expect(JSON.stringify(saved)).not.toContain(email);
  expect(JSON.stringify(saved)).not.toContain("Great shot!");
  await context.setOffline(true);
  await expect(page.locator(".live-tag")).toHaveText("Offline");
  const offline = await page.reload();
  expect(offline.fromServiceWorker()).toBe(true);
  await expect(page.locator(".saved-score time")).toHaveAttribute("datetime", saved.balls.at(-1).createdAt);
  await expect(page.locator(".match-info")).toContainText("Australia won");
  await expect(button("Predictions")).toBeDisabled();
  await expect(button("Fan chat")).toHaveCount(0);
  await expect(page.locator(".ask")).toHaveCount(0);
  await expect(page.locator(".innings-select button")).toHaveCount(2);
  await page.locator(".innings-select button").first().click();
  await expect(page.locator(".totals")).toContainText("5/0");
  await expect(page.locator(".players").first().locator("tbody tr")).toHaveCount(11);
  await button("Commentary").click();
  await expect(page.locator(".delivery")).toHaveCount(1);
  await page.setViewportSize({ width: 320, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  // The next game starts while this fan has no connection.
  await play(0.96, 0);
  await context.setOffline(false);
  await expect(page.locator(".live-tag")).toHaveText("Live");
  expect(await page.evaluate(() => new URL(window.scoreSocket.url).searchParams.get("since"))).toBe("13");
  await expect(button("Browser Fan")).toBeVisible();
  await expect.poll(async () => (await savedGame()).lastSeq).toBe(15);
  expect((await savedGame()).balls.map(b => b.seq)).toEqual([14, 15]);
  await expect(page.locator(".delivery")).toHaveCount(2);
  await expect(page.locator(".runs")).toContainText("1/0");
  await expect(page.locator(".match-info")).toContainText("Australia are batting first");
  // Storage may have been cleared independently of the service worker.
  await context.setOffline(true);
  await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open("krikbuzz");
    open.onsuccess = () => {
      const tx = open.result.transaction("scores", "readwrite");
      tx.objectStore("scores").clear();
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
    open.onerror = () => reject(open.error);
  }));
  await page.reload();
  await expect(page.locator(".notice")).toContainText("Connect once");
  await expect(page.locator(".runs")).toHaveCount(0);
  await context.setOffline(false);
  await expect(page.locator(".live-tag")).toHaveText("Live");
  await expect(page.locator(".runs")).toContainText("1/0");
  await checkPush(browser, page.url(), id);

  // Enable the automatic-match clock only for this drill. No worker is running.
  process.env.SIMULATOR_MATCH_ID = id;
  process.env.SIMULATOR = "on";
  await play(0);
  await page.reload();
  await expect(page.locator(".live-tag")).toHaveText("Live");
  const beforeDelay = await page.locator(".runs").textContent();
  await page.evaluate(() => { window.beforeDelay = window.scoreSocket; });
  await expect(page.locator(".live-tag")).toHaveText("Delayed", { timeout: 9000 });
  await expect(page.getByRole("status").filter({ hasText: "Score updates delayed" })).toBeVisible();
  await expect(page.locator(".runs")).toHaveText(beforeDelay);
  await expect(button("Browser Fan")).toBeDisabled();
  await page.evaluate(() => window.scoreSocket.close());
  await expect.poll(() => page.evaluate(() => window.scoreSocket !== window.beforeDelay &&
    window.scoreSocket.readyState === WebSocket.OPEN)).toBe(true);
  await expect(page.locator(".live-tag")).toHaveText("Delayed");
  await play(0.4);
  await expect(page.locator(".live-tag")).toHaveText("Live");
  await expect(page.locator(".runs")).toContainText("2/2");
  await expect(button("Browser Fan")).toBeEnabled();
  expect(errors).toEqual([]);
  console.log(
    "Passed initial failure, reconnect, layout, score, commentary, Q&A, auth, prediction, ranking, chat, theme, offline reload, session recovery, game rollover and delayed-score recovery.",
  );
} finally {
  for (const fn of cleanup.reverse()) await fn();
  await db.user.deleteMany({ where: { email } });
  await db.$disconnect();
}
