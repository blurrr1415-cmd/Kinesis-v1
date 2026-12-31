// Video → 3D movement using MediaPipe Pose Landmarker, entirely on this device.
// Post-processing: gap filling, zero-lag smoothing, bone-length constraints, global translation
// from the image track, floor-plane levelling, height calibration and foot-contact detection.
import * as THREE from 'three';
import { JOINTS } from './body.js';
import { smooth1D } from './analysis.js';
import { TRACKING } from './tracking-config.js';
import { createTrackingAbortError, seekVideo, validateTrackingOptions, waitForVideoData } from './video-input.js';

// works from any folder the app is served from
const BASE = import.meta.env?.BASE_URL ?? '/';

let cached = { model: null, landmarker: null };

export async function getLandmarker(model) {
  if (cached.landmarker && cached.model === model) return cached.landmarker;
  const { PoseLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
  const fileset = await FilesetResolver.forVisionTasks(BASE + 'mediapipe/wasm');
  const make = (delegate) => PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${BASE}models/pose_landmarker_${model}.task`, delegate },
    runningMode: 'VIDEO', numPoses: 1,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  let lm;
  try { lm = await make('GPU'); } catch { lm = await make('CPU'); }
  cached = { model, landmarker: lm };
  return lm;
}

export async function trackingAvailable(model = 'full') {
  try {
    const r = await fetch(`${BASE}models/pose_landmarker_${model}.task`, { method: 'HEAD' });
    const w = await fetch(BASE + 'mediapipe/wasm/vision_wasm_internal.js', { method: 'HEAD' });
    return r.ok && w.ok;
  } catch { return false; }
}

const MP = {
  hipL: 23, hipR: 24, kneeL: 25, kneeR: 26, ankleL: 27, ankleR: 28, heelL: 29, heelR: 30, toeL: 31, toeR: 32,
  shoulderL: 11, shoulderR: 12, elbowL: 13, elbowR: 14, wristL: 15, wristR: 16,
};

function toJoints(world) {
  const v = (i) => new THREE.Vector3(world[i].x, -world[i].y, -world[i].z);
  const J = {};
  for (const [k, i] of Object.entries(MP)) J[k] = v(i);
  J.pelvis = J.hipL.clone().add(J.hipR).multiplyScalar(0.5);
  J.neck = J.shoulderL.clone().add(J.shoulderR).multiplyScalar(0.5);
  J.spine = J.pelvis.clone().lerp(J.neck, 0.5);
  J.head = v(7).add(v(8)).multiplyScalar(0.5);
  J.earL = v(7); J.earR = v(8);
  J.handL = v(17).add(v(19)).multiplyScalar(0.5);
  J.handR = v(18).add(v(20)).multiplyScalar(0.5);
  return J;
}


/**
 * Track a video file. Returns a clip object compatible with the library clips.
 * onProgress(fraction, previewJoints)
 */
export async function trackVideo(file, options = {}) {
  const validated = validateTrackingOptions(file, options);
  const { fps, model, height, start, end, hfov } = validated;
  const { onProgress, signal } = options ?? {};
  if (signal?.aborted) throw createTrackingAbortError();

  const lm = await getLandmarker(model);
  if (signal?.aborted) throw createTrackingAbortError();

  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  let keepUrl = false;

  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const ready = waitForVideoData(video, { signal });
    video.src = url;
    await ready;

    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0 || !video.videoWidth || !video.videoHeight) {
      throw new Error('The selected file does not contain a readable video stream.');
    }
    if (start >= duration) {
      throw new RangeError('The selected start time is beyond the end of the video.');
    }
    const t1 = Math.min(end ?? duration, duration);
    if (t1 - start < 0.5) {
      throw new RangeError('The selected video section is shorter than half a second.');
    }

    const raw = [];
    const step = 1 / fps;
    const timestampOrigin = performance.now();
    for (let t = start; t <= t1 + 1e-6; t += step) {
      if (signal?.aborted) throw createTrackingAbortError();
      await seekVideo(video, Math.min(t, duration - 0.001), { signal });
      // Derive timestamps from elapsed video time to avoid cumulative rounding drift at 30/60/120 fps.
      const timestamp = Math.round(timestampOrigin + (t - start) * 1000);
      const result = lm.detectForVideo(video, timestamp);
      if (result.worldLandmarks?.[0] && result.landmarks?.[0]) {
        const vis = result.landmarks[0].map((point) => point.visibility ?? 1);
        raw.push({ t, world: result.worldLandmarks[0], image: result.landmarks[0], vis });
      } else {
        raw.push(null);
      }
      onProgress?.(
        (t - start) / (t1 - start || 1),
        raw[raw.length - 1] ? toJoints(raw[raw.length - 1].world) : null,
      );
    }

    if (signal?.aborted) throw createTrackingAbortError();
    const clip = postProcess(raw, {
      fps,
      height,
      hfov,
      vw: video.videoWidth,
      vh: video.videoHeight,
    });
    clip.raw = { frames: raw, vw: video.videoWidth, vh: video.videoHeight };
    clip.video = { url, start: clip.t0, duration, width: video.videoWidth, height: video.videoHeight };
    clip.name = (file.name || 'movement').replace(/\.[^.]+$/, '');

    // The returned clip owns this object URL so the UI can replay the original video.
    keepUrl = true;
    return clip;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    if (!keepUrl) URL.revokeObjectURL(url);
  }
}

/**
 * Clinical 2D frontal-plane projection angle from image landmarks (hip-knee-ankle, valgus positive), the way it is
 * measured on front-on video. Returns NaN where the leg is too bent or too foreshortened for the angle to mean anything.
 */
export function fppa2d(seq, vw, vh) {
  const out = { L: new Float32Array(seq.length), R: new Float32Array(seq.length) };
  seq.forEach((s, i) => {
    const P = (k) => ({ x: s.image[k].x * vw, y: s.image[k].y * vh });
    const hl = P(23), hr = P(24);
    const lat = { x: hl.x - hr.x, y: hl.y - hr.y };
    for (const [side, h, k, a, sg] of [['L', 23, 25, 27, 1], ['R', 24, 26, 28, -1]]) {
      const H = P(h), K = P(k), A = P(a);
      const u = { x: K.x - H.x, y: K.y - H.y }, v = { x: A.x - K.x, y: A.y - K.y };
      const lu = Math.hypot(u.x, u.y), lv = Math.hypot(v.x, v.y);
      if (lu < 0.55 * lv || lv < 1) { out[side][i] = NaN; continue; }
      const dev = (Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / (lu * lv)))) * 180) / Math.PI;
      const ha = { x: A.x - H.x, y: A.y - H.y }, hl2 = Math.hypot(ha.x, ha.y) || 1;
      const t = ((K.x - H.x) * ha.x + (K.y - H.y) * ha.y) / (hl2 * hl2);
      const off = { x: K.x - (H.x + ha.x * t), y: K.y - (H.y + ha.y * t) };
      const medial = (off.x * lat.x + off.y * lat.y) * -sg;
      out[side][i] = medial >= 0 ? dev : -dev;
    }
  });
  return out;
}

export function postProcess(raw, { fps, height, hfov = 60, vw, vh, config = {} }) {
  const C = { ...TRACKING, ...config };
  let camMode = 'static', camDebug = null;
  // trim leading/trailing misses
  let a = 0, b = raw.length - 1;
  while (a <= b && !raw[a]) a++;
  while (b >= a && !raw[b]) b--;
  const seq = raw.slice(a, b + 1);
  if (seq.length < 8) throw new Error('No athlete was found in enough frames. Use a clip where the whole body is visible.');
  // fill short gaps by linear interpolation
  for (let i = 0; i < seq.length; i++) {
    if (seq[i]) continue;
    let j = i; while (j < seq.length && !seq[j]) j++;
    const p = seq[i - 1], q = seq[j];
    for (let k = i; k < j; k++) {
      const f = (k - i + 1) / (j - i + 1);
      seq[k] = {
        t: p.t + (q.t - p.t) * f,
        world: p.world.map((w, m) => ({ x: w.x + (q.world[m].x - w.x) * f, y: w.y + (q.world[m].y - w.y) * f, z: w.z + (q.world[m].z - w.z) * f })),
        image: p.image.map((w, m) => ({ x: w.x + (q.image[m].x - w.x) * f, y: w.y + (q.image[m].y - w.y) * f })),
        vis: p.vis, filled: true,
      };
    }
    i = j;
  }
  const swaps = fixLeftRightSwaps(seq, vw, vh, C.swapRatio);
  let frames;

  // Global translation with a pinhole camera. World landmarks are camera-aligned, so the in-image-plane
  // part of each segment (x, y) compared with its pixel length gives metres-per-pixel without
  // foreshortening errors. Distance = focal length (px) × metres-per-pixel, which recovers motion towards
  // or away from the camera that a pure 2D hip track would misread as rising or sinking.
  const f = (vw / 2) / Math.tan((hfov * Math.PI) / 360);
  const SEGS = [[23, 25], [25, 27], [24, 26], [26, 28], [11, 23], [12, 24], [11, 13], [12, 14]];
  const mppRaw = seq.map((s) => {
    let wsum = 0, psum = 0;
    for (const [a, b] of SEGS) {
      wsum += Math.hypot(s.world[a].x - s.world[b].x, s.world[a].y - s.world[b].y);
      psum += Math.hypot((s.image[a].x - s.image[b].x) * vw, (s.image[a].y - s.image[b].y) * vh);
    }
    return wsum / (psum || 1);
  });
  // robust smoothing: 5-frame median, then Gaussian
  const med = mppRaw.map((_, i) => {
    const w = mppRaw.slice(Math.max(0, i - 2), i + 3).sort((x, y) => x - y);
    return w[Math.floor(w.length / 2)];
  });
  const mpp = smooth1D(med, Math.max(0.5, C.mppSmoothSec * fps));
  // Hybrid coordinates: image-plane position from the 2D landmarks (accurate), depth from the 3D model, smoothed
  // over time on its own because the model's depth jitters frame to frame far more than image position does.
  const zRel = seq.map((sq) => { const z0 = (sq.world[23].z + sq.world[24].z) / 2; return sq.world.map((w) => w.z - z0); });
  const zS = [];
  for (let k = 0; k < 33; k++) { const col = smooth1D(zRel.map((r) => r[k]), Math.max(0.3, C.depthSmoothSec * fps)); col.forEach((v, i) => { (zS[i] ||= [])[k] = v; }); }
  frames = seq.map((sq, i) => {
    const hx = (sq.image[23].x + sq.image[24].x) / 2, hy = (sq.image[23].y + sq.image[24].y) / 2;
    return toJoints(sq.world.map((w, k) => ({ x: (sq.image[k].x - hx) * vw * mpp[i], y: (sq.image[k].y - hy) * vh * mpp[i], z: zS[i][k] })));
  });
  const headingFixes = fixHeading(frames, seq, vw, vh, mpp, C, fps);
  const framesFacing = frames.map((J) => { const l = J.hipL.clone().sub(J.hipR); l.y = 0; l.normalize(); return Math.abs(l.x); });
  const cam = seq.map((s, i) => {
    const hx = (s.image[23].x + s.image[24].x) / 2 * vw, hy = (s.image[23].y + s.image[24].y) / 2 * vh;
    const D = f * mpp[i];
    return new THREE.Vector3((hx - vw / 2) * mpp[i], -(hy - vh / 2) * mpp[i], -D);
  });
  // A panning camera keeps the athlete centred, so the image track under-reports travel. Foot-lock translation
  // (the planted foot stays fixed on the ground) recovers it. Use it when it explains far more travel than the image.
  const lock = footLockTranslation(frames, fps);
  const travel = (arr) => { const a = arr[0], b = arr[arr.length - 1]; return Math.hypot(b.x - a.x, b.z - a.z); };
  const camT = cam.map((c) => c.clone().sub(cam[0]));
  const usePan = travel(lock) > C.lockMinTravel && travel(lock) > C.lockRatio * travel(camT);
  frames = frames.map((J, i) => {
    const T = usePan ? new THREE.Vector3(lock[i].x, camT[i].y * 0, lock[i].z) : camT[i];
    for (const k in J) J[k].add(T);
    return J;
  });
  camMode = usePan ? 'panning (foot-lock)' : 'static';
  camDebug = { lock: +travel(lock).toFixed(2), image: +travel(camT).toFixed(2) };

  // zero-lag smoothing
  frames = smoothFrames(frames, Math.max(0.3, C.smoothSec * fps));

  // bone-length constraint (median lengths)
  const tree = [
    ['pelvis', 'hipL'], ['pelvis', 'hipR'], ['hipL', 'kneeL'], ['kneeL', 'ankleL'], ['ankleL', 'heelL'], ['ankleL', 'toeL'],
    ['hipR', 'kneeR'], ['kneeR', 'ankleR'], ['ankleR', 'heelR'], ['ankleR', 'toeR'],
    ['pelvis', 'spine'], ['spine', 'neck'], ['neck', 'head'], ['neck', 'shoulderL'], ['neck', 'shoulderR'],
    ['shoulderL', 'elbowL'], ['elbowL', 'wristL'], ['shoulderR', 'elbowR'], ['elbowR', 'wristR'],
    ['wristL', 'handL'], ['wristR', 'handR'], ['head', 'earL'], ['head', 'earR'],
  ];
  const median = (arr) => { const s = [...arr].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const len = {};
  for (const [p, c] of tree) len[p + c] = median(frames.map((J) => J[p].distanceTo(J[c])));
  // symmetric limbs
  for (const [a1, b1, a2, b2] of [['hipL', 'kneeL', 'hipR', 'kneeR'], ['kneeL', 'ankleL', 'kneeR', 'ankleR'], ['shoulderL', 'elbowL', 'shoulderR', 'elbowR'], ['elbowL', 'wristL', 'elbowR', 'wristR']]) {
    const m = (len[a1 + b1] + len[a2 + b2]) / 2; len[a1 + b1] = m; len[a2 + b2] = m;
  }
  frames = frames.map((J0) => {
    const J = {};
    for (const k in J0) J[k] = J0[k].clone();
    for (const [p, c] of tree) {
      const d = J0[c].clone().sub(J0[p]);
      const dl = d.length() || 1;
      J[c] = J[p].clone().add(d.multiplyScalar(len[p + c] / dl));
    }
    return J;
  });

  // height calibration: legs + trunk + head ≈ standing height
  const leg = len.hipLkneeL + len.kneeLankleL;
  const estH = leg / 0.491;
  const k = height / estH;
  frames.forEach((J) => { for (const n in J) J[n].multiplyScalar(k); });

  // floor plane levelling from the lowest foot points
  const lows = frames.map((J) => ['heelL', 'toeL', 'heelR', 'toeR'].map((n) => J[n]).reduce((m, p) => (p.y < m.y ? p : m)));
  const ys = lows.map((p) => p.y).sort((x, y) => x - y);
  const cut = ys[Math.floor(ys.length * 0.25)] + 0.04;
  const pts = lows.filter((p) => p.y <= cut);
  const spread = pts.length > 4 ? Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x)) + Math.max(...pts.map((p) => p.z)) - Math.min(...pts.map((p) => p.z)) : 0;
  // Only when the athlete covers some ground: someone squatting or jumping on one spot gives a tiny patch of floor, and
  // fitting a slope to it would tilt the whole body by mistake.
  const xs = frames.map((J) => J.pelvis.x), zs = frames.map((J) => J.pelvis.z);
  const covered = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
  if (spread > 0.6 && covered > C.levelMinTravel) {
    const n = planeNormal(pts);
    if (n && n.angleTo(new THREE.Vector3(0, 1, 0)) < (25 * Math.PI) / 180) {
      const q = new THREE.Quaternion().setFromUnitVectors(n, new THREE.Vector3(0, 1, 0));
      frames.forEach((J) => { for (const nn in J) J[nn].applyQuaternion(q); });
    }
  }
  // Ground level as a rolling lower envelope of the feet (window 0.8 s): monocular depth and camera-pitch
  // errors make the floor drift slowly across a clip, while athletes touch down at least that often.
  // Only near-stationary feet count as ground evidence (a kicking foot can skim the turf at speed).
  const nF = frames.length;
  const lowPt = (J, s) => (J['heel' + s].y < J['toe' + s].y ? J['heel' + s] : J['toe' + s]);
  const lowY = frames.map((J, i) => {
    let m = Infinity;
    for (const s of ['L', 'R']) {
      const a = lowPt(frames[Math.min(nF - 1, i + 1)], s), b = lowPt(frames[Math.max(0, i - 1)], s);
      const sp = (Math.hypot(a.x - b.x, a.z - b.z) * fps) / 2;
      if (sp < C.groundStillSpeed) m = Math.min(m, lowPt(J, s).y);
    }
    return m;
  });
  const allLow = frames.map((J) => Math.min(J.heelL.y, J.toeL.y, J.heelR.y, J.toeR.y));
  const half = Math.round(C.groundHalfSec * fps);
  const env = lowY.map((_, i) => {
    let m = Math.min(...lowY.slice(Math.max(0, i - half), i + half + 1));
    if (!Number.isFinite(m)) m = Math.min(...allLow.slice(Math.max(0, i - half), i + half + 1));
    return m;
  });
  const ground = smooth1D(env, Math.max(0.5, C.groundSmoothSec * fps));
  if (!usePan) plantStillFeet(ground, frames, seq, mpp, vw, vh, fps, C);
  const c0 = frames[0].pelvis.clone(); c0.y = 0;
  frames.forEach((J, i) => { for (const nn in J) { J[nn].sub(c0); J[nn].y -= ground[i]; } });

  // how front-on the camera saw the athlete: |heading · camera axis| per frame (frames are still camera-aligned here,
  // apart from a small floor-levelling tilt)
  const frontalFrames = framesFacing.map((c) => c > Math.cos((40 * Math.PI) / 180));
  const frontal = frontalFrames.filter(Boolean).length / frontalFrames.length;
  const f2 = fppa2d(seq, vw, vh);
  for (const sd of ['L', 'R']) {
    // gap-aware smoothing: bridge undefined frames by interpolation, smooth, then mask them again
    const src = Array.from(f2[sd]);
    const filled = src.slice();
    let last = -1;
    for (let i = 0; i <= filled.length; i++) {
      if (i < filled.length && !Number.isFinite(filled[i])) continue;
      for (let j = last + 1; j < i; j++) filled[j] = last < 0 ? (i < filled.length ? filled[i] : 0) : i >= filled.length ? filled[last] : filled[last] + ((filled[i] - filled[last]) * (j - last)) / (i - last);
      last = i;
    }
    f2[sd] = smooth1D(filled, Math.max(0.5, C.smoothSec * fps)).map((v, i) => (frontalFrames[i] && Number.isFinite(src[i]) ? v : NaN));
  }

  // contact detection
  const contact = detectContacts(frames, fps, C);
  // valgus is a stance measure (landing, cutting, single-leg squat): keep it only while that foot is on the ground
  for (const sd of ['L', 'R']) f2[sd] = f2[sd].map((v, i) => (contact[i][sd] ? v : NaN));
  return { id: 'vid:' + Date.now().toString(36), source: 'video', fps, height, frames, contact, defId: 'general', quality: { ...quality(seq), camera: camMode, travel: camDebug, headingFixes, swaps, scale: k, frontal, ...framing(seq), vw, vh, fps }, fppa2d: { L: Array.from(f2.L), R: Array.from(f2.R), frontal }, t0: seq[0].t };
}

// Pose trackers often swap left/right labels when the athlete faces away from the camera.
// Keep labels continuous: if swapping every left/right pair matches the previous frame's leg
// positions (in the image) clearly better, swap that frame.
const LR_PAIRS = [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];
const LEG_IDX = [[23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];
function fixLeftRightSwaps(seq, vw, vh, ratio = 0.6) {
  const d = (a, b) => Math.hypot((a.x - b.x) * vw, (a.y - b.y) * vh);
  let swaps = 0;
  for (let i = 1; i < seq.length; i++) {
    const p = seq[i - 1].image, c = seq[i].image;
    let same = 0, swap = 0;
    for (const [l, r] of LEG_IDX) {
      same += d(c[l], p[l]) + d(c[r], p[r]);
      swap += d(c[l], p[r]) + d(c[r], p[l]);
    }
    if (swap < same * ratio) {
      const s = seq[i];
      const sw = (arr) => { const o = arr.slice(); for (const [l, r] of LR_PAIRS) { o[l] = arr[r]; o[r] = arr[l]; } return o; };
      seq[i] = { ...s, image: sw(s.image), world: sw(s.world), vis: sw(s.vis) };
      swaps++;
    }
  }
  return swaps;
}

/**
 * Single-camera 3D often gets the depth of left/right pairs wrong, turning the hip or shoulder line by up to 90°
 * (the reconstructed athlete then "crab-runs" or turns side-on). The side-to-side part of each line comes from the
 * image and is reliable; only its depth is uncertain. So a hip, shoulder or ear line that disagrees with the heading
 * (from where the face and feet point) by more than the agreement angle, or that collapses, keeps its image
 * position and has its depth rebuilt: the depth that restores the line's real width, on whichever side agrees with
 * the heading. Lines that agree are left alone, so genuine trunk rotation (golf, bowling, throwing) is preserved.
 */
function fixHeading(frames, seq, vw, vh, mpp, C = TRACKING, fps = 30) {
  const n = frames.length;
  const hx = [], hz = [];
  for (let i = 0; i < n; i++) {
    const J = frames[i], s = seq[i];
    const h = new THREE.Vector3();
    const nose = new THREE.Vector3((s.image[0].x - (s.image[7].x + s.image[8].x) / 2) * vw * mpp[i], 0, -(s.world[0].z - (s.world[7].z + s.world[8].z) / 2));
    if (nose.length() > 0.03) h.add(nose.normalize());
    for (const sd of ['L', 'R']) {
      const f = J['toe' + sd].clone().sub(J['heel' + sd]); f.y = 0;
      if (f.length() > 0.04) h.add(f.normalize());
    }
    hx.push(h.x); hz.push(h.z);
  }
  const sx = smooth1D(hx, Math.max(0.5, C.headingSmoothSec * fps)), sz = smooth1D(hz, Math.max(0.5, C.headingSmoothSec * fps));
  const WIDTH = { hip: 0.17, shoulder: 0.3, ear: 0.15 };
  const PAIRS = [['hipL', 'hipR', WIDTH.hip], ['shoulderL', 'shoulderR', WIDTH.shoulder], ['earL', 'earR', WIDTH.ear]];
  // each line's real width: the widest it ever looks across the clip (robust 90th percentile), never below the floor
  const realW = {};
  for (const [L, R, w] of PAIRS) {
    const ws = frames.map((J) => Math.hypot(J[L].x - J[R].x, J[L].z - J[R].z)).sort((a, b) => a - b);
    realW[L] = Math.max(w, ws[Math.floor(ws.length * 0.9)] || w);
  }
  let fixes = 0;
  for (let i = 0; i < n; i++) {
    const h = new THREE.Vector3(sx[i], 0, sz[i]);
    if (h.length() < 0.3) continue;
    h.normalize();
    const lat = new THREE.Vector3(h.z, 0, -h.x); // body-left
    const J = frames[i];
    for (const [L, R, w] of PAIRS) {
      const m = J[L].clone().add(J[R]).multiplyScalar(0.5);
      const sep = J[L].clone().sub(J[R]);
      const sh = new THREE.Vector3(sep.x, 0, sep.z);
      const ok = sh.length() > 0.5 * w && sh.clone().normalize().dot(lat) > Math.cos((C.headingAgreeDeg * Math.PI) / 180);
      if (ok) continue;
      // keep the image's side-to-side separation; choose the depth that restores the real width, on the heading's side.
      // If the heading clearly puts this line across the image but the image has it the other way round, the
      // tracker swapped the left/right labels: flip it rather than turn the athlete round.
      const sx = Math.abs(lat.x) > 0.85 && sep.x * lat.x < 0 && Math.abs(sep.x) > 0.5 * realW[L] ? -sep.x : sep.x;
      const W = Math.max(realW[L], Math.abs(sx));
      const dz = Math.sqrt(Math.max(0, W * W - sx * sx));
      const a = new THREE.Vector3(sx, 0, dz), b = new THREE.Vector3(sx, 0, -dz);
      const ns = a.clone().normalize().dot(lat) >= b.clone().normalize().dot(lat) ? a : b;
      ns.y = sep.y;
      J[L] = m.clone().addScaledVector(ns, 0.5); J[R] = m.clone().addScaledVector(ns, -0.5);
      if (L === 'hipL') J.pelvis = m.clone();
      fixes++;
    }
    J.neck = J.shoulderL.clone().add(J.shoulderR).multiplyScalar(0.5);
    J.spine = J.pelvis.clone().lerp(J.neck, 0.5);
  }
  return fixes;
}

/**
 * Root travel from planted feet, on hip-centred frames (x, z only). The planted foot is the one sliding backward
 * relative to the hips (against the facing direction); the swinging foot moves forward. Heights are not used,
 * because single-camera depth makes the far-side foot's height unreliable.
 */
function footLockTranslation(frames, fps) {
  const n = frames.length;
  const foot = (J, s) => J['heel' + s].clone().lerp(J['toe' + s], 0.5);
  const vel = [new THREE.Vector3()];
  let v = new THREE.Vector3();
  for (let i = 1; i < n; i++) {
    const J = frames[i], P = frames[i - 1];
    const lat = J.hipL.clone().sub(J.hipR); lat.y = 0;
    const fwd = new THREE.Vector3(-lat.z, 0, lat.x).normalize();
    const dL = foot(J, 'L').sub(foot(P, 'L')), dR = foot(J, 'R').sub(foot(P, 'R'));
    dL.y = 0; dR.y = 0;
    const bL = dL.dot(fwd), bR = dR.dot(fwd);
    const d = bL < bR ? dL : dR;
    if (Math.min(bL, bR) < 0) v = d.clone().multiplyScalar(-fps);
    vel.push(v.clone());
  }
  const sx = smooth1D(vel.map((q) => q.x), 2), sz = smooth1D(vel.map((q) => q.z), 2);
  const out = [new THREE.Vector3()];
  for (let i = 1; i < n; i++) out.push(out[i - 1].clone().add(new THREE.Vector3(sx[i] / fps, 0, sz[i] / fps)));
  return out;
}

/**
 * A foot that stays still in the picture is on the floor, whatever the estimated depth does. Depth drifts when the legs
 * fold towards the camera (a squat filmed from the front), which used to lift the whole body off the ground (issue #2).
 * So while a foot is still, the floor is set to that foot; in between, such as during a jump, the correction is blended.
 * A foot counts as still only for a sustained moment, so the top of a jump doesn't. Changes `ground` in place.
 */
function plantStillFeet(ground, frames, seq, mpp, vw, vh, fps, C) {
  const n = frames.length;
  const FEET = { L: [27, 29, 31], R: [28, 30, 32] };
  const low = (J, s) => Math.min(J['heel' + s].y, J['toe' + s].y);
  const still = {};
  const minRun = Math.max(3, Math.round(C.plantMinSec * fps)), step = Math.max(1, Math.round(0.066 * fps));
  for (const s of ['L', 'R']) {
    const at = (i, ax) => FEET[s].reduce((sum, k) => sum + seq[i].image[k][ax], 0) / 3;
    const slow = frames.map((_, i) => {
      const a = Math.max(0, i - step), b = Math.min(n - 1, i + step);
      return (Math.hypot((at(b, 'x') - at(a, 'x')) * vw, (at(b, 'y') - at(a, 'y')) * vh) * mpp[i] * fps) / (b - a) < C.plantMaxSpeed;
    });
    still[s] = slow.map(() => false);
    for (let i = 0; i < n;) {
      let j = i; while (j < n && slow[j] === slow[i]) j++;
      if (slow[i] && j - i >= minRun) still[s].fill(true, i, j);
      i = j;
    }
  }
  const fix = frames.map((J, i) => {
    const lowest = Math.min(low(J, 'L'), low(J, 'R'));
    // a foot held in the air can be still too, so it must also be about as low as the other one
    const ys = ['L', 'R'].filter((s) => still[s][i] && low(J, s) - lowest < C.plantHeightTol).map((s) => low(J, s));
    return ys.length ? Math.min(...ys) - ground[i] : null;
  });
  const known = fix.flatMap((v, i) => (v === null ? [] : [i]));
  if (!known.length) return;
  const filled = fix.map((v, i) => {
    if (v !== null) return v;
    const b = known.find((k) => k > i), a = known.findLast((k) => k < i);
    if (a === undefined) return fix[b];
    if (b === undefined) return fix[a];
    return fix[a] + ((fix[b] - fix[a]) * (i - a)) / (b - a);
  });
  smooth1D(filled, Math.max(0.5, C.plantSmoothSec * fps)).forEach((v, i) => { ground[i] += v; });
}

function smoothFrames(frames, sigma) {
  const out = frames.map(() => ({}));
  for (const name of JOINTS) {
    const xs = smooth1D(frames.map((J) => J[name].x), sigma);
    const ys = smooth1D(frames.map((J) => J[name].y), sigma);
    const zs = smooth1D(frames.map((J) => J[name].z), sigma);
    out.forEach((J, i) => { J[name] = new THREE.Vector3(xs[i], ys[i], zs[i]); });
  }
  return out;
}

function planeNormal(pts) {
  const c = new THREE.Vector3();
  pts.forEach((p) => c.add(p)); c.multiplyScalar(1 / pts.length);
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of pts) {
    const d = [p.x - c.x, p.y - c.y, p.z - c.z];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i][j] += d[i] * d[j];
  }
  // smallest eigenvector via inverse power iteration on (M + eps I)
  const eps = 1e-6;
  const A = m.map((r, i) => r.map((v, j) => v + (i === j ? eps : 0)));
  const inv = invert3(A);
  if (!inv) return null;
  let v = [0, 1, 0];
  for (let it = 0; it < 30; it++) {
    const w = [0, 1, 2].map((i) => inv[i][0] * v[0] + inv[i][1] * v[1] + inv[i][2] * v[2]);
    const l = Math.hypot(...w) || 1;
    v = w.map((x) => x / l);
  }
  const n = new THREE.Vector3(...v);
  if (n.y < 0) n.negate();
  return n;
}
function invert3(m) {
  const [a, b, c] = m[0], [d, e, f] = m[1], [g, h, i] = m[2];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ];
}

export function detectContacts(frames, fps, C = TRACKING) {
  const n = frames.length;
  const out = frames.map(() => ({ L: false, R: false }));
  for (const s of ['L', 'R']) {
    const low = frames.map((J) => (J['heel' + s].y < J['toe' + s].y ? J['heel' + s] : J['toe' + s]));
    // Height relative to this foot's own rolling low point: monocular depth error biases each foot
    // differently, but a foot in stance still sits at the bottom of its own trajectory.
    const ys = low.map((p) => p.y);
    const half = Math.round(C.contactOwnHalfSec * fps);
    const own = ys.map((_, i) => Math.min(...ys.slice(Math.max(0, i - half), i + half + 1)));
    const sp = low.map((p, i) => {
      const q = low[Math.min(n - 1, i + 1)], r = low[Math.max(0, i - 1)];
      return (Math.hypot(q.x - r.x, q.z - r.z) * fps) / 2;
    });
    const spS = smooth1D(sp, 1);
    const raw = low.map((p, i) => (p.y - own[i] < C.contactHeightTol && p.y < C.contactMaxHeight && spS[i] < C.contactMaxSpeed) || (spS[i] < C.contactStillSpeed && p.y < C.contactStillMaxHeight));
    // debounce: ≥3 frames at 30 fps
    const minRun = Math.max(2, Math.round(fps * C.contactMinRunSec));
    let i = 0;
    while (i < n) {
      let j = i; while (j < n && raw[j] === raw[i]) j++;
      const short = j - i < minRun;
      // short contact blips are dropped; short gaps inside a contact are bridged
      const val = raw[i] ? !short : short && i > 0 && j < n;
      for (let k = i; k < j; k++) out[k][s] = val;
      i = j;
    }
  }
  return out;
}

/** How big the athlete is in the frame and how often the body touches the image edge (cut off). */
function framing(seq) {
  const BODY = [0, 11, 12, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
  const sizes = [];
  let edge = 0;
  for (const s of seq) {
    const ys = BODY.map((k) => s.image[k].y), xs = BODY.map((k) => s.image[k].x);
    sizes.push(Math.max(...ys) - Math.min(...ys));
    if (Math.max(...ys) > 0.985 || Math.min(...ys) < 0.015 || Math.min(...xs) < 0.01 || Math.max(...xs) > 0.99) edge++;
  }
  sizes.sort((a, b) => a - b);
  return { bodyFrac: sizes[Math.floor(sizes.length / 2)], edgeFrac: edge / seq.length };
}

function quality(seq) {
  const filled = seq.filter((s) => s.filled).length;
  const vis = seq.filter((s) => !s.filled).map((s) => {
    const idx = [11, 12, 23, 24, 25, 26, 27, 28];
    return idx.reduce((a, i) => a + (s.vis[i] ?? 1), 0) / idx.length;
  });
  const meanVis = vis.length ? vis.reduce((a, b) => a + b, 0) / vis.length : 0;
  return { frames: seq.length, filled, visibility: meanVis };
}
