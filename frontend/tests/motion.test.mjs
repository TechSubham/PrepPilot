import assert from "node:assert/strict";
import test from "node:test";
import {
  countdown,
  landing,
  localMinute,
  resisted,
  springStep,
} from "../src/lib/motion.ts";

test("the same drag can coast one or two cards depending on release speed", () => {
  assert.equal(landing(0.28, 0, 2), 0);
  assert.equal(landing(0.28, 0.002, 2), 1);
  assert.equal(landing(0.28, 0.006, 2), 2);
  assert.equal(landing(1.72, -0.002, 2), 1);
  assert.equal(landing(0.28, -0.02, 2), 0);
  assert.equal(landing(1.68, 0.02, 2), 2);
});

test("each edge travels at half speed and the spring settles at different frame rates", () => {
  assert.equal(resisted(-0.5, 2), -0.25);
  assert.equal(resisted(1.5, 2), 1.5);
  assert.equal(resisted(2.5, 2), 2.25);
  for (const hz of [30, 60, 120]) {
    for (const [start, target] of [
      [-0.25, 0],
      [2.25, 2],
      [0.55, 2],
    ]) {
      let state = { position: start, speed: 0 };
      for (let i = 0; i < hz; i++)
        state = springStep(state.position, state.speed, target, 1 / hz);
      assert.ok(Math.abs(state.position - target) < 0.00001);
      assert.ok(Math.abs(state.speed) < 0.001);
    }
  }
});

test("practice time uses the local wall clock and countdown handles day boundaries", () => {
  const date = new Date(2027, 0, 2, 16, 3);
  assert.equal(localMinute(date.getTime()), "2027-01-02T16:03");
  assert.equal(countdown(90061000, true), "1d 01:01:01");
  assert.equal(countdown(90061000, false), "1d 1h");
  assert.equal(countdown(56001, false), "00:57");
  assert.equal(countdown(-5, true), "Practice time");
});
