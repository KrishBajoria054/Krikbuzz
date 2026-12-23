import assert from "node:assert/strict";
import { test } from "node:test";
import { pointsFor } from "../dist/predictions/scoring.js";
import { buckets, nextPrediction } from "../dist/predictions/window.js";

test("all three predictions across each run boundary", () => {
  for (const [runs, expected] of [
    [0, [10,3,0]], [5, [10,3,0]], [6, [3,10,3]],
    [10, [3,10,3]], [11, [0,3,10]], [36, [0,3,10]],
  ]) {
    assert.deepEqual(buckets.map(bucket => pointsFor(bucket, runs)), expected);
  }
});

test("prediction windows cross innings, completion and game boundaries", () => {
  const last = { gameNumber: 4, innings: 1, over: 18, complete: false };
  assert.deepEqual(nextPrediction(20), { gameNumber: 1, innings: 1, over: 1 });
  assert.deepEqual(nextPrediction(20, last), { gameNumber: 4, innings: 1, over: 19 });
  for (const change of [{ complete: true }, { over: 20 }]) {
    assert.deepEqual(nextPrediction(20, { ...last, ...change }), { gameNumber: 4, innings: 2, over: 1 });
    assert.deepEqual(nextPrediction(20, { ...last, innings: 2, ...change }), { gameNumber: 5, innings: 1, over: 1 });
  }
});
