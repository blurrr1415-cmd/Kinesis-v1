// Converts CMU motion capture (BVH, free for commercial use) into Kinesis clips: world joint positions at 60 fps,
// scaled to a 1.78 m athlete, floor at y = 0, with foot contacts. Output: public/mocap/<id>.json
// Run: node tools/convert_mocap.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { BVHLoader } from 'three/examples/jsm/loaders/BVHLoader.js';
import { JOINTS } from '../src/body.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(root, 'assets/mocap');
const OUT = path.join(root, 'public/mocap');
fs.mkdirSync(OUT, { recursive: true });

// id, file, name, movement type, trim mode
const CLIPS = [
  { id: 'mc-run-09_01', file: '09_01.bvh', name: 'Run · motion capture', defId: 'mc-run', trim: 'all' },
  { id: 'mc-run-09_02', file: '09_02.bvh', name: 'Run (second take) · motion capture', defId: 'mc-run', trim: 'all' },
  { id: 'mc-run-16_35', file: '16_35.bvh', name: 'Run, faster · motion capture', defId: 'mc-run', trim: 'all' },
  { id: 'mc-run-35_17', file: '35_17.bvh', name: 'Jog · motion capture', defId: 'mc-run', trim: 'all' },
  { id: 'mc-kick-10_01', file: '10_01.bvh', name: 'Kick · motion capture', defId: 'mc-kick', trim: 'kick' },
  { id: 'mc-kick-10_02', file: '10_02.bvh', name: 'Kick (second take) · motion capture', defId: 'mc-kick', trim: 'kick' },
  { id: 'mc-kick-11_01', file: '11_01.bvh', name: 'Kick, other player · motion capture', defId: 'mc-kick', trim: 'kick' },
];

const MAP = {
  hipL: 'LeftUpLeg', kneeL: 'LeftLeg', ankleL: 'LeftFoot', ballL: 'LeftToeBase',
  hipR: 'RightUpLeg', kneeR: 'RightLeg', ankleR: 'RightFoot', ballR: 'RightToeBase',
  shoulderL: 'LeftArm', elbowL: 'LeftForeArm', wristL: 'LeftHand', handL: 'LeftFingerBase',
  shoulderR: 'RightArm', elbowR: 'RightForeArm', wristR: 'RightHand', handR: 'RightFingerBase',
  neckTop: 'Neck1', headBase: 'Head', lowerBack: 'LowerBack',
};

