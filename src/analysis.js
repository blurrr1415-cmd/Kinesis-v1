// Joint angles, body-part speeds, centre of mass and key moments for a 3D movement clip.
import * as THREE from 'three';
import { SEGMENTS, segmentCom } from './body.js';

const V = () => new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);
const R2D = 180 / Math.PI;

// ---------- metric registry (labels for UI) ----------
export const METRICS = {
  kneeFlex: { label: 'Knee bend', unit: '°', sided: true },
  hipFlex: { label: 'Hip bend', unit: '°', sided: true },
  ankleDF: { label: 'Ankle bend', unit: '°', sided: true },
  fppa: { label: 'Knee in / out', unit: '°', sided: true },
  shElev: { label: 'Arm raise', unit: '°', sided: true },
  elbowFlex: { label: 'Elbow bend', unit: '°', sided: true },
  trunkFlex: { label: 'Trunk lean forward', unit: '°' },
  trunkLat: { label: 'Trunk lean sideways', unit: '°' },
  footSpeed: { label: 'Foot speed', unit: 'm/s', sided: true, keys: ['speed.toeL', 'speed.toeR'] },
  comHeight: { label: 'Balance point height', unit: 'm' },
  comSpeed: { label: 'Body speed', unit: 'm/s' },
};

/** The series behind a metric: [left, right] for paired joints, [value] otherwise. */
export const metricSeries = (id) => { const m = METRICS[id]; return m.keys || (m.sided ? [id + '.L', id + '.R'] : [id]); };

// ---------- helpers ----------
export function smooth1D(a, sigma) {
  if (!sigma || a.length < 3) return Float32Array.from(a);
  const n = a.length, r = Math.ceil(sigma * 3);
  const w = [];
  for (let i = -r; i <= r; i++) w.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  // odd reflection at the ends keeps the local slope (velocity) instead of flattening it
  const at = (k) => (k < 0 ? 2 * a[0] - a[Math.min(n - 1, -k)] : k >= n ? 2 * a[n - 1] - a[Math.max(0, 2 * (n - 1) - k)] : a[k]);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0, ws = 0;
    for (let j = -r; j <= r; j++) { s += at(i + j) * w[j + r]; ws += w[j + r]; }
    out[i] = s / ws;
  }
  return out;
}
export function deriv(a, fps, sigma = 0) {
  const n = a.length, out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
    out[i] = ((a[i1] - a[i0]) * fps) / Math.max(1, i1 - i0);
  }
  return sigma ? smooth1D(out, sigma) : out;
}
function unwrap(a) {
  const out = Float32Array.from(a);
  for (let i = 1; i < out.length; i++) {
    let d = out[i] - out[i - 1];
    while (d > 180) { out[i] -= 360; d -= 360; }
    while (d < -180) { out[i] += 360; d += 360; }
  }
  return out;
}
const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
const angleBetween = (a, b) => Math.acos(THREE.MathUtils.clamp(a.dot(b) / (a.length() * b.length() || 1), -1, 1)) * R2D;
function vecSeries(frames, fn) { return frames.map(fn); }
function smoothVecs(vs, sigma) {
  const xs = smooth1D(vs.map((v) => v.x), sigma), ys = smooth1D(vs.map((v) => v.y), sigma), zs = smooth1D(vs.map((v) => v.z), sigma);
  return vs.map((_, i) => new THREE.Vector3(xs[i], ys[i], zs[i]));
}
function diffVecs(vs, fps) {
  const n = vs.length;
  return vs.map((_, i) => {
    const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
    return vs[i1].clone().sub(vs[i0]).multiplyScalar(fps / Math.max(1, i1 - i0));
  });
}

