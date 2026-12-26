// Ground-truth generator: films known 3D movements (CMU motion capture + library animations) through a virtual
// camera and produces MediaPipe-style landmark streams with realistic errors, so the tracking pipeline can be
// trained and tested against the truth.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { JOINTS } from '../src/body.js';
import { MOVEMENTS, buildClip } from '../src/library.js';
import { frameAxes } from '../src/analysis.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export function rng(seed) {
  let a = seed >>> 0;
  const next = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  next.gauss = () => { const u = Math.max(1e-9, next()), v = next(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  return next;
}

/** Truth clips: motion capture + every library animation. */
export function truthClips() {
  const out = [];
  const dir = path.join(ROOT, 'public/mocap');
  for (const f of fs.readdirSync(dir).filter((x) => x.startsWith('mc-') && x.endsWith('.json'))) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    out.push({
      id: d.id, name: d.name, kind: 'mocap', fps: d.fps, height: 1.78, defId: d.defId,
      contact: d.contact.map((b) => ({ L: !!(b & 1), R: !!(b & 2) })),
      frames: d.frames.map((a) => { const J = {}; JOINTS.forEach((n, i) => { J[n] = new THREE.Vector3(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]); }); return J; }),
    });
  }
  for (const m of MOVEMENTS) { const c = buildClip(m, 1.78, 30); out.push({ ...c, id: 'lib-' + m.id, kind: 'model', defId: m.id }); }
  return out;
}

/** MediaPipe's 33 landmarks from our joint set. */
function landmarks33(J) {
  const A = frameAxes(J);
  const nose = J.head.clone().addScaledVector(A.fwdT, 0.095).addScaledVector(A.upT, -0.02);
  const eye = (s) => J.head.clone().addScaledVector(A.fwdT, 0.08).addScaledVector(A.latT, s * 0.032).addScaledVector(A.upT, 0.015);
  const mouth = (s) => nose.clone().addScaledVector(A.upT, -0.045).addScaledVector(A.latT, s * 0.025);
  const L = new Array(33);
  L[0] = nose; L[1] = L[2] = L[3] = eye(1); L[4] = L[5] = L[6] = eye(-1);
  L[7] = J.earL; L[8] = J.earR; L[9] = mouth(1); L[10] = mouth(-1);
  L[11] = J.shoulderL; L[12] = J.shoulderR; L[13] = J.elbowL; L[14] = J.elbowR; L[15] = J.wristL; L[16] = J.wristR;
  L[17] = L[19] = L[21] = J.handL; L[18] = L[20] = L[22] = J.handR;
  L[23] = J.hipL; L[24] = J.hipR; L[25] = J.kneeL; L[26] = J.kneeR; L[27] = J.ankleL; L[28] = J.ankleR;
  L[29] = J.heelL; L[30] = J.heelR; L[31] = J.toeL; L[32] = J.toeR;
  return L;
}

const PAIRS = [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];

/**
 * Film a truth clip. view: 'side' | 'front' | 'oblique' | 'back'; pan: camera turns to follow the athlete.
 * Returns { raw, vw, vh, fps, hfov, cam(frame) → camera-aligned truth joints, truth }.
 */
export function film(truth, { view = 'side', pan = false, distance = 5, camHeight = 1.1, hfov = 60, vw = 1280, vh = 720, seed = 1, noise = {} } = {}) {
  const R = rng(seed);
  const N = { px: 2.5, xy: 0.015, z: 0.05, depthScale: 0.75 + R() * 0.25, collapse: 0.5, swaps: 0.4, drop: 0.02, ...noise };
  const F = truth.frames;
  const n = F.length;
  const mid = F.reduce((c, J) => c.add(J.pelvis), new THREE.Vector3()).multiplyScalar(1 / n); mid.y = 0.95;
  const A0 = frameAxes(F[Math.floor(n / 2)]);
  const travel = F[n - 1].pelvis.clone().sub(F[0].pelvis); travel.y = 0;
  const ref = travel.length() > 1 ? travel.normalize() : A0.fwdH.clone();
  const side = new THREE.Vector3(ref.z, 0, -ref.x); // perpendicular to travel/facing
  const dir = { side, front: ref.clone(), back: ref.clone().negate(), oblique: side.clone().add(ref).normalize() }[view];
  const camPos = mid.clone().addScaledVector(dir, distance); camPos.y = camHeight;
  const f = (vw / 2) / Math.tan((hfov * Math.PI) / 360);
  const camOf = (i) => {
    const target = pan ? F[i].pelvis.clone().setY(0.95) : mid;
    const fwd = target.clone().sub(camPos).normalize();
    const right = fwd.clone().cross(new THREE.Vector3(0, 1, 0)).normalize();
    const down = fwd.clone().cross(right).normalize();
    return { right, down, fwd };
  };
  // per-clip error episodes
  const collapseRuns = [], swapRuns = [];
  if (R() < N.collapse) for (let k = 0; k < 2; k++) { const s = Math.floor(R() * n); collapseRuns.push([s, s + 8 + Math.floor(R() * 20)]); }
  if (R() < N.swaps) for (let k = 0; k < 1 + Math.floor(R() * 2); k++) { const s = Math.floor(R() * n); swapRuns.push([s, s + 2 + Math.floor(R() * 4)]); }
  const inRun = (runs, i) => runs.some(([a, b]) => i >= a && i <= b);
  const raw = [];
  for (let i = 0; i < n; i++) {
    if (i > 2 && i < n - 3 && R() < N.drop) { raw.push(null); continue; }
    const { right, down, fwd } = camOf(i);
    const L = landmarks33(F[i]);
    const image = L.map((P) => {
      const d = P.clone().sub(camPos);
      const z = d.dot(fwd);
      return { x: (d.dot(right) * f) / z / vw + 0.5 + (R.gauss() * N.px) / vw, y: (d.dot(down) * f) / z / vh + 0.5 + (R.gauss() * N.px) / vh };
    });
    const hip = L[23].clone().add(L[24]).multiplyScalar(0.5);
    let world = L.map((P) => {
      const d = P.clone().sub(hip);
      return { x: d.dot(right) + R.gauss() * N.xy, y: d.dot(down) + R.gauss() * N.xy, z: d.dot(fwd) * N.depthScale + R.gauss() * N.z };
    });
    if (inRun(collapseRuns, i)) for (const [a, b] of [[23, 24], [11, 12]]) { const m = (world[a].z + world[b].z) / 2; world[a].z = world[b].z = m; const mx = (world[a].x + world[b].x) / 2; world[a].x = mx + 0.09; world[b].x = mx - 0.09; }
    let img = image, vis = new Array(33).fill(0.95);
    if (inRun(swapRuns, i)) {
      const sw = (arr) => { const o = arr.slice(); for (const [a, b] of PAIRS) { o[a] = arr[b]; o[b] = arr[a]; } return o; };
      img = sw(img); world = sw(world);
    }
    raw.push({ t: i / truth.fps, image: img, world, vis });
  }
  // truth in the camera-aligned frame the pipeline reconstructs (x right, y up, z toward the camera)
  const camAligned = (i) => {
    const { right, down, fwd } = camOf(0);
    const J = {};
    for (const k in F[i]) { const d = F[i][k]; J[k] = new THREE.Vector3(d.dot(right), -d.dot(down), -d.dot(fwd)); }
    return J;
  };
  return { raw, vw, vh, fps: truth.fps, hfov, camAligned, truth, view, pan };
}
