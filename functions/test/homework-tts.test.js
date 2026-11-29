const test = require("node:test");
const assert = require("node:assert/strict");
const { craftSpoken, SPEAKING_RATE } = require("../homework-tts");

test("craftSpoken keeps short vocab chips bare", () => {
  assert.equal(craftSpoken("Cat", "en-US"), "Cat");
  assert.equal(craftSpoken("あ", "ja-JP"), "あ");
  assert.equal(craftSpoken("りんご", "ja-JP"), "りんご");
});

test("craftSpoken adds end punctuation to phrases", () => {
  assert.equal(craftSpoken("I don't like reading", "en-US"), "I don't like reading.");
  assert.equal(craftSpoken("わたしは がくせいです", "ja-JP"), "わたしは がくせいです。");
  assert.equal(craftSpoken("Already done.", "en-US"), "Already done.");
});

test("speaking rate is slightly under native for kids", () => {
  assert.ok(SPEAKING_RATE > 0.8 && SPEAKING_RATE < 1);
});
