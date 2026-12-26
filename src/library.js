// Example movements, written as joint-angle keyframes and turned into a grounded clip (planted feet, ballistic flight).
import * as THREE from 'three';
import { dims, forwardKinematics, NEUTRAL, POSE_KEYS } from './body.js';

const G = 9.81;
const UPPER = ['spine', 'neck', 'head', 'shoulderL', 'elbowL', 'wristL', 'shoulderR', 'elbowR', 'wristR'];

// k(time 0–1, contact 'L' | 'R' | 'B' (both) | 'N' (none/flight), pose overrides, extras)
const k = (t, c, p = {}, x = {}) => ({ t, c, p, ...x });

function mirror(p) {
  const o = {};
  for (const [key, v] of Object.entries(p)) {
    if (key[0] === 'l' && key[1] === key[1].toUpperCase()) o['r' + key.slice(1)] = v;
    else if (key[0] === 'r' && key[1] === key[1].toUpperCase()) o['l' + key.slice(1)] = v;
    else if (['pYaw', 'tRot', 'tLat', 'pObl'].includes(key)) o[key] = -v;
    else o[key] = v;
  }
  return o;
}

// ---------- Shared pose fragments ----------
const runTouchL = { tFlex: 8, pTilt: 4, lHip: 28, lKnee: 14, lAnk: 2, rHip: -8, rKnee: 105, rAnk: -10, lSh: -45, lElb: 95, rSh: 55, rElb: 85, lShAbd: 12, rShAbd: 12 };
const runMidL = { lHip: 8, lKnee: 40, lAnk: 18, rHip: 40, rKnee: 120, rAnk: 5, lSh: -10, rSh: 20 };
const runOffL = { lHip: -18, lKnee: 22, lAnk: -28, rHip: 72, rKnee: 95, rAnk: 5, lSh: 40, rSh: -40 };
const runSwingL = { lHip: -12, lKnee: 90, lAnk: -10, rHip: 60, rKnee: 35, rAnk: 5, lSh: 55, rSh: -45 };

const both = (o) => ({ ...o });
const legs = (hip, knee, ank, extra = {}) => ({ lHip: hip, rHip: hip, lKnee: knee, rKnee: knee, lAnk: ank, rAnk: ank, ...extra });
const arms = (sh, elb, abd = 9) => ({ lSh: sh, rSh: sh, lElb: elb, rElb: elb, lShAbd: abd, rShAbd: abd });

