import assert from "node:assert/strict";
import { test } from "node:test";
import { moderate } from "../../dist/chat/moderation.js";

process.env.CHAT_MODERATOR = "local";

test("the local model accepts cricket discussion in English, Hindi and Hinglish", async () => {
  for (const text of ["What a killer yorker!", "India will win", "Kya shot tha bhai!",
    "क्या शॉट है भाई!", "That was a terrible over", "🔥🔥"]) {
    assert.equal(await moderate(text), true, text);
  }
});

test("the model recognizes personal abuse beyond the explicit word list", async () => {
  for (const text of ["You are a pathetic excuse for a human.", "I hope you die", "You are trash"]) {
    assert.equal(await moderate(text), false, text);
  }
});