const loader = new BVHLoader();
for (const c of CLIPS) {
  const text = fs.readFileSync(path.join(SRC, c.file), 'utf8');
  const { skeleton, clip } = loader.parse(text);
  const rootBone = skeleton.bones[0];
  const holder = new THREE.Object3D();
  holder.add(rootBone);
  const mixer = new THREE.AnimationMixer(rootBone);
  mixer.clipAction(clip).play();
  const byName = Object.fromEntries(skeleton.bones.map((b) => [b.name, b]));
  const srcFps = Math.round(clip.tracks[0].times.length / clip.duration) || 120;
  const fps = 60;
  const n = Math.floor(clip.duration * fps);
  const raw = [];
  for (let i = 0; i < n; i++) {
    mixer.setTime(i / fps);
    holder.updateMatrixWorld(true);
    const P = {};
    for (const [k, name] of Object.entries(MAP)) P[k] = byName[name].getWorldPosition(new THREE.Vector3());
    raw.push(P);
  }
  // scale: leg length (hip→knee→ankle) = 0.491 × 1.78 m
  const legLen = (P) => P.hipL.distanceTo(P.kneeL) + P.kneeL.distanceTo(P.ankleL);
  const scale = (0.491 * 1.78) / legLen(raw[0]);
  const frames = raw.map((P) => {
    const J = {};
    for (const k in P) J[k] = P[k].multiplyScalar(scale);
    const pelvis = J.hipL.clone().add(J.hipR).multiplyScalar(0.5);
    const neck = J.shoulderL.clone().add(J.shoulderR).multiplyScalar(0.5);
    const up = J.headBase.clone().sub(J.neckTop).normalize();
    const lat = J.shoulderL.clone().sub(J.shoulderR).normalize();
    const out = {
      pelvis, spine: pelvis.clone().lerp(neck, 0.5), neck,
      head: J.headBase.clone().addScaledVector(up, 0.075),
    };
    out.earL = out.head.clone().addScaledVector(lat, 0.075);
    out.earR = out.head.clone().addScaledVector(lat, -0.075);
    for (const s of ['L', 'R']) {
      out['hip' + s] = J['hip' + s]; out['knee' + s] = J['knee' + s]; out['ankle' + s] = J['ankle' + s];
      out['shoulder' + s] = J['shoulder' + s]; out['elbow' + s] = J['elbow' + s]; out['wrist' + s] = J['wrist' + s]; out['hand' + s] = J['hand' + s];
      const ball = J['ball' + s];
      const fwd = ball.clone().sub(J['ankle' + s]); fwd.y = 0; fwd.normalize();
      out['toe' + s] = ball.clone().addScaledVector(fwd, 0.05);
      out['toe' + s].y = Math.min(out['toe' + s].y, ball.y);
      out['heel' + s] = J['ankle' + s].clone().addScaledVector(fwd, -0.06); out['heel' + s].y -= 0.065;
    }
    return out;
  });
  // floor at y = 0 (2nd percentile of the lowest foot point)
  const lows = frames.map((J) => Math.min(J.heelL.y, J.toeL.y, J.heelR.y, J.toeR.y)).sort((a, b) => a - b);
  const floor = lows[Math.floor(lows.length * 0.02)];
  const o0 = frames[0].pelvis.clone(); o0.y = floor;
  frames.forEach((J) => { for (const k in J) J[k].sub(o0); });

  // trim kicks to the strike: -1.2 s .. +0.9 s around peak foot speed
  let a = 0, b = frames.length - 1;
  if (c.trim === 'kick') {
    let best = 0, at = 0;
    for (let i = 2; i < frames.length - 2; i++) {
      for (const s of ['L', 'R']) {
        const v = frames[i + 1]['toe' + s].distanceTo(frames[i - 1]['toe' + s]) * fps / 2;
        if (v > best) { best = v; at = i; }
      }
    }
    a = Math.max(0, at - Math.round(1.2 * fps)); b = Math.min(frames.length - 1, at + Math.round(0.9 * fps));
  }
  const kept = frames.slice(a, b + 1);
  // mocap is millimetre-accurate: a foot is down when its lowest point is near the floor and not rising/falling fast
  const contact = kept.map(() => ({ L: false, R: false }));
  for (const s2 of ['L', 'R']) {
    const low = kept.map((J) => Math.min(J['heel' + s2].y, J['toe' + s2].y));
    for (let i = 0; i < kept.length; i++) {
      const vy = (low[Math.min(kept.length - 1, i + 1)] - low[Math.max(0, i - 1)]) * fps / 2;
      contact[i][s2] = low[i] < 0.05 && Math.abs(vy) < 0.6;
    }
  }
  let kickSide = null;
  if (c.trim === 'kick') {
    const sp = (s2) => Math.max(...kept.slice(2, -2).map((J, i) => kept[i + 3]['toe' + s2].distanceTo(kept[i + 1]['toe' + s2]) * fps / 2));
    kickSide = sp('L') > sp('R') ? 'L' : 'R';
  }
  const data = {
    id: c.id, name: c.name + (kickSide ? (kickSide === 'L' ? ' (left foot)' : ' (right foot)') : ''), defId: kickSide === 'L' ? 'fb-shot-left' : kickSide === 'R' ? 'fb-shot' : c.defId, source: 'mocap', fps, height: 1.78, kickSide,
    credit: 'CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu), BVH by B. Hahne. Free for research and commercial use.',
    contact: contact.map((x) => (x.L ? 1 : 0) | (x.R ? 2 : 0)),
    frames: kept.map((J) => JOINTS.flatMap((k) => [+J[k].x.toFixed(4), +J[k].y.toFixed(4), +J[k].z.toFixed(4)])),
  };
  fs.writeFileSync(path.join(OUT, c.id + '.json'), JSON.stringify(data));
  const cs = contact.map((x) => (x.L ? 'L' : '.') + (x.R ? 'R' : '.')).join('').replace(/(..)/g, '$1 ');
  console.log(`${c.id}: ${kept.length} frames @${fps} (src ${srcFps} fps), scale ${scale.toFixed(4)}\n   ${cs.slice(0, 180)}`);
}
const index = CLIPS.map(({ id }) => { const d = JSON.parse(fs.readFileSync(path.join(OUT, id + '.json'), 'utf8')); return { id, name: d.name, defId: d.defId }; });
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index));
