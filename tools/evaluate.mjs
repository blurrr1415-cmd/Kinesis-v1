// Scores the tracking pipeline against ground truth produced by tools/synth.mjs.
import * as THREE from 'three';
import { postProcess, fppa2d } from '../src/tracking.js';
import { analyse, frameAxes } from '../src/analysis.js';
import { GENERAL_DEF } from '../src/library.js';
import { film, truthClips } from './synth.mjs';

const ANGLES = ['kneeFlex.L', 'kneeFlex.R', 'hipFlex.L', 'hipFlex.R', 'ankleDF.L', 'ankleDF.R', 'trunkFlex', 'elbowFlex.L', 'elbowFlex.R'];
const truthCache = new Map();

/** Fixed set of filmed trials (deterministic). */
export function makeTrials({ views = ['side', 'front', 'oblique', 'back'], pans = [false, true] } = {}) {
  const trials = [];
  let seed = 11;
  for (const c of truthClips()) {
    for (const view of views) {
      const pan = c.kind === 'mocap' || c.frames.at(-1).pelvis.distanceTo(c.frames[0].pelvis) > 1.5 ? pans[seed % pans.length] : false;
      const sd = seed++;
      trials.push({ clip: c, view, pan, seed: sd, filmed: film(c, { view, pan, seed: sd }) });
    }
  }
  return trials;
}

function rmse(a, b) {
  let s = 0, n = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { if (Number.isFinite(a[i]) && Number.isFinite(b[i])) { s += (a[i] - b[i]) ** 2; n++; } }
  return n ? Math.sqrt(s / n) : NaN;
}
const yawDiff = (a, b) => { let d = Math.atan2(a.x, a.z) - Math.atan2(b.x, b.z); while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return Math.abs(d) * 180 / Math.PI; };

export function evaluateTrial(trial, config = {}) {
  const { filmed, clip } = trial;
  let out;
  try {
    out = postProcess(filmed.raw, { fps: filmed.fps, height: 1.78, hfov: filmed.hfov, vw: filmed.vw, vh: filmed.vh, config });
  } catch (e) { return { failed: true, error: e.message }; }
  if (!truthCache.has(clip.id)) truthCache.set(clip.id, analyse(clip, GENERAL_DEF));
  const tA = truthCache.get(clip.id);
  const oA = analyse(out, GENERAL_DEF);
  // measured on every view, including angles the app leaves blank there
  const all = analyse({ ...out, fppa2d: undefined }, GENERAL_DEF);
  const angle = ANGLES.map((k) => rmse(tA.S[k], all.S[k])).filter(Number.isFinite);
  // valgus truth = the clinical 2D angle a noise-free camera at the same spot would measure (front/back views only)
  let vv = [];
  if (out.fppa2d && out.fppa2d.frontal >= 0.5) {
    const clean = film(clip, { view: trial.view, pan: trial.pan, seed: trial.seed ?? 1, noise: { px: 0, xy: 0, z: 0, collapse: 0, swaps: 0, drop: 0, depthScale: 1 } });
    const tv = fppa2d(clean.raw, clean.vw, clean.vh);
    const stance = (sd) => Array.from(tv[sd], (v, i) => (clip.contact[i]?.[sd] ? v : NaN));
    vv = ['L', 'R'].map((sd) => rmse(stance(sd), oA.S['fppa.' + sd])).filter(Number.isFinite);
  }
  const valgus = vv.length ? vv.reduce((a, b) => a + b, 0) / vv.length : NaN;
  let agree = 0, tot = 0;
  for (let i = 0; i < Math.min(out.contact.length, clip.contact.length); i++) for (const s of ['L', 'R']) { tot++; if (out.contact[i][s] === clip.contact[i][s]) agree++; }
  let head = 0, hn = 0;
  for (let i = 0; i < out.frames.length; i += 2) {
    const T = filmed.camAligned(i);
    head += yawDiff(frameAxes(T).fwdH, frameAxes(out.frames[i]).fwdH); hn++;
  }
  const spd = (F, fps) => { let s = 0; for (let i = 1; i < F.length; i++) { const d = F[i].pelvis.clone().sub(F[i - 1].pelvis); d.y = 0; s += d.length() * fps; } return s / (F.length - 1); };
  const vT = spd(clip.frames, clip.fps), vO = spd(out.frames, out.fps);
  return {
    angleRmse: angle.reduce((a, b) => a + b, 0) / angle.length,
    valgusRmse: valgus,
    contactAcc: tot ? agree / tot : 0,
    headingErr: head / hn,
    speedErr: vT > 0.3 ? Math.abs(vO - vT) / vT : Math.abs(vO - vT),
    speedTrue: vT, speedOut: vO,
  };
}

/** Single score to minimise (weights chosen so each term is worth roughly the same at typical error levels). */
export function lossOf(m) {
  if (m.failed) return 50;
  return m.angleRmse / 5 + (Number.isFinite(m.valgusRmse) ? m.valgusRmse : 0) / 5 + (1 - m.contactAcc) * 10 + m.headingErr / 15 + Math.min(2, m.speedErr) * 3;
}

export function summarise(results) {
  const ok = results.filter((r) => !r.failed);
  const mean = (k) => { const v = ok.map((r) => r[k]).filter(Number.isFinite); return v.reduce((a, b) => a + b, 0) / (v.length || 1); };
  const pct = (k, q) => { const v = ok.map((r) => r[k]).sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(v.length * q))]; };
  return {
    trials: results.length, failed: results.length - ok.length,
    angleRmse: mean('angleRmse'), angleRmseP90: pct('angleRmse', 0.9),
    valgusRmse: mean('valgusRmse'), contactAcc: mean('contactAcc'), headingErr: mean('headingErr'), speedErr: mean('speedErr'),
    loss: results.reduce((a, r) => a + lossOf(r), 0) / results.length,
  };
}

export { truthClips, THREE };
