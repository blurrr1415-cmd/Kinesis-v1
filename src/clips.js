// Clips you can open: motion capture, example movements, and the videos you load yourself.
import * as THREE from 'three';
import { JOINTS, completeJoints } from './body.js';
import { MOVEMENTS, buildClip, findDef } from './library.js';
import { analyse, frameAxes, METRICS, metricSeries } from './analysis.js';

const BASE = import.meta.env?.BASE_URL ?? '/';

const shortName = (s) => s.replace(' · motion capture', '');

/** Turn a motion-capture file into a clip. */
export function fromMocap(d) {
  return {
    id: 'mc:' + d.id, name: shortName(d.name), source: 'mocap', defId: d.defId, fps: d.fps, height: d.height,
    contact: d.contact.map((b) => ({ L: !!(b & 1), R: !!(b & 2) })),
    frames: d.frames.map((a) => {
      const J = {};
      JOINTS.forEach((n, i) => { if (i * 3 + 2 < a.length) J[n] = new THREE.Vector3(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]); });
      return completeJoints(J, d.height);
    }),
  };
}

const cache = new Map();
/** Load a clip by id ("lib:…" or "mc:…") with its analysis. Your own videos are added with `keep`. */
export async function openClip(id) {
  if (!cache.has(id)) {
    if (id.startsWith('lib:')) keep(buildClip(findDef(id.slice(4))));
    else if (id.startsWith('mc:')) {
      const r = await fetch(`${BASE}mocap/${id.slice(3)}.json`);
      if (!r.ok) throw new Error('That example could not be loaded.');
      keep(fromMocap(await r.json()));
    } else throw new Error('That clip is no longer open.');
  }
  return cache.get(id);
}
export function keep(clip) {
  clip.an = analyse(clip, findDef(clip.defId));
  cache.set(clip.id, clip);
  return clip;
}

export async function listExamples() {
  let mocap = [];
  try { mocap = await (await fetch(BASE + 'mocap/index.json')).json(); } catch { /* the built-in examples still work */ }
  return { mocap: mocap.map((c) => ({ id: 'mc:' + c.id, name: shortName(c.name) })), library: MOVEMENTS.map((m) => ({ id: 'lib:' + m.id, name: m.name })) };
}

/** Clip B's pose placed over clip A's: hips together, both facing the way they face at that moment in A. */
export function overlay(JB, JA) {
  const yaw = (J) => { const f = frameAxes(J).fwdH; return Math.atan2(f.x, f.z); };
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw(JA) - yaw(JB));
  const from = new THREE.Vector3(JB.pelvis.x, 0, JB.pelvis.z), to = new THREE.Vector3(JA.pelvis.x, 0, JA.pelvis.z);
  const out = {};
  for (const k in JB) out[k] = JB[k].clone().sub(from).applyQuaternion(q).add(to);
  return out;
}

/** Every measurement, one row per frame, as spreadsheet text. */
export function toCsv(clip) {
  const cols = Object.keys(METRICS).flatMap((id) => metricSeries(id).map((key, i) => ({ key, name: `${METRICS[id].label}${METRICS[id].sided ? (i ? ' right' : ' left') : ''} (${METRICS[id].unit})` })));
  const cell = (v) => (Number.isFinite(v) ? v.toFixed(3) : '');
  const rows = clip.frames.map((_, i) => [(i / clip.fps).toFixed(3), ...cols.map((c) => cell(clip.an.S[c.key][i]))].join(','));
  return [['Time (s)', ...cols.map((c) => c.name)].join(','), ...rows].join('\n') + '\n';
}
