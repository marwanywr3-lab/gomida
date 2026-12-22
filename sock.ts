/** The players: lost socks that came alive. Built from code, one draw per limb, animated by hand-written poses. */
import * as THREE from 'three';
import type { PlayerState } from '../../sim/types.ts';
import { surfaceMaterial, Shared } from './material.ts';

export const SOCK_COLORS: { base: string; band: string; name: { ar: string; en: string } }[] = [
  { base: '#4fcabd', band: '#f6e7c8', name: { ar: 'نعناع', en: 'Minty' } }, { base: '#f4694b', band: '#ffd98a', name: { ar: 'شطّة', en: 'Chili' } }, { base: '#f7bd42', band: '#6b3f8f', name: { ar: 'كركم', en: 'Saffron' } },
  { base: '#8f83ec', band: '#b9f0d2', name: { ar: 'توتي', en: 'Berry' } }, { base: '#f59bbd', band: '#fff3e0', name: { ar: 'وردي', en: 'Rosy' } }, { base: '#6296e6', band: '#ffcf5e', name: { ar: 'جينز', en: 'Denim' } },
];
const tint = (g: THREE.BufferGeometry, f: (x: number, y: number, z: number) => THREE.Color) => { const p = g.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { const k = f(p.getX(i), p.getY(i), p.getZ(i)); c[i * 3] = k.r; c[i * 3 + 1] = k.g; c[i * 3 + 2] = k.b; } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.deleteAttribute('uv'); return g; };
const merge = (gs: THREE.BufferGeometry[]) => { const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = []; for (const g of gs) { const b = pos.length / 3; pos.push(...(g.attributes.position.array as Float32Array)); nor.push(...(g.attributes.normal.array as Float32Array)); col.push(...(g.attributes.color.array as Float32Array)); const ix = g.index ? [...(g.index.array as Uint16Array)] : Array.from({ length: g.attributes.position.count }, (_, i) => i); idx.push(...ix.map((i) => i + b)); } const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); o.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); o.setIndex(idx); return o; };
const at = (g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, s: [number, number, number] = [1, 1, 1]) => g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(...s)));