export function frameAxes(J) {
  const lat = J.hipL.clone().sub(J.hipR).normalize();
  const up0 = J.neck.clone().sub(J.pelvis).normalize();
  const fwd = lat.clone().cross(up0).normalize();
  const up = fwd.clone().cross(lat).normalize();
  const upT = up0.clone();
  let latT = J.shoulderL.clone().sub(J.shoulderR);
  latT.addScaledVector(upT, -latT.dot(upT)).normalize();
  const fwdT = latT.clone().cross(upT).normalize();
  const latH = lat.clone().addScaledVector(Y, -lat.dot(Y)).normalize();
  const fwdH = latH.clone().cross(Y).normalize();
  let latS = J.shoulderL.clone().sub(J.shoulderR);
  latS.addScaledVector(Y, -latS.dot(Y)).normalize();
  const fwdS = latS.clone().cross(Y).normalize();
  return { lat, up, fwd, latT, upT, fwdT, latH, fwdH, latS, fwdS };
}

// ---------- kinematics ----------
function kinematics(clip) {
  const { frames, fps } = clip;
  const n = frames.length;
  const H = clip.height || 1.78;
  const S = {};
  const put = (k, i, v) => { (S[k] ||= new Float32Array(n))[i] = v; };
  const axes = [];
  for (let i = 0; i < n; i++) {
    const J = frames[i];
    const A = frameAxes(J);
    axes.push(A);
    for (const s of ['L', 'R']) {
      const sg = s === 'L' ? 1 : -1;
      const th = J['knee' + s].clone().sub(J['hip' + s]);
      const sh = J['ankle' + s].clone().sub(J['knee' + s]);
      put('kneeFlex.' + s, i, 180 - angleBetween(th.clone().negate(), sh));
      const thDown = -th.dot(A.up);
      put('hipFlex.' + s, i, Math.atan2(th.dot(A.fwd), thDown) * R2D);
      put('hipAbd.' + s, i, Math.atan2(th.dot(A.lat) * sg, thDown) * R2D);
      const shank = J['knee' + s].clone().sub(J['ankle' + s]);
      const foot = J['toe' + s].clone().sub(J['heel' + s]);
      put('ankleDF.' + s, i, 90 - angleBetween(shank, foot));
      // frontal-plane projection angle (valgus +)
      const P = (v) => v.clone().addScaledVector(A.fwd, -v.dot(A.fwd));
      const h = P(J['hip' + s]), kk = P(J['knee' + s]), an = P(J['ankle' + s]);
      const a = kk.clone().sub(h), b = an.clone().sub(kk);
      const dev = angleBetween(a, b);
      const u = an.clone().sub(h).normalize();
      const offv = kk.clone().sub(h); offv.addScaledVector(u, -offv.dot(u));
      const medial = offv.dot(A.lat) * -sg;
      // FPPA is only defined while the thigh still shows length in the frontal plane (clinically: up to ~60–70° of knee
      // bend). In deeper flexion the projected thigh collapses and the angle becomes meaningless, so it is left undefined.
      const thighLen = th.length() || 1;
      put('fppa.' + s, i, a.length() < 0.7 * thighLen ? NaN : medial >= 0 ? dev : -dev);
      const ua = J['elbow' + s].clone().sub(J['shoulder' + s]);
      const fa = J['wrist' + s].clone().sub(J['elbow' + s]);
      put('shElev.' + s, i, angleBetween(ua, A.upT.clone().negate()));
      put('elbowFlex.' + s, i, 180 - angleBetween(ua.clone().negate(), fa));
    }
    const trunk = J.neck.clone().sub(J.pelvis);
    const tv = trunk.dot(Y);
    put('trunkFlex', i, Math.atan2(trunk.dot(A.fwdH), tv) * R2D);
    const tl = Math.atan2(trunk.dot(A.latH), tv) * R2D;
    put('trunkLat', i, tl);
    put('trunkLatAbs', i, Math.abs(tl));
    put('pelvisYaw', i, Math.atan2(A.fwdH.x, A.fwdH.z) * R2D);
    put('shoulderYaw', i, Math.atan2(A.fwdS.x, A.fwdS.z) * R2D);
    const hv = J.hipL.clone().sub(J.hipR);
    put('pelvisObl', i, Math.asin(THREE.MathUtils.clamp(hv.y / hv.length(), -1, 1)) * R2D);
    const head = J.head.clone().sub(J.neck);
    put('neckFlex', i, Math.atan2(head.dot(A.fwdT), head.dot(A.upT)) * R2D - 7);
  }
  // Tracked video: knee valgus comes from the clinical 2D measurement on front/back-facing frames. From other camera
  // angles it is not measurable from one camera, so it is left undefined rather than guessed.
  if (clip.fppa2d && clip.fppa2d.frontal < 0.5) {
    S['fppa.L'] = new Float32Array(clip.frames.length).fill(NaN);
    S['fppa.R'] = new Float32Array(clip.frames.length).fill(NaN);
  } else if (clip.fppa2d) {
    S['fppa.L'] = Float32Array.from(clip.fppa2d.L, (v) => (v === null ? NaN : v));
    S['fppa.R'] = Float32Array.from(clip.fppa2d.R, (v) => (v === null ? NaN : v));
  }
  const valgusSource = clip.fppa2d ? (clip.fppa2d.frontal >= 0.5 ? 'front-2d' : 'unavailable') : '3d';
  S.pelvisYaw = unwrap(S.pelvisYaw);
  S.shoulderYaw = unwrap(S.shoulderYaw);
  S.sep = S.shoulderYaw.map((v, i) => wrap(v - S.pelvisYaw[i]));

  // derivatives
  const sig = fps >= 50 ? 2 : 1.4;
  const vel = (k) => deriv(S[k], fps, sig);
  for (const s of ['L', 'R']) {
    S['kneeVel.' + s] = vel('kneeFlex.' + s).map((v) => -v);
    S['hipVel.' + s] = vel('hipFlex.' + s);
    S['hipAbdVel.' + s] = vel('hipAbd.' + s);
    S['ankleVel.' + s] = vel('ankleDF.' + s);
    S['shElevVel.' + s] = vel('shElev.' + s);
    S['elbowVel.' + s] = vel('elbowFlex.' + s).map((v) => -v);
  }
  S.trunkFlexVel = vel('trunkFlex');
  S.pelvisYawVel = vel('pelvisYaw');
  S.shoulderYawVel = vel('shoulderYaw');
  S.sepVel = vel('sep');

  // joint linear speeds
  const sm = fps >= 50 ? 1.5 : 1;
  for (const j of ['toeL', 'toeR', 'wristL', 'wristR', 'head', 'ankleL', 'ankleR']) {
    const v = diffVecs(smoothVecs(vecSeries(frames, (J) => J[j]), sm), fps);
    S['speed.' + j] = smooth1D(v.map((x) => x.length()), sm);
  }
  for (const j of ['wristL', 'wristR', 'head']) S['height.' + j] = Float32Array.from(frames.map((J) => J[j].y));
  {
    const v = diffVecs(smoothVecs(vecSeries(frames, (J) => J.wristL.clone().add(J.wristR).multiplyScalar(0.5)), sm), fps);
    S['speed.wrists'] = smooth1D(v.map((x) => x.length()), sm);
  }
  return { S, axes, H, valgusSource };
}

