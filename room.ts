/**
 * Reads hide_and_seek_room.glb + .json without any renderer, so the server can load the same room.
 * Nothing about the furniture is hard-coded here: names, sizes, colliders and motions come from the files.
 */
import { V3, Q4, Rigid, Box, Q0, arr, compose, v3, qnorm, toWorld } from './math.ts';

export interface OpenableMeta {
  node: string; parent: string | null; box_min: number[]; box_max: number[]; motion: 'slide' | 'rotate'; axis: number[];
  open_value: number; closed_position: number[]; clip: string; collider: 'trimesh' | 'box' | 'none'; interactive: boolean;
}
export interface PropMeta { node: string; parent: string | null; box_min: number[]; box_max: number[]; collider: 'trimesh' | 'box' | 'none'; triangles: number }
export interface HideMeta {
  node: string; position: number[]; clear_size: number[]; size_class: string; open_first: string[]; how: string; yaw?: number; moves_with?: string;
}
export interface SpawnMeta { node: string; position: number[]; yaw: number }
export interface LightMeta { node: string; position: number[]; color: string; suggested_intensity_candela: number; suggested_distance_m: number }
export interface RoomJson {
  openable: OpenableMeta[]; followers: OpenableMeta[]; hiding_places: HideMeta[]; spawn_points: SpawnMeta[]; lights: LightMeta[];
  fixed_and_props: PropMeta[]; room_inner_size: { x: number; y: number; z: number };
}
export interface MeshData { pos: Float32Array; idx: Uint32Array }
export interface Prim { pos: Float32Array; nor: Float32Array; idx: Uint16Array | Uint32Array; mat: number }
export interface Mat { name: string; color: number[]; metal: number; rough: number; emissive: number[] | null; blend: boolean }
interface Node { name: string; parent: number; children: number[]; local: Rigid; mesh: number; extras: Record<string, unknown> }
interface Channel { node: number; path: 'rotation' | 'translation'; t: Float32Array; v: Float32Array }
export interface Clip { name: string; duration: number; ch: Channel[] }

export class Room {
  nodes: Node[] = [];
  byName = new Map<string, number>();
  clips = new Map<string, Clip>();
  meshes: Prim[][] = []; mats: Mat[] = [];
  world: Rigid[] = [];

