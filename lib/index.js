// kinesis-pose: MediaPipe pose results in, steady joint angles out. Plain numbers only, no 3D types in the public API.
import { postProcess } from '../src/tracking.js';
import { analyse, METRICS, metricSeries } from '../src/analysis.js';
import { assessClip } from '../src/quality.js';
import { JOINTS } from '../src/body.js';
import { INFO } from '../src/learn.js';

const NAMES = {
  kneeFlex: 'kneeBend', hipFlex: 'hipBend', ankleDF: 'ankleBend', fppa: 'kneeInOut', shElev: 'armRaise', elbowFlex: 'elbowBend',
  trunkFlex: 'trunkLeanForward', trunkLat: 'trunkLeanSideways', footSpeed: 'footSpeed', comHeight: 'balancePointHeight', comSpeed: 'bodySpeed',
};

/** What each measurement is: { label, unit, sided, about }. */
export const MEASUREMENTS = Object.fromEntries(Object.entries(NAMES).map(([id, name]) => [name, { label: METRICS[id].label, unit: METRICS[id].unit, sided: !!METRICS[id].sided, about: INFO[id] }]));

const number = (v, name, min, max) => {
  if (!Number.isFinite(v) || v < min || v > max) throw new RangeError(`${name} must be a number from ${min} to ${max}, but got ${v}`);
  return v;
};

/**
 * Turn the pose results for one person's movement into joint angles.
 * @param results one PoseLandmarker result per video frame, in order and evenly spaced; null where nobody was found
 * @param options { fps, personHeight (metres), videoWidth, videoHeight (pixels) }
 */
export function analysePose(results, { fps, personHeight, videoWidth, videoHeight } = {}) {
  if (!Array.isArray(results)) throw new TypeError('results must be an array with one MediaPipe pose result per frame');
  number(fps, 'fps', 10, 240);
  number(personHeight, 'personHeight (in metres)', 0.5, 2.6);
  number(videoWidth, 'videoWidth', 1, 20000);
  number(videoHeight, 'videoHeight', 1, 20000);
  const raw = results.map((r, i) => {
    const world = r?.worldLandmarks?.[0], image = r?.landmarks?.[0];
    if (!world?.length || !image?.length) return null;
    if (world.length !== 33 || image.length !== 33) throw new TypeError(`frame ${i} has ${world.length} landmarks, but MediaPipe Pose gives 33`);
    // copied, because MediaPipe results are the caller's
    return { t: i / fps, world: world.map(({ x, y, z }) => ({ x, y, z })), image: image.map(({ x, y }) => ({ x, y })), vis: image.map((p) => p.visibility ?? 1) };
  });
  const clip = postProcess(raw, { fps, height: personHeight, vw: videoWidth, vh: videoHeight });
  const { S } = analyse(clip);
  const quality = assessClip(clip);
  const list = (key) => Array.from(S[key], (v) => (Number.isFinite(v) ? v : null));
  const measurements = {};
  for (const [id, name] of Object.entries(NAMES)) {
    const keys = metricSeries(id);
    measurements[name] = keys.length === 2 ? { left: list(keys[0]), right: list(keys[1]) } : list(keys[0]);
  }
  return {
    fps,
    /** Seconds from the start of `results`, one per output frame. Empty frames at either end are trimmed. */
    times: clip.frames.map((_, i) => clip.t0 + i / fps),
    measurements,
    /** Joint positions in metres: y is up and the floor is y = 0. */
    joints: clip.frames.map((J) => Object.fromEntries(JOINTS.filter((n) => J[n]).map((n) => [n, [J[n].x, J[n].y, J[n].z]]))),
    onGround: { left: clip.contact.map((c) => c.L), right: clip.contact.map((c) => c.R) },
    camera: { front: 'front-or-back', oblique: 'angled', side: 'side' }[quality.view],
    warnings: quality.checks.filter((c) => c.status !== 'pass').map((c) => `${c.label}. ${c.advice}`),
  };
}
