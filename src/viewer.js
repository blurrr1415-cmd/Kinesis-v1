// The 3D view: a floor, the athlete, and an optional see-through second athlete to compare with.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { BONES } from './body.js';
import { frameAxes } from './analysis.js';
import { loadAthlete, SkinnedFigure } from './body3d.js';

export const SIDE_COLOUR = { L: '#f0a63c', R: '#58b4e6', mid: '#dfe5ec' };
const GHOST = '#a897e8';
const UP = new THREE.Vector3(0, 1, 0);
const sideOf = (a, b) => { const s = b.slice(-1); return (s === 'L' || s === 'R') && a !== 'neck' ? s : 'mid'; };

/** Joints and bones, coloured by side: left amber, right blue. */
class Skeleton {
  constructor(scene, ghost) {
    this.group = new THREE.Group();
    scene.add(this.group);
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 12), ball = new THREE.SphereGeometry(1, 18, 12);
    const mat = {};
    for (const s of ['L', 'R', 'mid']) mat[s] = new THREE.MeshStandardMaterial({ color: ghost ? GHOST : SIDE_COLOUR[s], roughness: 0.5, transparent: ghost, opacity: ghost ? 0.55 : 1 });
    const mesh = (geo, m) => { const o = new THREE.Mesh(geo, m); o.castShadow = !ghost; this.group.add(o); return o; };
    this.bones = BONES.map(([a, b]) => ({ a, b, m: mesh(cyl, mat[sideOf(a, b)]) }));
    this.joints = [...new Set(BONES.flat())].filter((n) => n !== 'head').map((n) => ({ n, m: mesh(ball, mat[sideOf('', n)]) }));
    this.head = mesh(ball, mat.mid);
  }
  pose(J, H) {
    const s = H / 1.78;
    for (const { a, b, m } of this.bones) {
      const d = J[b].clone().sub(J[a]), len = d.length();
      m.position.copy(J[a]).addScaledVector(d, 0.5);
      if (len > 1e-6) m.quaternion.setFromUnitVectors(UP, d.normalize());
      m.scale.set(0.013 * s, Math.max(len, 1e-4), 0.013 * s);
    }
    for (const { n, m } of this.joints) { m.position.copy(J[n]); m.scale.setScalar((/toe|heel/.test(n) ? 0.016 : 0.026) * s); }
    this.head.position.copy(J.head);
    this.head.scale.set(0.053 * H, 0.062 * H, 0.059 * H);
  }
  set visible(v) { this.group.visible = v; }
}

export class Viewer {
  constructor(el) {
    this.el = el;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.appendChild(this.renderer.domElement);

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color('#1a1e24');
    scene.fog = new THREE.Fog('#1a1e24', 9, 24);
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.05, 80);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.12, maxPolarAngle: Math.PI * 0.495, minDistance: 1.2, maxDistance: 14 });
    this.controls.target.set(0, 0.9, 0);

    scene.add(new THREE.HemisphereLight('#e4edf8', '#2a2620', 1.1));
    this.sun = new THREE.DirectionalLight('#ffffff', 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    Object.assign(this.sun.shadow.camera, { left: -2.5, right: 2.5, top: 2.5, bottom: -2.5 });
    this.sun.shadow.bias = -0.0005;
    scene.add(this.sun, this.sun.target);
    const fill = new THREE.DirectionalLight('#dfe9f5', 1.1); // travels with the camera, so no side is ever in the dark
    this.camera.add(fill);
    scene.add(this.camera);

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: '#232830', roughness: 1 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    const grid = new THREE.GridHelper(80, 80, '#3a424d', '#303741');
    grid.position.y = 0.002;
    scene.add(floor, grid);

    this.look = 'body';
    this.skel = { A: new Skeleton(scene, false), B: new Skeleton(scene, true) };
    this.skel.B.visible = false;
    this.body = { A: null, B: null };
    this.last = { A: null, B: null };
    this.ready = loadAthlete().then((tpl) => {
      this.body.A = new SkinnedFigure(scene, tpl);
      this.body.B = new SkinnedFigure(scene, tpl, { ghost: true, tint: GHOST });
      this.refresh();
    }).catch((e) => console.warn('3D body not available, showing the skeleton instead:', e));

    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    const loop = () => { this.controls.update(); this.renderer.render(scene, this.camera); this._raf = requestAnimationFrame(loop); };
    loop();
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Show athlete 'A' (solid) or 'B' (see-through) in pose J, or hide it with J = null. */
  show(which, J, H) {
    this.last[which] = J && { J, H };
    const body = this.body[which], asBody = this.look === 'body' && body;
    this.skel[which].visible = !!J && !asBody;
    body?.setVisible(!!J && !!asBody);
    if (!J) return;
    if (asBody) body.pose(J, H); else this.skel[which].pose(J, H);
    if (which === 'A') this.follow(J);
  }
  refresh() { for (const w of ['A', 'B']) this.show(w, this.last[w]?.J || null, this.last[w]?.H); }
  setLook(look) { this.look = look; this.refresh(); }

  /** Keep the camera with the athlete as they move. */
  follow(J) {
    const d = new THREE.Vector3(J.pelvis.x - this.controls.target.x, 0, J.pelvis.z - this.controls.target.z);
    this.controls.target.add(d);
    this.camera.position.add(d);
    this.sun.position.set(J.pelvis.x + 2, 6, J.pelvis.z + 3);
    this.sun.target.position.set(J.pelvis.x, 0, J.pelvis.z);
  }

  /** Point the camera at the athlete from the front, their right side, or an angle. */
  view(name, J) {
    const A = frameAxes(J);
    const right = A.latH.clone().negate();
    const dir = { front: A.fwdH, side: right, angle: A.fwdH.clone().add(right).normalize() }[name];
    const dist = 4.3 * Math.max(1, 0.8 / this.camera.aspect);
    this.controls.target.set(J.pelvis.x, 0.9, J.pelvis.z);
    this.camera.position.copy(this.controls.target).addScaledVector(dir, dist);
    this.camera.position.y = 1.35;
  }
}
