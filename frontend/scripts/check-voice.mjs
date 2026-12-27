import { expect } from "@playwright/test";

// Exercise the real UI, HTTP route and fixture with deterministic browser speech
// events. No physical microphone or external speech service is needed in CI.
export async function checkVoice(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 760 } });
  page.setDefaultTimeout(5000);
  const errors = [], requests = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (request.url().endsWith("/api/matches/demo/ask")) requests.push(request.postDataJSON());
  });
  const button = name => page.getByRole("button", { name, exact: true });
  const input = page.getByRole("textbox", { name: "Ask the match" });
  const mic = button("Ask by voice");
  const hint = page.locator(".voice-hint");
  const answer = page.locator(".answer p");
  const result = (text, final = true) => page.evaluate(([text, isFinal]) => {
    window.mic.onresult({ results: [Object.assign([{ transcript: text }], { isFinal })] });
  }, [text, final]);
  try {
    await page.addInitScript(() => {
      window.SpeechRecognition = undefined;
      window.webkitSpeechRecognition = sessionStorage.getItem("noSpeech") ? undefined : class {
        start() {
          window.mic = this;
          this.onstart();
        }
        abort() {
          this.aborted = true;
          this.onend();
        }
      };
      window.SpeechSynthesisUtterance = class {
        constructor(text) { this.text = text; }
      };
      Object.defineProperty(window, "speechSynthesis", { value: {
        speak(line) { window.spoken = line; },
        cancel() { window.spoken.onend({ type: "end" }); window.spoken = null; },
      } });
    });
    await page.goto(url);
    await expect(mic).toBeVisible();
    expect(await page.evaluate(() => !!window.mic)).toBe(false);
    await input.fill("Draft question");
    await mic.click();
    expect(await page.evaluate(() => window.mic.lang)).toBe("en-IN");
    await result("Who is", false);
    await expect(input).toHaveValue("Who is");
    await expect(button("Ask question")).toBeDisabled();
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => window.mic.aborted)).toBe(true);
    await result("A late result");
    await expect(input).toHaveValue("Draft question");

    for (const [error, message] of [
      ["not-allowed", "microphone access"], ["no-speech", "No speech"],
      ["network", "speech service"], ["audio-capture", "Microphone unavailable"],
    ]) {
      await mic.click();
      await page.evaluate(error => window.mic.onerror({ error }), error);
      await expect(hint).toContainText(message);
      await expect(input).toHaveValue("Draft question");
    }
    await mic.click();
    await result("x".repeat(301));
    await expect(hint).toContainText("shorter");
    await mic.click();
    await button("Cancel voice input").click();
    expect(requests).toEqual([]);

    const question = "Who is the top scorer?";
    await mic.click();
    await result(question);
    await result(question);
    await expect(answer).toContainText("Abhishek Sharma");
    await expect(input).toHaveValue("Draft question");
    expect(requests).toEqual([{ question }]);
    await button("Read answer aloud").click();
    expect(await page.evaluate(() => window.spoken.text)).toBe(await answer.textContent());
    await button("Stop playback").click();
    expect(await page.evaluate(() => window.spoken)).toBeNull();

    await mic.click();
    await result("Who will win tomorrow?");
    await expect(answer).toContainText("can’t answer");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await mic.click();
    await expect(button("Cancel voice input")).toBeVisible();
    await page.context().setOffline(true);
    await expect(page.locator(".live-tag")).toHaveText("Offline");
    await expect(page.locator(".ask")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.mic.aborted)).toBe(true);
    await result("Disconnected");
    await page.context().setOffline(false);
    await expect(mic).toBeVisible();
    expect(requests).toHaveLength(2);

    await page.evaluate(() => sessionStorage.setItem("noSpeech", "1"));
    await page.reload();
    await expect(input).toBeVisible();
    await expect(mic).toHaveCount(0);
    await input.fill("Run rate?");
    await button("Ask question").click();
    await expect(answer).toContainText("15");
    expect(errors).toEqual([]);
    console.log("Passed voice questions, playback, refusal, microphone errors, cancellation, offline and text fallback.");
  } finally {
    await page.close();
  }
}