  constructor(glb: ArrayBuffer, public meta: RoomJson) {
    const dv = new DataView(glb);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB file');
    const jl = dv.getUint32(12, true);
    const g = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jl)));
    const bin = 20 + jl + 8;
    const acc = (i: number): Float32Array | Uint16Array | Uint32Array => {
      const a = g.accessors[i], bv = g.bufferViews[a.bufferView];
      const n = a.count * ({ SCALAR: 1, VEC3: 3, VEC4: 4 } as Record<string, number>)[a.type];
      const o = bin + (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
      const C = a.componentType === 5126 ? Float32Array : a.componentType === 5125 ? Uint32Array : Uint16Array;
      return new C(glb.slice(o, o + n * C.BYTES_PER_ELEMENT));
    };
    for (const n of g.nodes) {
      this.nodes.push({
        name: n.name, parent: -1, children: n.children ?? [], mesh: n.mesh ?? -1, extras: n.extras ?? {},
        local: { p: n.translation ? arr(n.translation) : v3(), q: n.rotation ? qnorm({ x: n.rotation[0], y: n.rotation[1], z: n.rotation[2], w: n.rotation[3] }) : Q0 },
      });
      this.byName.set(n.name, this.nodes.length - 1);
    }
    this.nodes.forEach((n, i) => n.children.forEach((c) => { this.nodes[c].parent = i; }));
    for (const m of g.meshes) this.meshes.push(m.primitives.map((p: { attributes: { POSITION: number; NORMAL: number }; indices: number; material: number }) => ({ pos: acc(p.attributes.POSITION), nor: acc(p.attributes.NORMAL), idx: acc(p.indices), mat: p.material })));
    for (const m of g.materials) this.mats.push({ name: m.name, color: m.pbrMetallicRoughness.baseColorFactor, metal: m.pbrMetallicRoughness.metallicFactor ?? 0, rough: m.pbrMetallicRoughness.roughnessFactor ?? 1, emissive: m.emissiveFactor ?? null, blend: m.alphaMode === 'BLEND' });
    for (const a of g.animations) {
      const ch: Channel[] = a.channels.map((c: { sampler: number; target: { node: number; path: 'rotation' | 'translation' } }) => ({
        node: c.target.node, path: c.target.path, t: acc(a.samplers[c.sampler].input), v: acc(a.samplers[c.sampler].output),
      }));
      this.clips.set(a.name, { name: a.name, duration: Math.max(...ch.map((c) => c.t[c.t.length - 1])), ch });
    }
    this.nodes.forEach((_, i) => { this.world[i] = this.computeWorld(i); });
  }

  computeWorld(i: number): Rigid {
    const n = this.nodes[i];
    return n.parent < 0 ? n.local : compose(this.computeWorld(n.parent), n.local);
  }
  idx(name: string): number { const i = this.byName.get(name); if (i === undefined) throw new Error('missing node ' + name); return i; }

  /** Triangles of a node, either in its own mesh frame or baked into `frame`. */
  meshOf(i: number, frame: Rigid | null): MeshData | null {
    const m = this.nodes[i].mesh; if (m < 0) return null;
    let nv = 0, ni = 0;
    for (const p of this.meshes[m]) { nv += p.pos.length; ni += p.idx.length; }
    const pos = new Float32Array(nv), idx = new Uint32Array(ni);
    let vo = 0, io = 0;
    for (const p of this.meshes[m]) {
      for (let k = 0; k < p.pos.length; k += 3) {
        const w = frame ? toWorld(frame, v3(p.pos[k], p.pos[k + 1], p.pos[k + 2])) : v3(p.pos[k], p.pos[k + 1], p.pos[k + 2]);
        pos[vo + k] = w.x; pos[vo + k + 1] = w.y; pos[vo + k + 2] = w.z;
      }
      for (let k = 0; k < p.idx.length; k++) idx[io + k] = p.idx[k] + vo / 3;
      vo += p.pos.length; io += p.idx.length;
    }
    return { pos, idx };
  }

  /** Pose the nodes of a clip at progress 0..1 (the clip itself is the source of truth) and refresh world matrices. */
  pose(clip: string, progress: number): void {
    const c = this.clips.get(clip)!; const t = progress * c.duration;
    for (const ch of c.ch) {
      let k = 0; while (k < ch.t.length - 2 && ch.t[k + 1] < t) k++;
      const u = Math.min(1, Math.max(0, (t - ch.t[k]) / (ch.t[k + 1] - ch.t[k]))), n = ch.path === 'rotation' ? 4 : 3;
      const f = (j: number) => ch.v[k * n + j] * (1 - u) + ch.v[(k + 1) * n + j] * u;
      const L = this.nodes[ch.node].local;
      this.nodes[ch.node].local = n === 4 ? { p: L.p, q: qnorm({ x: f(0), y: f(1), z: f(2), w: f(3) } as Q4) } : { p: v3(f(0), f(1), f(2)), q: L.q };
    }
    const upd = (i: number) => { const n = this.nodes[i]; this.world[i] = n.parent < 0 ? n.local : compose(this.world[n.parent], n.local); n.children.forEach(upd); };
    c.ch.forEach((ch, i) => { if (i === 0) upd(ch.node); });
  }
}
export const meshBox = (m: MeshData): Box => {
  const b: Box = { min: v3(1e9, 1e9, 1e9), max: v3(-1e9, -1e9, -1e9) };
  for (let i = 0; i < m.pos.length; i += 3) {
    b.min.x = Math.min(b.min.x, m.pos[i]); b.max.x = Math.max(b.max.x, m.pos[i]);
    b.min.y = Math.min(b.min.y, m.pos[i + 1]); b.max.y = Math.max(b.max.y, m.pos[i + 1]);
    b.min.z = Math.min(b.min.z, m.pos[i + 2]); b.max.z = Math.max(b.max.z, m.pos[i + 2]);
  }
  return b;
};
export const boxOf = (o: { box_min: number[]; box_max: number[] }): Box => ({ min: arr(o.box_min), max: arr(o.box_max) });
export type { V3 };
