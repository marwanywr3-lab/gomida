import * as THREE from 'three';
import { Room } from '../../sim/room.ts';
import { compose, qrot, Rigid, toWorld, v3 } from '../../sim/math.ts';
import { Phys } from '../../sim/physics.ts';
import { makeShared, Shared, Surface, surfaceMaterial, surfaceOf } from './material.ts';

class Batch { pos: number[] = []; nor: number[] = []; col: number[] = []; idx: number[] = [];
  mesh(m: THREE.Material): THREE.Mesh { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3)); g.setAttribute('color', new THREE.Uint8BufferAttribute(this.col, 3, true)); g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1)); g.computeBoundingSphere(); return new THREE.Mesh(g, m); } }

/** The room as drawn: fixed pieces merged by kind of surface, every door and drawer kept separate and moved by its own clip. */
export class WorldView {
  group = new THREE.Group(); shared: Shared; phys: Phys; private movers: { node: number; obj: THREE.Object3D }[] = []; private p = new Map<string, number>(); fans: THREE.Object3D[] = [];
  pendant: THREE.SpotLight; lamps: THREE.PointLight[] = []; draws = 0; moved = true;
  constructor(public room: Room, light: Uint8Array) {
    this.shared = makeShared(light); this.phys = new Phys(room);
    const mats = new Map<string, THREE.MeshStandardMaterial>(), mat = (s: Surface, local: boolean) => { const k = s + local; let m = mats.get(k); if (!m) mats.set(k, (m = surfaceMaterial(s, this.shared, local))); return m; };
    const fixed = new Map<string, Batch>(), moving = new Set<number>(); const mark = (i: number) => { moving.add(i); room.nodes[i].children.forEach(mark); };
    for (const o of room.meta.openable) mark(room.idx(o.node));
    // fixed pieces are split into the room shell and furniture halves so off-screen ones can be skipped
    room.nodes.forEach((n, i) => { if (n.mesh < 0 || moving.has(i)) return; if (/^pc_fan/.test(n.name)) { this.fans.push(this.single(i, n.mesh, mat)); return; }
      const z = room.world[i].p, zone = /^(wall|room_floor|ceil|hall|door_frame|downl)/.test(n.name) ? 'shell' : z.z < -1.1 ? 'desk' : z.x < -0.9 ? 'left' : 'beds'; this.add(fixed, zone, n.mesh, room.world[i]); });
    for (const [k, b] of fixed) { const s = k.split(':')[1] as Surface, m = b.mesh(mat(s, false)); m.receiveShadow = s !== 'glow'; m.castShadow = s !== 'clear' && s !== 'glow' && !k.startsWith('shell'); m.matrixAutoUpdate = false; m.userData.zone = k; this.group.add(m); this.draws++; }
    // moving pieces: one object per node of the file, same names
    const roots = new Set<number>(); for (const i of moving) { const parent = room.nodes[i].parent; if (/_mesh$/.test(room.nodes[i].name) || room.nodes[i].mesh < 0) { if (room.nodes[i].mesh < 0 && !room.nodes[i].extras.marker) roots.add(i); } else if (parent >= 0) roots.add(i); }
    for (const i of roots) {
      const g = new THREE.Group(); g.name = room.nodes[i].name; const parts = new Map<string, Batch>();
      if (room.nodes[i].mesh >= 0) this.add(parts, 'm', room.nodes[i].mesh, { p: v3(), q: { x: 0, y: 0, z: 0, w: 1 } });
      for (const c of room.nodes[i].children) if (/_mesh$/.test(room.nodes[c].name)) this.add(parts, 'm', room.nodes[c].mesh, room.nodes[c].local);
      for (const [k, b] of parts) { const s = k.split(':')[1] as Surface, m = b.mesh(mat(s, true)); m.castShadow = s !== 'clear'; m.receiveShadow = true; g.add(m); this.draws++; }
      this.group.add(g); this.movers.push({ node: i, obj: g });
    }
    this.place();
    const L = room.meta.lights, at = (n: string) => L.find((l) => l.node === n)!; const P = at('light_pendant'), c = new THREE.Color(P.color);
    this.pendant = new THREE.SpotLight(c, P.suggested_intensity_candela * 1.15, P.suggested_distance_m, 1.2, 0.5, 2); this.pendant.position.set(P.position[0], P.position[1], P.position[2]); this.pendant.target.position.set(P.position[0], 0, P.position[2]);
    this.pendant.castShadow = true; this.pendant.shadow.mapSize.set(2048, 2048); this.pendant.shadow.camera.near = 0.12; this.pendant.shadow.camera.far = 3.6; this.pendant.shadow.bias = -0.0012; this.pendant.shadow.normalBias = 0.006; this.pendant.shadow.radius = 3;
    this.group.add(this.pendant, this.pendant.target);
    for (const l of L) if (l !== P) { const q = new THREE.PointLight(new THREE.Color(l.color), l.suggested_intensity_candela * 0.3, Math.min(1.7, l.suggested_distance_m), 2); q.position.set(l.position[0], l.position[1], l.position[2]); this.lamps.push(q); this.group.add(q); }
    const up = new THREE.PointLight(c, 0.7, 1.6, 2); up.position.copy(this.pendant.position).y += 0.05; this.group.add(up); // the pendant's own glow on its shade and the ceiling
  }
  private single(i: number, mesh: number, mat: (s: Surface, l: boolean) => THREE.Material) { const g = new THREE.Group(), parts = new Map<string, Batch>(); this.add(parts, 'f', mesh, { p: v3(), q: { x: 0, y: 0, z: 0, w: 1 } }); for (const [k, b] of parts) { g.add(b.mesh(mat(k.split(':')[1] as Surface, true))); this.draws++; } const w = this.room.world[i]; g.position.set(w.p.x, w.p.y, w.p.z); g.quaternion.set(w.q.x, w.q.y, w.q.z, w.q.w); this.group.add(g); return g; }
  private add(into: Map<string, Batch>, zone: string, mesh: number, at: Rigid) {
    for (const p of this.room.meshes[mesh]) {
      const m = this.room.mats[p.mat], key = zone + ':' + (m.blend ? 'clear' : surfaceOf(m.name)); let b = into.get(key); if (!b) into.set(key, (b = new Batch())); const base = b.pos.length / 3;
      const c = m.color.slice(0, 3).map((x) => Math.round(255 * x));
      for (let k = 0; k < p.pos.length; k += 3) { const q = toWorld(at, v3(p.pos[k], p.pos[k + 1], p.pos[k + 2])), n = qrot(at.q, v3(p.nor[k], p.nor[k + 1], p.nor[k + 2])); b.pos.push(q.x, q.y, q.z); b.nor.push(n.x, n.y, n.z); b.col.push(c[0], c[1], c[2]); }
      for (let k = 0; k < p.idx.length; k++) b.idx.push(p.idx[k] + base);
    }
  }
  private place() { for (const m of this.movers) { const w = this.room.world[m.node]; m.obj.position.set(w.p.x, w.p.y, w.p.z); m.obj.quaternion.set(w.q.x, w.q.y, w.q.z, w.q.w); } }
  /** scrub each clip to the door's progress */
  setDoors(d: { id: string; p: number }[]) {
    let any = false; for (const o of d) if (this.p.get(o.id) !== o.p) { this.p.set(o.id, o.p); this.room.pose(this.room.meta.openable.find((x) => x.node === o.id)!.clip, o.p); this.phys.applyPose(o.id); any = true; }
    if (any) { this.place(); this.phys.sync(); this.moved = true; }
  }
}
export { compose };
