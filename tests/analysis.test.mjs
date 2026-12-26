// Known-answer checks on the joint angles, the example clips and the comparison overlay.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MOVEMENTS, buildClip, findDef } from '../src/library.js';
import { analyse, frameAxes, METRICS, metricSeries } from '../src/analysis.js';
import { fromMocap, keep, overlay, toCsv } from '../src/clips.js';
import { INFO, MOMENTS } from '../src/learn.js';

const run = (id, fps = 60) => keep(buildClip(findDef(id), 1.78, fps));
const mocapDir = new URL('../public/mocap/', import.meta.url);
const mocap = (id) => keep(fromMocap(JSON.parse(fs.readFileSync(new URL(id + '.json', mocapDir), 'utf8'))));

test('knee bend reads the angle the squat was built with (112°)', () => {
  const { an } = run('lab-squat');
  const mid = Math.round((an.n - 1) / 2);
  for (const k of ['kneeFlex.L', 'kneeFlex.R']) assert.ok(Math.abs(an.S[k][mid] - 112) < 2, `${k}: ${an.S[k][mid]}`);
});

test('standing balance point is about 55% of height', () => {
  const h = run('lab-squat').an.S.comHeight[2] / 1.78;
  assert.ok(h > 0.5 && h < 0.6, `${h}`);
});

test('every example has a finite number for every measurement (knee in / out may be blank)', () => {
  const clips = [...MOVEMENTS.map((m) => run(m.id, 30)), ...JSON.parse(fs.readFileSync(new URL('index.json', mocapDir))).map((c) => mocap(c.id))];
  assert.equal(clips.length, 12);
  for (const c of clips) for (const id of Object.keys(METRICS)) for (const key of metricSeries(id)) {
    assert.equal(c.an.S[key]?.length, c.frames.length, `${c.id} ${key}`);
    if (id !== 'fppa') assert.ok(c.an.S[key].every(Number.isFinite), `${c.id} ${key}`);
  }
});

test('every measurement has an explanation and every key moment has a name', () => {
  for (const id of Object.keys(METRICS)) assert.ok(INFO[id], id);
  for (const m of [...MOVEMENTS, findDef('mc-run'), findDef('general')]) for (const e of Object.keys(m.events)) assert.ok(MOMENTS[e], e);
});

test('knee in / out is blank while the foot is in the air', () => {
  const { S, contact } = mocap('mc-kick-10_01').an;
  contact.forEach((c, i) => { for (const s of ['L', 'R']) if (!c[s]) assert.ok(Number.isNaN(S['fppa.' + s][i])); });
});

test('a football shot finds the plant foot before the strike', () => {
  const { events } = mocap('mc-kick-10_01').an;
  assert.ok(events.plant < events.impact, JSON.stringify(events));
});

test('the comparison athlete lines up with the main one without changing shape', () => {
  const A = mocap('mc-kick-10_01').frames[40], B = mocap('mc-run-16_35').frames[10];
  const O = overlay(B, A);
  assert.ok(Math.hypot(O.pelvis.x - A.pelvis.x, O.pelvis.z - A.pelvis.z) < 1e-9);
  assert.ok(frameAxes(O).fwdH.angleTo(frameAxes(A).fwdH) < 1e-6, 'same facing');
  assert.ok(Math.abs(O.kneeL.distanceTo(O.ankleL) - B.kneeL.distanceTo(B.ankleL)) < 1e-9, 'same leg length');
  assert.equal(O.pelvis.y, B.pelvis.y);
});

test('the spreadsheet has a header and one row per frame', () => {
  const c = run('lab-cmj', 30), rows = toCsv(c).trim().split('\n');
  assert.equal(rows.length, c.frames.length + 1);
  assert.ok(rows.every((r) => r.split(',').length === rows[0].split(',').length));
  assert.match(rows[0], /Knee bend left \(°\)/);
});
