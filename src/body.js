// Body model: joint set, anthropometrics and forward kinematics.
// World frame: +x = athlete's left at neutral yaw, +y = up, +z = forward. Metres.
import * as THREE from 'three';

export const JOINTS = [
  'pelvis', 'spine', 'neck', 'head',
  'hipL', 'kneeL', 'ankleL', 'heelL', 'toeL',
  'hipR', 'kneeR', 'ankleR', 'heelR', 'toeR',
  'shoulderL', 'elbowL', 'wristL',
  'shoulderR', 'elbowR', 'wristR',
  'handL', 'handR', 'earL', 'earR',
];

/** Fill in joints that older clips (or partial data) don't carry. */
export function completeJoints(J, H = 1.78) {
  for (const s of ['L', 'R']) {
    if (!J['hand' + s]) {
      const d = J['wrist' + s].clone().sub(J['elbow' + s]).normalize();
      J['hand' + s] = J['wrist' + s].clone().addScaledVector(d, 0.055 * H);
    }
  }
  if (!J.earL || !J.earR) {
    let lat = J.shoulderL.clone().sub(J.shoulderR); lat.normalize();
    J.earL = J.head.clone().addScaledVector(lat, 0.042 * H);
    J.earR = J.head.clone().addScaledVector(lat, -0.042 * H);
  }
  return J;
}

export const BONES = [
  ['pelvis', 'spine'], ['spine', 'neck'], ['neck', 'head'],
  ['pelvis', 'hipL'], ['hipL', 'kneeL'], ['kneeL', 'ankleL'], ['ankleL', 'heelL'], ['ankleL', 'toeL'], ['heelL', 'toeL'],
  ['pelvis', 'hipR'], ['hipR', 'kneeR'], ['kneeR', 'ankleR'], ['ankleR', 'heelR'], ['ankleR', 'toeR'], ['heelR', 'toeR'],
  ['neck', 'shoulderL'], ['shoulderL', 'elbowL'], ['elbowL', 'wristL'],
  ['neck', 'shoulderR'], ['shoulderR', 'elbowR'], ['elbowR', 'wristR'],
];

// Segment proportions of standing height (Winter, Biomechanics and Motor Control of Human Movement).
export function dims(H) {
  return {
    H,
    thigh: 0.245 * H,
    shank: 0.246 * H,
    ankleH: 0.039 * H,
    footFwd: 0.11 * H,
    heelBack: 0.035 * H,
    hipHalf: 0.05 * H,
    trunk: 0.288 * H,
    shHalf: 0.112 * H,
    shDrop: 0.012 * H,
    upperArm: 0.186 * H,
    forearm: 0.146 * H,
    neckHead: 0.1 * H,
    headR: 0.062 * H,
  };
}

// Segment masses (fraction of body mass) and centre-of-mass location (fraction from proximal joint).
// Dempster via Winter. Sum = 1.0.
export const SEGMENTS = [
  { id: 'head', mass: 0.081, a: 'head', b: 'head', f: 0 },
  { id: 'trunk', mass: 0.497, a: 'pelvis', b: 'neck', f: 0.5 },
  { id: 'upperArmL', mass: 0.028, a: 'shoulderL', b: 'elbowL', f: 0.436 },
  { id: 'upperArmR', mass: 0.028, a: 'shoulderR', b: 'elbowR', f: 0.436 },
  { id: 'forearmL', mass: 0.022, a: 'elbowL', b: 'wristL', f: 0.682 },
  { id: 'forearmR', mass: 0.022, a: 'elbowR', b: 'wristR', f: 0.682 },
  { id: 'thighL', mass: 0.1, a: 'hipL', b: 'kneeL', f: 0.433 },
  { id: 'thighR', mass: 0.1, a: 'hipR', b: 'kneeR', f: 0.433 },
  { id: 'shankL', mass: 0.0465, a: 'kneeL', b: 'ankleL', f: 0.433 },
  { id: 'shankR', mass: 0.0465, a: 'kneeR', b: 'ankleR', f: 0.433 },
  { id: 'footL', mass: 0.0145, foot: 'L' },
  { id: 'footR', mass: 0.0145, foot: 'R' },
];

export function segmentCom(seg, J, out = new THREE.Vector3()) {
  if (seg.foot) {
    const s = seg.foot;
    return out.copy(J['ankle' + s]).multiplyScalar(0.5)
      .addScaledVector(J['heel' + s], 0.25).addScaledVector(J['toe' + s], 0.25);
  }
  return out.copy(J[seg.a]).lerp(J[seg.b], seg.f);
}