// ---------- Library ----------
export const MOVEMENTS = [
  {
    id: 'fb-shot', name: 'Football shot (right foot)', dur: 0.9,
    about: 'Run-up, plant, backswing and strike.',
    events: { impact: { max: 'speed.toeR' }, plant: { ic: 'L', before: 'impact', window: 0.6, which: 'last', fallback: { min: 'speed.ankleL', before: 'impact', window: 0.35 } } },
    keys: [
      k(0, 'R', { tFlex: 12, pTilt: 6, rHip: 5, rKnee: 20, rAnk: 5, lHip: 35, lKnee: 55, lSh: -25, lElb: 70, rSh: 30, rElb: 70 }),
      k(0.18, 'N', { rHip: -20, rKnee: 35, rAnk: -30, lHip: 45, lKnee: 30, tFlex: 10 }),
      k(0.36, 'L', { lHip: 32, lKnee: 22, lAnk: 5, lAbd: 6, rHip: -35, rKnee: 95, rAnk: -35, pYaw: -18, tRot: 12, tLat: 14, tFlex: 2, lSh: 30, lShAbd: 75, lElb: 20, rSh: -10, rShAbd: 35, rElb: 30 }),
      k(0.5, 'L', { lHip: 28, lKnee: 34, lAnk: 15, rHip: 12, rKnee: 105, rAnk: -40, pYaw: 0, tRot: 2, tLat: 16, tFlex: 8, lShAbd: 80 }),
      k(0.58, 'L', { lKnee: 36, rHip: 38, rKnee: 25, rAnk: -45, pYaw: 16, tRot: -8, tLat: 12, tFlex: 16, lShAbd: 70, lSh: 20, rSh: 20, rShAbd: 30 }),
      k(0.75, 'L', { lKnee: 25, lHip: 20, lAnk: 5, rHip: 75, rKnee: 20, rAnk: -30, pYaw: 28, tRot: -12, tFlex: 24, tLat: 6 }),
      k(0.9, 'N', { lHip: 5, lKnee: 20, lAnk: -25, rHip: 45, rKnee: 30, rAnk: -10, tFlex: 14 }),
      k(1, 'R', { rHip: 22, rKnee: 18, rAnk: 0, lHip: -10, lKnee: 40, pYaw: 25, tRot: -6, tFlex: 10, tLat: 0, lShAbd: 30, rShAbd: 20 }),
    ],
    v0: 3,
  },
  {
    id: 'at-sprint', name: 'Sprint stride', dur: 0.48, loop: true,
    about: 'One full stride at top speed.',
    events: { icL: { ic: 'L', which: 'first' }, icR: { ic: 'R', which: 'first' }, toR: { to: 'R', after: 'icR', which: 'first' } },
    v0: 8,
    keys: [
      k(0, 'L', runTouchL), k(0.1, 'L', runMidL), k(0.21, 'N', runOffL), k(0.36, 'N', runSwingL),
      k(0.5, 'R', mirror({ ...runTouchL })), k(0.6, 'R', mirror(runMidL)), k(0.71, 'N', mirror(runOffL)), k(0.86, 'N', mirror(runSwingL)),
      k(1, 'L', runTouchL),
    ],
  },
  {
    id: 'lab-cmj', name: 'Countermovement jump', dur: 1.4,
    about: 'Dip, jump and land with an arm swing.',
    events: { takeoff: { to: 'any', which: 'first' }, bottom: { min: 'comHeight', before: 'takeoff' }, landing: { ic: 'any', afterFlight: true, which: 'first' } },
    keys: [
      k(0, 'B', {}),
      k(0.12, 'B', { ...arms(20, 10) }),
      k(0.32, 'B', { ...legs(80, 88, 30), tFlex: 40, ...arms(-50, 10) }),
      k(0.46, 'B', { ...legs(5, 8, -28), tFlex: 3, ...arms(160, 10) }),
      k(0.49, 'N', { ...legs(0, 4, -35), tFlex: 0, ...arms(170, 10) }),
      k(0.86, 'B', { ...legs(28, 32, -10), tFlex: 10, ...arms(60, 20) }),
      k(0.94, 'B', { ...legs(76, 88, 29), tFlex: 30, ...arms(20, 20) }),
      k(1, 'B', { ...legs(12, 14, 4), tFlex: 8, ...arms(5, 12) }),
    ],
  },
  {
    id: 'lab-sls', name: 'Single-leg squat (left)', dur: 2.0,
    about: 'A slow squat on the left leg.',
    events: { bottom: { min: 'comHeight' } },
    keys: [
      k(0, 'L', { rHip: 35, rKnee: 40, lKnee: 4, ...arms(80, 5) }),
      k(0.5, 'L', { lKnee: 72, lHip: 70, lAnk: 30, tFlex: 32, rHip: 45, rKnee: 45, ...arms(85, 5) }),
      k(1, 'L', { lKnee: 4, lHip: 2, lAnk: 0, tFlex: 3, rHip: 35, rKnee: 40, ...arms(80, 5) }),
    ],
  },
  {
    id: 'lab-squat', name: 'Back squat', dur: 2.4,
    about: 'A squat with a bar on the back.',
    events: { bottom: { min: 'comHeight' } },
    keys: [
      k(0, 'B', { lAbd: 14, rAbd: 14, lHRot: -10, rHRot: -10, lSh: -10, rSh: -10, lShAbd: 78, rShAbd: 78, lElb: 115, rElb: 115 }),
      k(0.5, 'B', { pTilt: 25, tFlex: 15, lHip: 72, rHip: 72, lKnee: 112, rKnee: 112, lAnk: 34, rAnk: 34, lAbd: 18, rAbd: 18 }),
      k(1, 'B', { pTilt: 0, tFlex: 3, lHip: 2, rHip: 2, lKnee: 4, rKnee: 4, lAnk: 0, rAnk: 0, lAbd: 14, rAbd: 14 }),
    ],
  },
];

/** How to find the key moments in clips that aren't library movements. */
export const GENERAL_DEF = { id: 'general', name: 'General movement', events: { landing: { ic: 'any', afterFlight: true, which: 'first' } } };
export const RUN_DEF = {
  id: 'mc-run', name: 'Running',
  events: { icL: { ic: 'L', which: 'first' }, icR: { ic: 'R', which: 'first' }, toR: { to: 'R', after: 'icR', which: 'first' } },
};

