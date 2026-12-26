// Tracking pipeline accuracy gates on ground truth, plus a regression check on real tracked footage.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { truthClips, film } from '../tools/synth.mjs';
import { makeTrials, evaluateTrial, summarise } from '../tools/evaluate.mjs';
import { postProcess } from '../src/tracking.js';
import { analyse } from '../src/analysis.js';
import { findDef } from '../src/library.js';

test('noise-free side view reconstructs a squat almost exactly', () => {
  const c = truthClips().find((x) => x.id === 'lib-lab-squat');
  const f = film(c, { view: 'side', seed: 2, noise: { px: 0, xy: 0, z: 0, collapse: 0, swaps: 0, drop: 0, depthScale: 1 } });
  const m = evaluateTrial({ clip: c, filmed: f, view: 'side', pan: false, seed: 2 });
  assert.ok(m.angleRmse < 3, `angle error ${m.angleRmse}`);
  assert.ok(m.contactAcc > 0.95, `contacts ${m.contactAcc}`);
});

test('accuracy gates on noisy filmed trials (side, front, angled and from behind; still and panning)', () => {
  const s = summarise(makeTrials().map((t) => evaluateTrial(t)));
  assert.equal(s.failed, 0);
  assert.ok(s.angleRmse < 11, `joint angles ${s.angleRmse.toFixed(1)}°`);
  assert.ok(s.valgusRmse < 4, `knee valgus ${s.valgusRmse.toFixed(1)}°`);
  assert.ok(s.contactAcc > 0.78, `contacts ${(s.contactAcc * 100).toFixed(0)}%`);
  assert.ok(s.headingErr < 15, `facing ${s.headingErr.toFixed(1)}°`);
  assert.ok(s.speedErr < 0.3, `speed ${(s.speedErr * 100).toFixed(0)}%`);
});

// MediaPipe landmarks (not video) tracked from a Pexels clip; see tests/fixtures/README.md
const raw = new URL('./fixtures/', import.meta.url);
const files = fs.existsSync(raw) ? fs.readdirSync(raw).filter((f) => f.endsWith('.json')) : [];
test('real footage regression: side-on sprint start', { skip: !files.some((f) => /sprint/i.test(f)) && 'no saved raw landmarks' }, () => {
  const d = JSON.parse(fs.readFileSync(new URL(files.find((f) => /sprint/i.test(f)), raw), 'utf8'));
  const clip = postProcess(d.frames.filter(Boolean), { fps: d.fps, height: 1.78, vw: d.vw, vh: d.vh });
  assert.match(clip.quality.camera, /panning/);
  const travel = clip.frames.at(-1).pelvis.clone().sub(clip.frames[0].pelvis).setY(0).length();
  assert.ok(travel > 3 && travel < 12, `travel ${travel}`);
  const an = analyse(clip, findDef('mc-run'));
  // contacts alternate: at least 3 separate left and 3 right stance phases
  const phases = (s) => clip.contact.filter((c, i) => c[s] && (i === 0 || !clip.contact[i - 1][s])).length;
  assert.ok(phases('L') >= 3 && phases('R') >= 3, `L ${phases('L')} R ${phases('R')}`);
  assert.equal(an.valgusSource, 'unavailable', 'side-on clip must not report knee in / out');
  assert.ok(an.S.trunkLat.every(Number.isNaN), 'or sideways lean');
});

test('an athlete who stays on one spot stands upright', () => {
  const d = JSON.parse(fs.readFileSync(new URL('squat-model-side-landmarks.json', raw), 'utf8'));
  const J = postProcess(d.frames, { fps: d.fps, height: 1.75, vw: d.vw, vh: d.vh }).frames[0];
  const feet = J.ankleL.clone().add(J.ankleR).multiplyScalar(0.5), up = J.neck.clone().sub(feet);
  const tilt = (Math.atan2(Math.abs(up.x), up.y) * 180) / Math.PI;
  assert.ok(tilt < 6, `leans ${tilt.toFixed(1)}° across the picture`);
});

test('leg bend is left blank from the front and shown from the side (issue #1)', () => {
  const squat = truthClips().find((x) => x.id === 'lib-lab-squat');
  const seen = (view) => {
    const f = film(squat, { view, seed: 2 });
    return analyse(postProcess(f.raw, { fps: f.fps, height: 1.78, hfov: f.hfov, vw: f.vw, vh: f.vh })).S;
  };
  const legs = ['kneeFlex.L', 'kneeFlex.R', 'hipFlex.L', 'hipFlex.R', 'ankleDF.L', 'ankleDF.R'];
  for (const view of ['front', 'back']) {
    const S = seen(view);
    for (const k of legs) assert.ok(S[k].every(Number.isNaN), `${view} ${k}`);
    assert.ok(S['fppa.L'].some(Number.isFinite) && S.trunkFlex.every(Number.isFinite), 'the rest still shows');
  }
  const side = seen('side');
  for (const k of legs) assert.ok(side[k].every(Number.isFinite), `side ${k}`);
});

const lowestFoot = (J) => Math.min(J.heelL.y, J.toeL.y, J.heelR.y, J.toeR.y);
test('feet stay on the floor through a squat, from the front and the side (issue #2)', () => {
  for (const view of ['front', 'side']) {
    const d = JSON.parse(fs.readFileSync(new URL(`squat-model-${view}-landmarks.json`, raw), 'utf8'));
    const clip = postProcess(d.frames, { fps: d.fps, height: 1.75, vw: d.vw, vh: d.vh });
    const highest = Math.max(...clip.frames.map(lowestFoot));
    assert.ok(highest < 0.06, `${view}: feet reach ${highest.toFixed(2)} m`);
    assert.ok(clip.contact.every((c) => c.L || c.R), `${view}: always on the ground`);
    assert.equal(analyse(clip, findDef('general')).events.landing, undefined, `${view}: no landing`);
  }
});

test('a real jump still leaves the floor and lands', () => {
  const jump = truthClips().find((x) => x.id === 'lib-lab-cmj');
  for (const view of ['front', 'side']) {
    const f = film(jump, { view, seed: 2 });
    const clip = postProcess(f.raw, { fps: f.fps, height: 1.78, hfov: f.hfov, vw: f.vw, vh: f.vh });
    assert.ok(Math.max(...clip.frames.map(lowestFoot)) > 0.2, view);
    assert.ok(analyse(clip, findDef('general')).events.landing > 0, `${view}: landing found`);
  }
});