export class Sock {
  root = new THREE.Group(); tilt = new THREE.Group(); body: THREE.Mesh; cuff: THREE.Mesh; toe: THREE.Mesh; face = new THREE.Group(); lids: THREE.Mesh[] = []; arms: THREE.Group[] = []; legs: THREE.Group[] = []; lamp: THREE.Mesh | null = null; head = new THREE.Object3D(); stars = new THREE.Group();
  private t = Math.random() * 9; private sm = { h: 1, lean: 0, prone: 0, climb: 0, hide: 0, flat: 1 }; private phase = 0; private shadow: THREE.Mesh; yaw = 0; private mats: THREE.Material[] = [];
  constructor(sh: Shared, color: number, seeker: boolean, private blobK = 0.11) {
    const C = SOCK_COLORS[color % SOCK_COLORS.length], base = new THREE.Color(C.base), band = new THREE.Color(C.band), dark = base.clone().multiplyScalar(0.55), white = new THREE.Color('#fbf6ea'), ink = new THREE.Color('#1c2233'), m = surfaceMaterial('knit', sh, true, 0.05); this.mats.push(m);
    const M = (g: THREE.BufferGeometry) => { const x = new THREE.Mesh(g, m); x.castShadow = true; x.receiveShadow = true; return x; };
    // body: a stuffed sock tube, wider at the bottom, with bands knitted round it
    const prof = [[0, 0], [0.026, 0.001], [0.04, 0.012], [0.045, 0.034], [0.043, 0.07], [0.0385, 0.105], [0.037, 0.135], [0.038, 0.158]].map(([x, y]) => new THREE.Vector2(x, y));
    const bg = new THREE.LatheGeometry(new THREE.SplineCurve(prof).getPoints(26), 26);
    this.body = M(tint(bg, (_x, y) => (y > 0.052 && y < 0.066) || (y > 0.074 && y < 0.082) ? band : y < 0.012 ? dark : base)); this.body.position.y = 0.036;
    // folded cuff on top like a beanie
    const cg = merge([tint(at(new THREE.TorusGeometry(0.0375, 0.0105, 10, 28), 0, 0.004, 0, Math.PI / 2, 0, 0, [1, 1, 1.5]), (x, _y, z) => (Math.floor(((Math.atan2(z, x) + Math.PI) / (Math.PI * 2)) * 22) % 2 ? band : band.clone().multiplyScalar(0.82))), tint(at(new THREE.SphereGeometry(0.0365, 22, 10, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0.008, 0, 0, 0, 0, [1, 0.55, 1]), () => base), tint(at(new THREE.SphereGeometry(0.0085, 10, 8), 0, 0.034, 0), () => band)]);
    this.cuff = M(cg); this.cuff.position.y = 0.196;
    // the toe of the sock curls out behind as a tail
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -0.006, 0.03), new THREE.Vector3(0, 0.008, 0.052), new THREE.Vector3(0, 0.03, 0.056)]);
    this.toe = M(merge([tint(new THREE.TubeGeometry(curve, 14, 0.0155, 10), (_x, y, z) => (z > 0.044 || y > 0.012 ? band : base)), tint(at(new THREE.SphereGeometry(0.0165, 12, 10), 0, 0.031, 0.056), () => band)])); this.toe.position.set(0, 0.052, 0.034);
    // two buttons that do not match, and a stitched smile
    const btn = (r: number, c: THREE.Color, x: number) => { const g = [tint(at(new THREE.CylinderGeometry(r, r, 0.005, 20), x, 0, 0, Math.PI / 2), () => c), tint(at(new THREE.TorusGeometry(r * 0.86, 0.0016, 6, 20), x, 0, -0.003), () => c.clone().multiplyScalar(0.7))]; for (const [a, b] of [[-1, -1], [1, 1], [-1, 1], [1, -1]]) g.push(tint(at(new THREE.SphereGeometry(r * 0.17, 6, 5), x + a * r * 0.27, b * r * 0.27, -0.0032), () => ink)); return g; };
    const face = M(merge([...btn(0.0125, white, -0.0165), ...btn(0.0105, band.clone().lerp(white, 0.35), 0.0165), tint(at(new THREE.TorusGeometry(0.009, 0.0014, 6, 14, Math.PI), 0, -0.019, 0.0005, 0, 0, Math.PI), () => ink), ...[-0.02, 0.02].map((x) => tint(at(new THREE.SphereGeometry(0.0055, 8, 6), x * 1.25, -0.017, 0.004, 0, 0, 0, [1, 0.6, 0.4]), () => new THREE.Color('#ff8f80')))])); face.castShadow = false; this.face.add(face); this.face.position.set(0, 0.165, -0.0385); this.face.rotation.x = 0.06;
    for (const [x, r] of [[-0.0165, 0.0132], [0.0165, 0.0112]]) { const l = M(tint(at(new THREE.SphereGeometry(r, 12, 8), 0, 0, 0, 0, 0, 0, [1, 1, 0.45]), () => base)); l.position.set(x, 0, -0.001); l.scale.y = 0.01; l.visible = false; l.castShadow = false; this.lids.push(l); this.face.add(l); }
    const armG = merge([tint(at(new THREE.CapsuleGeometry(0.0082, 0.034, 4, 10), 0, -0.02, 0), () => base), tint(at(new THREE.TorusGeometry(0.0088, 0.0028, 6, 12), 0, -0.036, 0, Math.PI / 2), () => band), tint(at(new THREE.SphereGeometry(0.0125, 12, 10), 0, -0.048, 0, 0, 0, 0, [1, 1.1, 0.85]), () => band), tint(at(new THREE.SphereGeometry(0.0055, 8, 6), 0, -0.043, -0.011), () => band)]);
    const legG = merge([tint(at(new THREE.CapsuleGeometry(0.0095, 0.024, 4, 10), 0, -0.016, 0), () => dark), tint(at(new THREE.SphereGeometry(0.0155, 12, 8), 0, -0.036, -0.006, 0, 0, 0, [0.95, 0.62, 1.4]), () => band)]);
    for (const s of [-1, 1]) { const a = new THREE.Group(); a.add(M(armG)); a.position.set(s * 0.043, 0.135, 0); this.arms.push(a); const l = new THREE.Group(); l.add(M(legG)); l.position.set(s * 0.019, 0.045, 0); this.legs.push(l); this.tilt.add(a, l); }
    if (seeker) { // seekers wear a head-torch on an elastic band
      const s2 = M(merge([tint(at(new THREE.TorusGeometry(0.0395, 0.0035, 6, 28), 0, 0, 0, Math.PI / 2), () => ink), tint(at(new THREE.CylinderGeometry(0.0095, 0.012, 0.013, 14), 0, 0.001, -0.045, Math.PI / 2), () => new THREE.Color('#c9ced8'))])); s2.position.y = 0.187; this.tilt.add(s2);
      this.lamp = new THREE.Mesh(new THREE.CircleGeometry(0.0082, 16), new THREE.MeshBasicMaterial({ color: '#6b6550' })); this.lamp.position.set(0, 0.188, -0.0525); this.lamp.rotation.y = Math.PI; this.tilt.add(this.lamp);
    }
    this.head.position.set(0, 0.19, -0.05); this.tilt.add(this.body, this.cuff, this.toe, this.face, this.head); this.root.add(this.tilt);
    for (let i = 0; i < 3; i++) { const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.009), new THREE.MeshBasicMaterial({ color: '#ffd45e' })); s.position.set(Math.cos(i * 2.09) * 0.05, 0.24, Math.sin(i * 2.09) * 0.05); this.stars.add(s); } this.stars.visible = false; this.root.add(this.stars);
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(0.055, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.28, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })); this.shadow.position.y = 0.003; this.root.add(this.shadow);
  }
  set blob(v: boolean) { this.shadow.visible = v; }
  dispose() { this.root.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); }); this.mats.forEach((m) => m.dispose()); }

  /** pose from the state the server sent; nothing here affects play */
  update(p: PlayerState, pos: THREE.Vector3, dt: number) {
    this.t += dt; const k = 1 - Math.exp(-dt * 14), S = this.sm, t = this.t; this.root.position.copy(pos);
    const hid = p.mode === 'hidden', climb = p.mode === 'climb' || (p.mode === 'tween' && (p.tween?.kind === 'hang' || p.tween?.kind === 'mantle')), prone = p.posture === 2 && !climb, crouch = p.posture === 1 && !climb;
    const go = (key: keyof typeof S, v: number) => { S[key] += (v - S[key]) * k; }; go('h', climb ? 0.86 : crouch ? 0.6 : 1); go('prone', prone ? 1 : 0); go('climb', climb ? 1 : 0); go('hide', hid ? 1 : 0); go('flat', prone ? 0.74 : 1);
    const mv = Math.min(1, p.speed / 0.5), run = Math.max(0, Math.min(1, (p.speed - 0.6) / 0.35)); go('lean', p.mode === 'air' ? -0.1 : 0.1 * mv + 0.22 * run); this.phase += p.speed * dt * (prone ? 26 : climb ? 24 : 30 - run * 8);
    let d = p.face - this.yaw; d = ((d + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; this.yaw += d * (1 - Math.exp(-dt * 16)); this.root.rotation.y = this.yaw;
    const s = Math.sin(this.phase), c = Math.cos(this.phase), breathe = Math.sin(t * (hid ? 1.6 : 2.4)) * 0.012, bob = Math.abs(c) * 0.006 * mv * (1 - S.prone), P = S.prone, caught = p.mode === 'caught';
    // lying down = the whole body tips forward onto its front, centred over its feet, squeezed to fit low drawers
    this.tilt.rotation.x = -P * 1.5 - S.lean * (1 - P) + (caught ? 0.12 : 0); this.tilt.rotation.z = (1 - P) * s * 0.05 * mv + P * s * 0.05; this.tilt.position.set(0, P * 0.032 + bob, P * 0.115); this.tilt.scale.set(1 + (1 - S.h) * 0.16, (S.h + breathe) * (1 - 0.06 * P), P > 0.02 ? S.flat : 1 + (1 - S.h) * 0.12);
    this.cuff.rotation.z = s * 0.06 * mv; this.toe.rotation.y = Math.sin(t * 3 + this.phase) * (0.12 + 0.35 * mv); this.toe.rotation.x = P * 0.5;
    const reach = p.handT < 0.35 || p.searching ? Math.sin(Math.min(1, p.searching ? 0.5 + 0.5 * Math.sin(t * 16) * 0.4 : p.handT / 0.35) * Math.PI) : 0, grab = p.catchT < 0.4 ? Math.sin((p.catchT / 0.4) * Math.PI) : 0, air = p.mode === 'air' ? 1 : 0;
    this.arms.forEach((a, i) => { const q = i ? 1 : -1; let x = q * s * (0.5 + 0.7 * run) * mv, z = q * (0.22 + 0.25 * run); if (air) { x = -1.1; z = q * 1.1; } x = x * (1 - P) + P * (-2.8 + q * s * 0.5); x = x * (1 - S.climb) + S.climb * (-2.75 + q * s * 0.55); z *= 1 - S.climb * 0.6; if (reach) x = -1.5 * reach + x * (1 - reach); if (grab) { x = -1.55 * grab + x * (1 - grab); z = q * 0.05; } if (hid && !P) { x = -1.0; z = -q * 0.35; } if (caught) { x = -2.9; z = q * 0.5; } a.rotation.set(-x, 0, z); });
    this.legs.forEach((l, i) => { const q = i ? -1 : 1; let x = q * s * (0.65 + 0.45 * run) * mv; if (air) x = q * 0.5; x = x * (1 - S.climb) + S.climb * (-0.5 + q * s * 0.55); if (hid && !P) x = -0.9; l.rotation.x = -x; l.position.y = 0.045 + (S.climb ? S.climb * Math.max(0, q * s) * 0.018 : 0); });
    const bl = (t * 0.31) % 1 > 0.965 || caught ? 1 : 0; for (const l of this.lids) { l.visible = bl > 0; l.scale.y = bl; }
    this.stars.visible = caught; this.stars.rotation.y = t * 2.4; (this.shadow.material as THREE.MeshBasicMaterial).opacity = p.mode === 'ground' ? this.blobK : 0; if (this.lamp) (this.lamp.material as THREE.MeshBasicMaterial).color.set(p.tools.flash?.active ? '#fff6d8' : '#6b6550');
  }
}
