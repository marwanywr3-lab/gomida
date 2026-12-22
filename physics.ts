import RAPIER from '@dimforge/rapier3d-compat';
import { Room, meshBox } from './room.ts';
import { V3, Rigid, Box, Q0, add, compose, mad, mul, toLocal, toWorld, v3, dot, len, boxClosest, dist } from './math.ts';
import { BODY, MOVE } from './config.ts';

const STATIC = 1, MOVING = 2, SIGHT = 4;
const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;
const Q_SOLID = groups(0xffff, STATIC | MOVING);
const Q_STATIC = groups(0xffff, STATIC);
const Q_SIGHT = groups(0xffff, STATIC | MOVING | SIGHT);

export interface ColInfo { node: string; openable: string | null; climb: boolean }
export interface Hit { d: number; n: V3; info: ColInfo; col: RAPIER.Collider }
export type Posture = 0 | 1 | 2;
/** Room shell is too smooth to climb; everything else (furniture, handles, cloth) can be climbed. */
const SMOOTH = /^(wall_|room_floor|ceiling|hall_floor|hall_ceiling|door_|ac_panel|air_cond|barrier)/;

interface Mover { node: number; col: RAPIER.Collider; offset: Rigid; openable: string }

export class Phys {
  world!: RAPIER.World;
  info = new Map<number, ColInfo>();
  movers: Mover[] = [];
  private shapes: RAPIER.Shape[] = [];
  dirty = true;
  casts = 0;

  constructor(public room: Room) {
    this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.world.timestep = 1 / 60;
    for (let i = 0; i < 3; i++) this.shapes.push(new RAPIER.Capsule(Math.max(0.001, BODY.h[i] / 2 - BODY.r[i]), BODY.r[i]));
    this.build();
  }
  dispose() { this.world.free(); }

  private put(desc: RAPIER.ColliderDesc, at: Rigid, member: number, info: ColInfo) {
    desc.setTranslation(at.p.x, at.p.y, at.p.z).setRotation(at.q).setCollisionGroups(groups(member, 0xffff));
    const c = this.world.createCollider(desc); this.info.set(c.handle, info); return c;
  }
  private boxDesc(b: Box): { desc: RAPIER.ColliderDesc; off: Rigid } {
    const h = v3(Math.max(0.002, (b.max.x - b.min.x) / 2), Math.max(0.002, (b.max.y - b.min.y) / 2), Math.max(0.002, (b.max.z - b.min.z) / 2));
    return { desc: RAPIER.ColliderDesc.cuboid(h.x, h.y, h.z), off: { p: mul(add(b.min, b.max), 0.5), q: Q0 } };
  }

  private build() {
    const R = this.room, m = R.meta;
    const own = new Map<string, string>();
    for (const o of m.openable) own.set(o.node, o.node);
    for (const f of m.followers) { let p = f; while (!own.has(p.node)) { const q = own.get(p.parent!); if (q) own.set(f.node, q); if (own.has(f.node)) break; p = m.followers.find((x) => x.node === p.parent)!; } }
    for (const p of m.fixed_and_props) {
      const i = R.idx(p.node), info: ColInfo = { node: p.node, openable: p.parent ? own.get(p.parent) ?? null : null, climb: !SMOOTH.test(p.node) };
      const member = p.collider === 'none' ? SIGHT : STATIC;
      if (p.collider === 'none' && !/curtain|clothes|robe|jacket/.test(p.node)) continue; // flat or tiny: neither solid nor hiding anything
      if (p.collider === 'trimesh') {
        const g = R.meshOf(i, R.world[i])!;
        this.put(RAPIER.ColliderDesc.trimesh(g.pos, g.idx), { p: v3(), q: Q0 }, member, info);
      } else {
        const { desc, off } = this.boxDesc(meshBox(R.meshOf(i, null)!));
        const parentMoves = info.openable !== null;
        const c = this.put(desc, compose(R.world[i], off), member, info);
        if (parentMoves) this.movers.push({ node: i, col: c, offset: off, openable: info.openable! });
      }
    }
    for (const o of [...m.openable, ...m.followers]) {
      const i = R.idx(o.node), mi = R.idx(o.node + '_mesh'), info: ColInfo = { node: o.node, openable: own.get(o.node)!, climb: !SMOOTH.test(o.node) };
      if (o.collider === 'trimesh') {
        const g = R.meshOf(mi, R.nodes[mi].local)!;
        const c = this.put(RAPIER.ColliderDesc.trimesh(g.pos, g.idx), R.world[i], MOVING, info);
        this.movers.push({ node: i, col: c, offset: { p: v3(), q: Q0 }, openable: info.openable! });
      } else {
        const { desc, off } = this.boxDesc(meshBox(R.meshOf(mi, null)!));
        const offset = compose(R.nodes[mi].local, off);
        const c = this.put(desc, compose(R.world[i], offset), MOVING, info);
        this.movers.push({ node: i, col: c, offset, openable: info.openable! });
      }
    }
    // The window opens onto nothing, so close the outside of it off.
    const w = m.fixed_and_props.find((p) => p.node === 'window_frame')!;
    const bx = w.box_max[0] + 0.05;
    this.put(RAPIER.ColliderDesc.cuboid(0.04, 0.8, 1), { p: v3(bx, (w.box_min[1] + w.box_max[1]) / 2, (w.box_min[2] + w.box_max[2]) / 2), q: Q0 }, STATIC, { node: 'barrier', openable: null, climb: false });
    this.sync();
  }

