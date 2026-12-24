// Run with: npm test
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BEATS, LENGTH, playedAt, sceneAt, span, STARTS } from "../lib/replay.ts";

const storm = JSON.parse(readFileSync(new URL("../public/replay/may-2024.json", import.meta.url)));
const when = (time) => sceneAt(storm, playedAt(Date.parse(`2024-05-${time}Z`)));
const due = (time) => when(time).forecasts.at(-1).due;

test("the beats join up and cover the whole storm", () => {
  assert.equal(Date.parse(BEATS[0].from), Date.parse(storm.start));
  assert.equal(Date.parse(BEATS.at(-1).to), Date.parse(storm.end));
  BEATS.slice(1).forEach((b, i) => assert.equal(b.from, BEATS[i].to));
  const first = BEATS.findIndex((b) => b.scene === "earth");
  assert.equal(Date.parse(BEATS[first].from), Date.parse(storm.hit));
});

test("forecasts appear only once their simulation has finished", () => {
  assert.equal(due("08T16:10"), "2024-05-10T14:00:00Z");
  assert.equal(due("08T16:30"), "2024-05-11T01:39:00Z");
  assert.equal(due("08T16:50"), "2024-05-10T12:12:00Z");
  assert.equal(due("09T20:27"), "2024-05-10T12:19:00Z");
  assert.equal(due("09T20:30"), "2024-05-10T13:03:00Z");
  assert.equal(due("09T20:50"), "2024-05-10T12:50:00Z");
});

test("the forecast runs late, then the storm hits", () => {
  assert.ok(when("10T12:49").due > 0);
  assert.ok(when("10T13:00").due < 0);
  assert.equal(due("10T16:35"), "2024-05-10T12:50:00Z");
  assert.equal(span(when("10T16:37").late), "3 hr 46 min");
});

test("activity stays low until the shock, though its 3-hour block began earlier", () => {
  assert.equal(when("10T14:59").kp, 3.667);
  assert.equal(when("10T16:35").kp, 3.667);
  assert.equal(when("10T16:35").scene, "solar");
  assert.equal(when("10T16:37").kp, 7.667);
  assert.equal(when("10T16:37").scene, "earth");
  assert.equal(when("11T00:01").kp, 9);
});

test("every point of the timeline works, in any order", () => {
  for (let at = LENGTH; at >= 0; at -= 0.1) {
    const scene = sceneAt(storm, at);
    assert.ok(Math.abs(playedAt(scene.time) - at) < 0.001);
    assert.ok(scene.forecasts.length > 0);
  }
  STARTS.forEach((s, i) => assert.equal(sceneAt(storm, s).beat, i));
});

test("spans read naturally", () => {
  assert.equal(span(28 * 3_600_000), "1 day 4 hr");
  assert.equal(span(-3 * 3_600_000), "3 hr");
  assert.equal(span(20_000), "0 min");
});
