// Rigged human body (CC0 Blender Studio base mesh, rigged by tools/export_body.py) driven by the 3D joints.
// Torso, neck and head are solved with full orientation; limbs are aimed with minimal twist from their parent.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

const REST_H = 1.69; // mesh standing height (m)

let modelPromise = null;
export function loadAthlete() {
  if (!modelPromise) {
    modelPromise = new GLTFLoader().loadAsync((import.meta.env?.BASE_URL ?? '/') + 'models/athlete.glb').then((gltf) => gltf.scene);
  }
  return modelPromise;
}

const Y = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
function basis(primary, lateral) {
  const y = primary.clone().normalize();
  const x = lateral.clone().addScaledVector(y, -lateral.dot(y)).normalize();
  const z = x.clone().cross(y).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

/** A few dozen points spread over the bottom of both feet, as vertex numbers. */
function solePoints(mesh) {
  const pos = mesh.geometry.attributes.position, cells = new Map();
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > 0.06) continue;
    const cell = `${Math.round(pos.getX(i) / 0.03)},${Math.round(pos.getZ(i) / 0.03)}`;
    if (!cells.has(cell) || pos.getY(i) < pos.getY(cells.get(cell))) cells.set(cell, i);
  }
  return [...cells.values()];
}

const FULL = ['hips', 'spine', 'chest', 'neck', 'head'];