// ---------- contact & events ----------
function flightRuns(contact) {
  const none = contact.map((c) => !c.L && !c.R);
  return none;
}

function resolveEvents(spec, S, contact, n, fps = 60) {
  const ev = {};
  const none = flightRuns(contact);
  const edges = (side, kind) => {
    const out = [];
    for (let i = 1; i < n; i++) {
      const has = (j) => (side === 'any' ? contact[j].L || contact[j].R : contact[j][side]);
      if (kind === 'ic') {
        if (side === 'any') { if ((contact[i].L && !contact[i - 1].L) || (contact[i].R && !contact[i - 1].R)) out.push(i); }
        else if (has(i) && !has(i - 1)) out.push(i);
      } else if (has(i - 1) && !has(i)) out.push(i - 1);
    }
    return out;
  };
  for (let pass = 0; pass < 3; pass++) {
    for (const [name, rule] of Object.entries(spec || {})) {
      let lo = rule.after !== undefined ? ev[rule.after] : 0;
      const hi = rule.before !== undefined ? ev[rule.before] : n - 1;
      if (lo === undefined || hi === undefined) continue;
      if (rule.window) lo = Math.max(lo, hi - Math.round(rule.window * fps));
      if (rule.max || rule.min) {
        const a = S[rule.max || rule.min];
        if (!a) continue;
        let best = lo, bv = rule.max ? -Infinity : Infinity;
        for (let i = lo; i <= hi; i++) {
          if (rule.max ? a[i] > bv : a[i] < bv) { bv = a[i]; best = i; }
        }
        ev[name] = best;
      } else if (rule.ic || rule.to) {
        let list = edges(rule.ic || rule.to, rule.ic ? 'ic' : 'to').filter((i) => i >= lo && i <= hi);
        if (rule.afterFlight) list = list.filter((i) => i >= 2 && none[i - 1] && none[i - 2]);
        if (list.length) ev[name] = rule.which === 'last' ? list[list.length - 1] : list[0];
      }
      // a second way to find the moment when the first finds nothing (e.g. a foot contact the tracker missed)
      if (ev[name] === undefined && rule.fallback) {
        const r2 = rule.fallback, a = S[r2.max || r2.min];
        let lo2 = r2.after !== undefined ? ev[r2.after] : 0;
        const hi2 = r2.before !== undefined ? ev[r2.before] : n - 1;
        if (a && lo2 !== undefined && hi2 !== undefined) {
          if (r2.window) lo2 = Math.max(lo2, hi2 - Math.round(r2.window * fps));
          let best = lo2, bv = r2.max ? -Infinity : Infinity;
          for (let i = lo2; i <= hi2; i++) if (r2.max ? a[i] > bv : a[i] < bv) { bv = a[i]; best = i; }
          ev[name] = best;
        }
      }
    }
  }
  return ev;
}

