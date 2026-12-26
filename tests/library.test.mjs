// The public library: what other apps call.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analysePose, MEASUREMENTS } from '../lib/index.js';

const load = (view) => {
  const d = JSON.parse(fs.readFileSync(new URL(`./fixtures/squat-model-${view}-landmarks.json`, import.meta.url), 'utf8'));
  const results = d.frames.map((f) => f && { worldLandmarks: [f.world], landmarks: [f.image.map((p, i) => ({ ...p, z: 0, visibility: f.vis[i] }))] });
  return [results, { fps: d.fps, personHeight: 1.75, videoWidth: d.vw, videoHeight: d.vh }];
};

test('a squat from the side gives a deep knee bend and one value per frame', () => {
  const [results, options] = load('side');
  const run = analysePose(results, options);
  assert.equal(run.camera, 'side');
  const deepest = Math.max(...run.measurements.kneeBend.left);
  assert.ok(deepest > 85 && deepest < 115, `${deepest}`);
  assert.deepEqual(Object.keys(run.measurements).sort(), Object.keys(MEASUREMENTS).sort());
  for (const [id, m] of Object.entries(run.measurements)) for (const s of MEASUREMENTS[id].sided ? [m.left, m.right] : [m]) assert.equal(s.length, run.times.length, id);
  assert.equal(run.joints.length, run.times.length);
});
test('what a front view cannot measure is null, not a wrong number', () => {
  const run = analysePose(...load('front'));
  assert.equal(run.camera, 'front-or-back');
  assert.ok(run.measurements.kneeBend.left.every((v) => v === null));
  assert.ok(run.measurements.kneeInOut.left.some((v) => v !== null));
});
test('the result is plain data and the input is left alone', () => {
  const [results, options] = load('side');
  const before = JSON.stringify(results), run = analysePose(results, options);
  assert.equal(JSON.stringify(results), before);
  assert.deepEqual(JSON.parse(JSON.stringify(run)), run);
});
test('missing frames are trimmed at the start and filled in the middle, and times still match the video', () => {
  const [results, options] = load('side');
  const run = analysePose([null, { landmarks: [], worldLandmarks: [] }, undefined, ...results.slice(0, 20), null, ...results.slice(21)], options);
  assert.ok(Math.abs(run.times[0] - 3 / 30) < 1e-9);
  assert.equal(run.times.length, results.length);
});
test('mistakes get a clear message', () => {
  const [results, options] = load('side');
  assert.throws(() => analysePose(results, { ...options, personHeight: 175 }), /personHeight \(in metres\)/);
  assert.throws(() => analysePose(results), /fps/);
  assert.throws(() => analysePose({}, options), /array/);
  assert.throws(() => analysePose(Array(30).fill(null), options), /No athlete/);
});