export class SkinnedFigure {
  constructor(scene, template, { ghost = false, tint = '#b69cff' } = {}) {
    this.root = cloneSkinned(template);
    this.mesh = this.root.getObjectByProperty('type', 'SkinnedMesh');
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = !ghost;
    this.mesh.receiveShadow = !ghost;
    if (ghost) {
      this.mesh.material = new THREE.MeshPhysicalMaterial({ color: tint, roughness: 0.35, transparent: true, opacity: 0.32, depthWrite: false, emissive: tint, emissiveIntensity: 0.25 });
    } else {
      this.mesh.material = new THREE.MeshStandardMaterial({ color: '#d5dbe3', roughness: 0.62 });
    }
    this.ghost = ghost;
    scene.add(this.root);
    const B = {};
    this.mesh.skeleton.bones.forEach((b) => { B[b.name.replace(/[^A-Za-z]/g, '').toLowerCase()] = b; });
    this.B = B;
    // rest data (model space; the armature root has no rotation)
    this.root.updateMatrixWorld(true);
    this.rest = {};
    for (const [k, b] of Object.entries(B)) {
      this.rest[k] = { q: b.quaternion.clone(), wq: b.getWorldQuaternion(new THREE.Quaternion()), head: b.getWorldPosition(new THREE.Vector3()) };
    }
    const R = (k) => this.rest[k].head;
    const hipLat0 = R('thighl').clone().sub(R('thighr'));
    const shLat0 = R('upperl').clone().sub(R('upperr'));
    this.restBasis = {
      hips: basis(R('spine').clone().sub(R('hips')), hipLat0),
      spine: basis(R('chest').clone().sub(R('spine')), hipLat0.clone().lerp(shLat0, 0.5)),
      chest: basis(R('neck').clone().sub(R('chest')), shLat0),
      neck: basis(R('head').clone().sub(R('neck')), shLat0),
      head: basis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0)),
    };
    this.hipMid0 = R('thighl').clone().add(R('thighr')).multiplyScalar(0.5);
    this.order = [];
    const walk = (b) => { this.order.push(b); b.children.forEach((c) => c.isBone && walk(c)); };
    walk(B.hips);
    this.wq = new Map();
    this.soles = solePoints(this.mesh);
  }

  setVisible(v) { this.root.visible = v; }

  /** Pose from world-space joints J for an athlete of height H. */
  pose(J, H) {
    const s = H / REST_H;
    this.root.scale.setScalar(s);
    this.root.position.set(0, 0, 0);
    this.root.updateMatrixWorld(true);
    const m = (k) => J[k].clone().multiplyScalar(1 / s);
    const pelvis = m('pelvis'), spineJ = m('spine'), neck = m('neck'), head = m('head');
    const hipLat = m('hipL').sub(m('hipR'));
    const shLat = m('shoulderL').sub(m('shoulderR'));
    const earLat = J.earL && J.earR ? m('earL').sub(m('earR')) : shLat.clone();
    const target = {
      hips: basis(spineJ.clone().sub(pelvis), hipLat),
      spine: basis(neck.clone().sub(pelvis), hipLat.clone().normalize().lerp(shLat.clone().normalize(), 0.5)),
      chest: basis(neck.clone().sub(spineJ), shLat),
      neck: basis(head.clone().sub(neck), shLat),
      head: basis(head.clone().sub(neck).normalize().lerp(Y, 0.3), earLat),
    };
    const aim = {};
    for (const sd of ['L', 'R']) {
      const l = sd.toLowerCase();
      aim['thigh' + l] = m('knee' + sd).sub(m('hip' + sd));
      aim['shin' + l] = m('ankle' + sd).sub(m('knee' + sd));
      aim['foot' + l] = m('toe' + sd).sub(m('ankle' + sd)).lerp(m('toe' + sd).sub(m('heel' + sd)), 0.5);
      aim['toe' + l] = m('toe' + sd).sub(m('heel' + sd));
      aim['clav' + l] = m('shoulder' + sd).sub(neck);
      aim['upper' + l] = m('elbow' + sd).sub(m('shoulder' + sd));
      aim['fore' + l] = m('wrist' + sd).sub(m('elbow' + sd));
      aim['hand' + l] = J['hand' + sd] ? m('hand' + sd).sub(m('wrist' + sd)) : m('wrist' + sd).sub(m('elbow' + sd));
    }
    this.wq.clear();
    const keyOf = (b) => b.name.replace(/[^A-Za-z]/g, '').toLowerCase();
    for (const b of this.order) {
      const k = keyOf(b);
      const r = this.rest[k];
      const pq = b.parent && b.parent.isBone ? this.wq.get(b.parent) : new THREE.Quaternion();
      let wq;
      if (FULL.includes(k)) {
        const delta = target[k].clone().multiply(this.restBasis[k].clone().invert());
        wq = delta.multiply(r.wq);
        b.quaternion.copy(pq.clone().invert().multiply(wq));
      } else if (aim[k]) {
        const v0 = _a.set(0, 1, 0).applyQuaternion(r.q);                     // rest direction, parent space
        const v1 = _b.copy(aim[k]).normalize().applyQuaternion(pq.clone().invert());
        if (aim[k].lengthSq() < 1e-10) { b.quaternion.copy(r.q); }
        else b.quaternion.copy(new THREE.Quaternion().setFromUnitVectors(v0.normalize(), v1).multiply(r.q));
        wq = pq.clone().multiply(b.quaternion);
      } else {
        b.quaternion.copy(r.q);
        wq = pq.clone().multiply(b.quaternion);
      }
      this.wq.set(b, wq);
      if (k === 'hips') {
        const delta = target.hips.clone().multiply(this.restBasis.hips.clone().invert());
        const off = r.head.clone().sub(this.hipMid0).applyQuaternion(delta);
        const p = pelvis.clone().add(off);
        b.position.copy(b.parent ? b.parent.worldToLocal(p.clone().multiplyScalar(s)) : p);
      }
    }
    this.standOn(Math.min(J.heelL.y, J.toeL.y, J.heelR.y, J.toeR.y));
  }

  /** The drawn legs aren't exactly as long as the athlete's: move the body so its lowest sole is at the tracked height. */
  standOn(y) {
    this.root.updateMatrixWorld(true);
    let low = Infinity;
    for (const i of this.soles) {
      _a.fromBufferAttribute(this.mesh.geometry.attributes.position, i);
      this.mesh.applyBoneTransform(i, _a);
      low = Math.min(low, this.mesh.localToWorld(_a).y);
    }
    if (Number.isFinite(low)) this.root.position.y += y - low;
  }
}