  /** push the room's current pose into the colliders of one openable */
  applyPose(openable: string) {
    for (const k of this.movers) if (k.openable === openable) {
      const w = compose(this.room.world[k.node], k.offset);
      k.col.setTranslation(w.p); k.col.setRotation(w.q);
    }
    this.dirty = true;
  }
  sync() { if (this.dirty) { this.world.step(); this.dirty = false; } }

  centre(feet: V3, p: Posture): V3 { return { x: feet.x, y: feet.y + BODY.h[p] / 2, z: feet.z }; }

  cast(feet: V3, p: Posture, dir: V3, max: number): Hit | null {
    this.casts++;
    const h = this.world.castShape(this.centre(feet, p), Q0, dir, this.shapes[p], 0, max, false, undefined, Q_SOLID);
    if (!h) return null;
    let n: V3 = { x: h.normal1.x, y: h.normal1.y, z: h.normal1.z };
    if (dot(n, dir) > 0) n = mul(n, -1);
    return { d: h.time_of_impact, n, info: this.info.get(h.collider.handle)!, col: h.collider };
  }
  free(feet: V3, p: Posture, shrink = 0): boolean {
    const s = shrink > 0 ? new RAPIER.Capsule(Math.max(0.001, BODY.h[p] / 2 - BODY.r[p]), BODY.r[p] - shrink) : this.shapes[p];
    return this.world.intersectionWithShape(this.centre(feet, p), Q0, s, undefined, Q_SOLID) === null;
  }
  ray(o: V3, d: V3, max: number, sight = false, skip?: (i: ColInfo) => boolean, staticOnly = false): Hit | null {
    const f = skip ? (c: RAPIER.Collider) => !skip(this.info.get(c.handle)!) : undefined;
    const h = this.world.castRayAndGetNormal(new RAPIER.Ray(o, d), max, true, undefined, sight ? Q_SIGHT : staticOnly ? Q_STATIC : Q_SOLID, undefined, undefined, f);
    if (!h) return null;
    let n: V3 = { x: h.normal.x, y: h.normal.y, z: h.normal.z };
    if (dot(n, d) > 0) n = mul(n, -1);
    return { d: h.timeOfImpact, n, info: this.info.get(h.collider.handle)!, col: h.collider };
  }
  /** how far a small ball can travel: used by the client's camera */
  ball(o: V3, d: V3, max: number, r = 0.03): number { const h = this.world.castShape(o, Q0, d, new RAPIER.Ball(r), 0, max, true, undefined, Q_SIGHT); return h ? h.time_of_impact : max; }
  /** true when nothing opaque stands between two points */
  sees(a: V3, b: V3, skip?: (i: ColInfo) => boolean): boolean {
    const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, l = len(d);
    return l < 1e-4 || this.ray(a, mul(d, 1 / l), l, true, skip) === null;
  }
  /** Move a body out of whatever it overlaps. Returns the new feet and whether it is clear. */
  depenetrate(feet: V3, p: Posture, iters = 6): { feet: V3; clear: boolean } {
    let f = feet;
    for (let k = 0; k < iters; k++) {
      let worst: { n: V3; d: number } | null = null;
      this.world.intersectionsWithShape(this.centre(f, p), Q0, this.shapes[p], (c) => {
        const s = c.contactShape(this.shapes[p], this.centre(f, p), Q0, 0.0);
        if (s && s.distance < -0.0004 && (!worst || s.distance < worst.d)) worst = { n: { x: s.normal1.x, y: s.normal1.y, z: s.normal1.z }, d: s.distance };
        return true;
      }, undefined, Q_SOLID);
      if (!worst) return { feet: f, clear: true };
      const w = worst as { n: V3; d: number };
      let n = w.n; // point from the surface toward the body
      const t = mad(f, n, -w.d + 0.001), u = mad(f, n, w.d - 0.001);
      f = this.overlap(t, p) <= this.overlap(u, p) ? t : u;
    }
    return { feet: f, clear: this.free(f, p, 0.002) };
  }
  private overlap(feet: V3, p: Posture): number {
    let o = 0;
    this.world.intersectionsWithShape(this.centre(feet, p), Q0, this.shapes[p], (c) => {
      const s = c.contactShape(this.shapes[p], this.centre(feet, p), Q0, 0); if (s) o += Math.max(0, -s.distance); return true;
    }, undefined, Q_SOLID);
    return o;
  }
  /** Collide and slide. Returns where the body ends up and the surfaces it met. */
  slide(feet: V3, p: Posture, delta: V3): { feet: V3; hits: Hit[] } {
    let f = feet, d = delta; const hits: Hit[] = [];
    for (let k = 0; k < 4; k++) {
      const l = len(d); if (l < 1e-6) break;
      const u = mul(d, 1 / l), h = this.cast(f, p, u, l + MOVE.skin);
      if (!h) { f = add(f, d); break; }
      const go = Math.max(0, h.d - MOVE.skin / Math.max(0.15, -dot(u, h.n)));
      const g = Math.min(go, l);
      f = mad(f, u, g); hits.push(h);
      d = mul(u, l - g);
      d = mad(d, h.n, -dot(d, h.n));
      for (const q of hits) { const s = dot(d, q.n); if (s < 0) d = mad(d, q.n, -s); }
      if (dot(d, delta) <= 0) break;
    }
    return { feet: f, hits };
  }
}

/** distance from a world point to an oriented box */
export function boxDistance(b: Box, at: Rigid, p: V3): { d: number; q: V3 } {
  const l = toLocal(at, p), c = boxClosest(b, l); const q = toWorld(at, c);
  return { d: dist(q, p), q };
}