export function findDef(id) {
  return MOVEMENTS.find((m) => m.id === id) || (id === RUN_DEF.id ? RUN_DEF : GENERAL_DEF);
}

// ---------- Clip generation ----------
function normalizeKeys(keys) {
  let prev = { ...NEUTRAL };
  let ground = 0;
  return keys.map((key) => {
    const p = { ...prev, ...key.p };
    prev = p;
    if (key.ground !== undefined) ground = key.ground;
    return { t: key.t, c: key.c, p, ground, vz: key.vz };
  });
}

function hermite(keys, t, name) {
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1].t) i++;
  const a = keys[i], b = keys[i + 1];
  const h = b.t - a.t || 1e-6;
  const s = Math.min(1, Math.max(0, (t - a.t) / h));
  const tan = (j) => {
    if (j <= 0 || j >= keys.length - 1) return 0;
    return (keys[j + 1].p[name] - keys[j - 1].p[name]) / (keys[j + 1].t - keys[j - 1].t);
  };
  const m0 = tan(i) * h, m1 = tan(i + 1) * h;
  const s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * a.p[name] + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * b.p[name] + (s3 - s2) * m1;
}

function keyAt(keys, t) {
  let key = keys[0];
  for (const kk of keys) if (kk.t <= t + 1e-9) key = kk;
  return key;
}

function smoothArr(a, sigma) {
  const r = Math.ceil(sigma * 3);
  return Array.from(a, (_, i) => {
    let s = 0, ws = 0;
    for (let j = -r; j <= r; j++) {
      const k = i + j, n = a.length;
      const v = k < 0 ? 2 * a[0] - a[Math.min(n - 1, -k)] : k >= n ? 2 * a[n - 1] - a[Math.max(0, 2 * (n - 1) - k)] : a[k];
      const w = Math.exp(-(j * j) / (2 * sigma * sigma));
      s += v * w; ws += w;
    }
    return s / ws;
  });
}

function smoothPath(pts, sigma) {
  const r = Math.ceil(sigma * 3);
  const w = [];
  for (let i = -r; i <= r; i++) w.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  return pts.map((_, i) => {
    const o = new THREE.Vector3();
    let ws = 0;
    for (let j = -r; j <= r; j++) {
      const k = i + j, n = pts.length;
      const v = k < 0 ? pts[0].clone().multiplyScalar(2).sub(pts[Math.min(n - 1, -k)])
        : k >= n ? pts[n - 1].clone().multiplyScalar(2).sub(pts[Math.max(0, 2 * (n - 1) - k)]) : pts[k];
      o.addScaledVector(v, w[j + r]);
      ws += w[j + r];
    }
    return o.multiplyScalar(1 / ws);
  });
}

const contactSides = (c) => (c === 'B' ? ['L', 'R'] : c === 'L' ? ['L'] : c === 'R' ? ['R'] : []);

