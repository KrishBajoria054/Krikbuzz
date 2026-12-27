import { expect } from "@playwright/test";
import { configurePush, device } from "../../backend/test/push-fixture.js";
import { advance } from "../../backend/test/db/match-fixture.js";
import { sendWickets } from "../../backend/dist/push/worker.js";

// Use a synthetic browser subscription and capture the outgoing payload locally.
// The test never contacts a push provider or displays a system notification.
export async function checkPush(browser, url, id) {
  const publicKey = configurePush();
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const button = name => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const bell = button("Wicket alerts");
  try {
    await page.addInitScript(sub => {
      let active = false;
      ServiceWorkerRegistration.prototype.showNotification = async (title, options) => {
        window.testAlert = { title, options };
      };
      Object.defineProperty(Notification, "permission", { get: () => "default" });
      const current = {
        toJSON: () => sub,
        unsubscribe: async () => { active = false; return true; },
      };
      PushManager.prototype.getSubscription = async () => active ? current : null;
      PushManager.prototype.subscribe = async options => {
        window.subscribeOptions = options;
        if (!window.allowPush) throw new DOMException("Denied", "NotAllowedError");
        active = true;
        return current;
      };
    }, device());
    await page.goto(url);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await bell.click();
    await expect(button("Turn on alerts")).toBeEnabled();
    expect(await page.evaluate(() => window.subscribeOptions)).toBeUndefined();
    await button("Turn on alerts").click();
    await expect(dialog).toContainText("weren’t allowed");
    await page.evaluate(() => { window.allowPush = true; });
    await button("Turn on alerts").click();
    await expect(dialog).toContainText("alerts are on");
    expect(await page.evaluate(() => window.subscribeOptions)).toEqual({
      userVisibleOnly: true, applicationServerKey: publicKey,
    });
    await button("Test notification").click();
    await expect(dialog).toContainText("Browser test sent");
    expect(await page.evaluate(() => window.testAlert.options.tag)).toBe("krikbuzz-wicket-test");
    await button("Close").click();
    await expect(bell).toHaveAttribute("aria-pressed", "true");
    const ball = await advance(id, "admin", () => 0.94);
    expect(ball.isWicket).toBe(true);
    const toast = page.locator(".wicket-toast");
    await expect(toast).toContainText(ball.batsman);
    await button("Dismiss wicket alert").click();
    await expect(toast).toHaveCount(0);
    const pushes = [];
    await sendWickets(id, async (_, data) => { pushes.push(data); });
    expect(pushes).toHaveLength(1);

    // Run the installed worker's push and click handlers with browser side effects stubbed.
    const worker = page.context().serviceWorkers()[0];
    const observed = await worker.evaluate(async data => {
      const seen = {};
      self.registration.showNotification = async (title, options) => {
        seen.title = title;
        seen.options = options;
      };
      self.clients.matchAll = async () => [{ url: self.location.origin + "/", focus: async () => { seen.focused = true; } }];
      self.clients.openWindow = async url => { seen.opened = url; };
      async function fire(type) {
        let pending;
        self.dispatchEvent(Object.assign(new Event(type), {
          data: { json: () => JSON.parse(data) },
          notification: { close: () => { seen.closed = true; } },
          waitUntil: promise => { pending = promise; },
        }));
        await pending;
      }
      await fire("push");
      await fire("notificationclick");
      self.clients.matchAll = async () => [];
      await fire("notificationclick");
      return seen;
    }, pushes[0]);
    expect(observed.title).toContain(ball.batsman);
    expect(observed.options.body).toContain(ball.bowler);
    expect(observed.options.tag).toBe("krikbuzz-wicket-" + id + "-" + ball.seq);
    expect(observed.focused && observed.closed).toBe(true);
    expect(observed.opened).toBe(new URL("/", url).href);
    await bell.click();
    await button("Turn off alerts").click();
    await expect(dialog).toContainText("alerts are off");
    await button("Close").click();
    await expect(bell).toHaveAttribute("aria-pressed", "false");
    await advance(id, "admin", () => 0.94);
    expect(await sendWickets(id, async () => {})).toBe(0);
    await expect(toast).toHaveCount(0);
    expect(errors).toEqual([]);
    console.log("Passed push permission denial, opt-in, wicket content, notification click and opt-out.");
  } finally {
    await page.close();
  }
}