// ---------- public ----------
/** Angles, speeds and key moments for a clip. `def` says how to find that movement's key moments. */
export function analyse(clip, def = { events: {} }) {
  const { S, axes, valgusSource } = kinematics(clip);
  const { frames, fps, contact } = clip;
  const n = frames.length;
  // knee in / out only means something while that foot is on the ground
  for (const s of ['L', 'R']) S['fppa.' + s] = S['fppa.' + s].map((v, i) => (contact[i][s] ? v : NaN));
  // seen from the side, a sideways lean points at the camera: one video can't measure it, so it is left blank
  if (clip.fppa2d && clip.fppa2d.frontal < 0.35) S.trunkLat = new Float32Array(n).fill(NaN);
  // seen from the front or back, the legs bend towards or away from the camera and read far too low (issue #1)
  if (clip.fppa2d && clip.fppa2d.frontal >= 0.5) for (const k of ['kneeFlex', 'hipFlex', 'ankleDF']) for (const s of ['L', 'R']) S[`${k}.${s}`] = new Float32Array(n).fill(NaN);
  const com = frames.map((J) => {
    const c = V();
    SEGMENTS.forEach((seg) => c.addScaledVector(segmentCom(seg, J, V()), seg.mass));
    return c;
  });
  let ground = Infinity;
  for (const J of frames) ground = Math.min(ground, J.heelL.y, J.toeL.y, J.heelR.y, J.toeR.y);
  S.comHeight = Float32Array.from(com, (c) => c.y - ground);
  // it depends on how far the legs are bent, so it is blank wherever they are
  if (clip.fppa2d && clip.fppa2d.frontal >= 0.5) S.comHeight.fill(NaN);
  S.comSpeed = Float32Array.from(diffVecs(smoothVecs(com, fps >= 50 ? 1.5 : 1.2), fps), (v) => v.length());
  return { n, fps, dur: (n - 1) / fps, S, axes, contact, def, valgusSource, com, ground, events: resolveEvents(def.events, S, contact, n, fps) };
}
