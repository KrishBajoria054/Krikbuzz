import assert from "node:assert/strict";
import { test } from "node:test";
import { distribution, playerInfo, simulate } from "../dist/cricket/form.js";
import data from "../dist/cricket/form.json" with { type: "json" };

const sum = xs => xs.reduce((n,x) => n+x, 0);

test("the pre-match sample covers both XIs and legal 20-over plans", () => {
  assert.equal(Object.keys(data.players).length, 22);
  for (const team of ["India", "Australia"]) {
    const plan = [];
    for (const p of Object.values(data.players).filter(p => p.side === team)) {
      assert.equal(sum(p.batting.flatMap(row => row.filter((_,i) => i !== 7))), p.faced);
      assert.equal(sum(p.bowling.flatMap(row => row.slice(0,7))), p.legal);
      assert.ok(p.overs.length <= 4);
      for (const n of p.overs) {
        assert.equal(plan[n-1], undefined);
        plan[n-1] = p.name;
      }
    }
    for (let i=0; i<20; i++) {
      assert.ok(plan[i]);
      assert.notEqual(plan[i], plan[i-1]);
    }
  }
  const { form } = playerInfo({ id: "f29185a1", name: "Abhishek Sharma" });
  assert.equal(form.average, 36.96);
  assert.equal(form.strikeRate, 192.2);
});

test("batter, bowler and phase each affect the distribution and free hits remove wickets", () => {
  const power = distribution("f29185a1", "e1b9f3a9", 1);
  assert.ok(power[5] > distribution("b4b99816", "e1b9f3a9", 1)[5]);
  assert.notDeepEqual(power, distribution("f29185a1", "3b53243a", 1));
  assert.notDeepEqual(power, distribution("f29185a1", "e1b9f3a9", 7));
  assert.notDeepEqual(distribution("f29185a1", "e1b9f3a9", 15), distribution("f29185a1", "e1b9f3a9", 16));
  for (const batter of Object.keys(data.players)) {
    for (const [id, bowler] of Object.entries(data.players)) {
      for (const over of bowler.overs) {
        const weights = distribution(batter, id, over);
        const free = distribution(batter, id, over, true);
        assert.equal(free[6], 0);
        assert.deepEqual(free.slice(7), weights.slice(7));
        for (const values of [weights, free]) {
          assert.ok(values.every(n => n >= 0 && Number.isFinite(n)));
          assert.ok(Math.abs(sum(values)-1) < 1e-10);
        }
      }
    }
  }
});

test("actual samples have the expected event frequencies", () => {
  const expected = distribution("3d8feaf8", "462411b3", 2);
  const hist = Array(9).fill(0);
  const kinds = new Set();
  for (let i=0; i<10000; i++) {
    const draws = [(i + 0.5) / 10000, (i % 100) / 100];
    const b = simulate("3d8feaf8", "462411b3", 2, false, () => draws.shift());
    if (b.isWicket) kinds.add(b.dismissal);
    const event = b.isWicket ? 6 : b.extra === "wide" ? 7 : b.extra === "noBall" ? 8 :
      [0,1,2,3,4,6].indexOf(b.batRuns);
    hist[event]++;
  }
  assert.ok(kinds.size >= 3);
  hist.forEach((n, i) => assert.ok(Math.abs(n/10000 - expected[i]) <= 0.000101));
});