// ---- Forward kinematics from a joint-angle pose (degrees) ----
// Pose keys:
//  pTilt (pelvis pitch, + forward), pObl (+ = right side drops), pYaw (+ = turn to the left)
//  tFlex (+ forward), tLat (+ lean to the left), tRot (+ rotate to the left) — trunk relative to pelvis
//  hFlex (neck, + chin down)
//  lHip/rHip (flexion +), lAbd/rAbd (abduction +), lHRot/rHRot (internal rotation +), lKnee/rKnee (flexion +), lAnk/rAnk (dorsiflexion +)
//  lSh/rSh (shoulder flexion, 180 = overhead, negative = extension behind), lShAbd/rShAbd (abduction +), lElb/rElb (flexion +)
export const POSE_KEYS = [
  'pTilt', 'pObl', 'pYaw', 'tFlex', 'tLat', 'tRot', 'hFlex',
  'lHip', 'lAbd', 'lHRot', 'lKnee', 'lAnk', 'rHip', 'rAbd', 'rHRot', 'rKnee', 'rAnk',
  'lSh', 'lShAbd', 'lElb', 'rSh', 'rShAbd', 'rElb',
];

export const NEUTRAL = {
  pTilt: 0, pObl: 0, pYaw: 0, tFlex: 3, tLat: 0, tRot: 0, hFlex: 0,
  lHip: 2, lAbd: 4, lHRot: 0, lKnee: 4, lAnk: 0, rHip: 2, rAbd: 4, rHRot: 0, rKnee: 4, rAnk: 0,
  lSh: 4, lShAbd: 9, lElb: 12, rSh: 4, rShAbd: 9, rElb: 12,
};

const D2R = Math.PI / 180;
const AX = new THREE.Vector3(1, 0, 0);
const AY = new THREE.Vector3(0, 1, 0);
const AZ = new THREE.Vector3(0, 0, 1);

function rot(axis, deg) { return new THREE.Quaternion().setFromAxisAngle(axis, deg * D2R); }
function chain(base, ...qs) { const q = base.clone(); for (const x of qs) q.multiply(x); return q; }
function off(q, x, y, z) { return new THREE.Vector3(x, y, z).applyQuaternion(q); }

/** Returns joint positions with the pelvis (hip-joint midpoint) at the origin. */
export function forwardKinematics(p, d) {
  const J = {};
  const qP = chain(rot(AY, p.pYaw), rot(AX, p.pTilt), rot(AZ, p.pObl));
  const qT = chain(qP, rot(AY, p.tRot), rot(AX, p.tFlex), rot(AZ, -p.tLat));
  const qH = chain(qT, rot(AX, p.hFlex));

  J.pelvis = new THREE.Vector3();
  J.spine = off(qT, 0, d.trunk * 0.5, 0);
  J.neck = off(qT, 0, d.trunk, 0);
  J.head = J.neck.clone().add(off(qH, 0, d.neckHead, 0.012 * d.H));

  for (const s of ['L', 'R']) {
    const sg = s === 'L' ? 1 : -1;
    const k = s === 'L' ? 'l' : 'r';
    const hip = off(qP, sg * d.hipHalf, 0, 0);
    const qThigh = chain(qP, rot(AZ, sg * p[k + 'Abd']), rot(AX, -p[k + 'Hip']), rot(AY, -sg * p[k + 'HRot']));
    const knee = hip.clone().add(off(qThigh, 0, -d.thigh, 0));
    const qShank = chain(qThigh, rot(AX, p[k + 'Knee']));
    const ankle = knee.clone().add(off(qShank, 0, -d.shank, 0));
    const qFoot = chain(qShank, rot(AX, -p[k + 'Ank']));
    J['hip' + s] = hip;
    J['knee' + s] = knee;
    J['ankle' + s] = ankle;
    J['toe' + s] = ankle.clone().add(off(qFoot, 0, -d.ankleH, d.footFwd));
    J['heel' + s] = ankle.clone().add(off(qFoot, 0, -d.ankleH, -d.heelBack));

    const sh = J.neck.clone().add(off(qT, sg * d.shHalf, -d.shDrop, 0));
    const qUA = chain(qT, rot(AZ, sg * p[k + 'ShAbd']), rot(AX, -p[k + 'Sh']));
    const elbow = sh.clone().add(off(qUA, 0, -d.upperArm, 0));
    const qFA = chain(qUA, rot(AX, -p[k + 'Elb']));
    J['shoulder' + s] = sh;
    J['elbow' + s] = elbow;
    J['wrist' + s] = elbow.clone().add(off(qFA, 0, -d.forearm, 0));
    J['hand' + s] = J['wrist' + s].clone().add(off(qFA, 0, -0.055 * d.H, 0));
    J['ear' + s] = J.head.clone().add(off(qH, sg * 0.042 * d.H, -0.005 * d.H, 0));
  }
  return J;
}

export function cloneJoints(J) {
  const o = {};
  for (const k in J) o[k] = J[k].clone();
  return o;
}

export function translateJoints(J, v) {
  for (const k in J) J[k].add(v);
  return J;
}