export function buildClip(def, height = 1.78, fps = 60) {
  const d = dims(height);
  const keys = normalizeKeys(def.keys);
  const n = Math.round(def.dur * fps) + 1;
  const local = [], contacts = [], grounds = [], keyRef = [], poses = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const pose = {};
    for (const name of POSE_KEYS) pose[name] = hermite(keys, t, name);
    poses.push(pose);
    local.push(forwardKinematics(pose, d));
    const kk = keyAt(keys, t);
    contacts.push(contactSides(kk.c));
    grounds.push(kk.ground);
    keyRef.push(kk);
  }

  // Stance is bottom-up: the supporting foot sits flat (or heel-up when plantarflexion is authored),
  // so the whole body pitches about the ankle and the authored ankle angle sets shin lean.
  const corr = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const sides = contacts[i];
    if (!sides.length) continue;
    let c = 0;
    for (const s of sides) {
      const L = local[i];
      const f = L['toe' + s].clone().sub(L['heel' + s]);
      const pitch = Math.atan2(f.y, Math.hypot(f.x, f.z)) * (180 / Math.PI);
      const dorsi = poses[i][s === 'L' ? 'lAnk' : 'rAnk'];
      const target = Math.min(0, dorsi + 8);
      c += pitch - target;
    }
    corr[i] = c / sides.length;
  }
  const corrS = smoothArr(corr, 0.045 * fps);
  for (let i = 0; i < n; i++) {
    if (Math.abs(corrS[i]) < 1e-3) continue;
    const L = local[i];
    const lat = L.hipL.clone().sub(L.hipR); lat.y = 0; lat.normalize();
    const q = new THREE.Quaternion().setFromAxisAngle(lat, (corrS[i] * Math.PI) / 180);
    for (const name in L) L[name].applyQuaternion(q);
    // keep the authored trunk inclination: the thighs absorb the pitch, as in a real squat
    const qb = new THREE.Quaternion().setFromAxisAngle(lat, (-corrS[i] * Math.PI) / 180);
    for (const name of UPPER) L[name].applyQuaternion(qb);
  }

  const roots = new Array(n);
  const flight = new Array(n).fill(false);
  let root = new THREE.Vector3(0, 0, 0);
  let vel = new THREE.Vector3(0, 0, def.v0 || 0);
  let anchor = null; // { side, point, world }
  let prevSides = [];
  const lowPoint = (L, s) => (L['heel' + s].y < L['toe' + s].y ? 'heel' + s : 'toe' + s);

  for (let i = 0; i < n; i++) {
    const L = local[i];
    const sides = contacts[i];
    const prev = root.clone();
    if (sides.length) {
      let minY = Infinity;
      for (const s of sides) minY = Math.min(minY, L['heel' + s].y, L['toe' + s].y);
      const rootY = grounds[i] - minY;
      if (!anchor || !sides.includes(anchor.side)) {
        const fresh = sides.find((s) => !prevSides.includes(s)) || sides[0];
        const pred = i === 0 ? root.clone() : prev.clone().addScaledVector(vel, 1 / fps);
        pred.y = rootY;
        const point = lowPoint(L, fresh);
        anchor = { side: fresh, point, world: pred.clone().add(L[point]) };
        root = pred;
      } else {
        root = new THREE.Vector3(anchor.world.x - L[anchor.point].x, rootY, anchor.world.z - L[anchor.point].z);
        const point = lowPoint(L, anchor.side);
        if (point !== anchor.point) anchor = { side: anchor.side, point, world: root.clone().add(L[point]) };
      }
      if (i > 0) {
        const inst = root.clone().sub(prev).multiplyScalar(fps);
        inst.y = 0;
        vel.lerp(inst, 0.5);
      }
    } else {
      anchor = null;
      if (keyRef[i].vz !== undefined && (i === 0 || contacts[i - 1].length)) {
        const yaw = (hermite(keys, i / (n - 1), 'pYaw') * Math.PI) / 180;
        vel.set(Math.sin(yaw) * keyRef[i].vz, 0, Math.cos(yaw) * keyRef[i].vz);
      }
      root = prev.clone().addScaledVector(vel, i === 0 ? 0 : 1 / fps);
      flight[i] = true;
    }
    roots[i] = root.clone();
    prevSides = sides;
  }

  // Ballistic vertical path for each flight phase, consistent with gravity.
  for (let i = 0; i < n; i++) {
    if (!flight[i]) continue;
    let e = i;
    while (e + 1 < n && flight[e + 1]) e++;
    const p = i - 1, q = e + 1;
    const y0 = p >= 0 ? roots[p].y : null;
    const y1 = q < n ? roots[q].y : null;
    for (let j = i; j <= e; j++) {
      let y;
      if (y0 !== null && y1 !== null) {
        const T = (q - p) / fps, tau = (j - p) / fps;
        y = y0 + ((y1 - y0) * tau) / T + 0.5 * G * tau * (T - tau);
      } else if (y0 !== null) {
        const tau = (j - p) / fps;
        y = y0 - 0.5 * G * tau * tau;
      } else {
        const T = (q - (i - 1)) / fps, tau = (j - (i - 1)) / fps;
        y = y1 + 0.5 * G * (T * T - tau * tau);
      }
      roots[j].y = y;
    }
    i = e;
  }

  // Low-pass the root path (~6 Hz). The planted-foot solver hands the pivot between heel and toe,
  // which leaves velocity steps that would otherwise blow up accelerations in inverse dynamics.
  const sm = smoothPath(roots, 0.03 * fps);
  const frames = local.map((L, i) => {
    const J = {};
    for (const name in L) J[name] = L[name].clone().add(sm[i]);
    return J;
  });

  return {
    id: 'lib:' + def.id,
    defId: def.id,
    name: def.name,
    source: 'library',
    fps,
    height,
    frames,
    contact: contacts.map((s) => ({ L: s.includes('L'), R: s.includes('R') })),
    loop: !!def.loop,
  };
}
