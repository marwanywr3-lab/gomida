/** Facts about doors and hiding places worked out from the room files (never typed in by hand). */
import { Room, meshBox, boxOf, HideMeta, OpenableMeta } from './room.ts';
import { Phys, ColInfo, boxDistance } from './physics.ts';
import { Box, Rigid, V3, compose, qconj, qrot, arr, v3, toWorld, add, mul, norm } from './math.ts';

export interface DoorInfo { id: string; meta: OpenableMeta; node: number; mesh: number; box: Box; owners: Set<string>; clip: string; dur: number; kind: 'drawer' | 'door' | 'curtain' | 'lid' | 'room' | 'window' | 'seat' }
export interface SpotInfo {
  id: string; meta: HideMeta; node: number; box: Box; doors: string[]; owners: Set<string>;
  /** must come in over the rim: rim height comes from the drawer front, lid or container */
  topEntry: boolean; container: boolean; posture: 1 | 2; peek: { pos: V3; dir: V3 } | null; hall: boolean;
}
export interface Layout { doors: Map<string, DoorInfo>; spots: Map<string, SpotInfo> }

const inside = (b: Box, p: V3, g = 0) => p.x > b.min.x - g && p.x < b.max.x + g && p.y > b.min.y - g && p.y < b.max.y + g && p.z > b.min.z - g && p.z < b.max.z + g;
const centre = (b: Box) => mul(add(b.min, b.max), 0.5);

export function buildLayout(room: Room, phys: Phys): Layout {
  const doors = new Map<string, DoorInfo>(), spots = new Map<string, SpotInfo>();
  const fixed = room.meta.fixed_and_props.filter((p) => p.collider === 'trimesh' && !/^(wall|hall_floor|ceiling|door_frame)/.test(p.node));
  for (const m of room.meta.openable) {
    const node = room.idx(m.node), mesh = room.idx(m.node + '_mesh');
    const box = meshBox(room.meshOf(mesh, null)!);
    if (m.motion === 'slide' && m.collider === 'trimesh') { // only the front plate can be pulled
      const a = qrot(qconj(room.nodes[mesh].local.q), arr(m.axis));
      for (const k of ['x', 'y', 'z'] as const) { if (a[k] > 0.5) box.min[k] = box.max[k] - 0.03; if (a[k] < -0.5) box.max[k] = box.min[k] + 0.03; }
    }
    const c = centre(boxOf(m));
    const owners = new Set(fixed.filter((p) => inside(boxOf(p), c, 0.03)).map((p) => p.node));
    const kind = /curtain/.test(m.node) ? 'curtain' : /lid/.test(m.node) ? 'lid' : /door_leaf/.test(m.node) ? 'room' : /window/.test(m.node) ? 'window' : /seat/.test(m.node) ? 'seat' : m.motion === 'slide' ? 'drawer' : 'door';
    doors.set(m.node, { id: m.node, meta: m, node, mesh, box, owners, clip: m.clip, dur: room.clips.get(m.clip)!.duration, kind });
  }
  for (const h of room.meta.hiding_places) {
    const s = h.clear_size, box: Box = { min: v3(-s[0] / 2, -s[1] / 2, -s[2] / 2), max: v3(s[0] / 2, s[1] / 2, s[2] / 2) };
    const p = arr(h.position), node = room.idx(h.node);
    const owners = new Set(fixed.filter((f) => inside(boxOf(f), p)).map((f) => f.node));
    let closed = 0;
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; const hit = phys.ray(p, v3(Math.cos(a), 0, Math.sin(a)), 1.3, false, (c: ColInfo) => !owners.has(c.node)); if (hit) closed++; }
    const container = h.open_first.length > 0 && h.open_first.every((d) => !/curtain|door_leaf/.test(d));
    spots.set(h.node, {
      id: h.node, meta: h, node, box, doors: h.open_first, owners, topEntry: !!h.moves_with || (owners.size > 0 && closed === 8), container,
      posture: s[1] >= 0.17 ? 1 : 2, peek: null, hall: boxOf({ box_min: h.position, box_max: h.position }).min.x + p.z < -2.95,
    });
  }
  // Where a hidden player looks out from: just past the front of the furniture, in its opening direction.
  for (const s of spots.values()) {
    const p = arr(s.meta.position); let dir = v3(-p.x, 0, -p.z);
    if (s.doors.length) {
      const d = doors.get(s.doors[0])!; const cs = s.doors.map((q) => centre(boxOf(doors.get(q)!.meta))), c = mul(cs.reduce(add), 1 / cs.length);
      if (d.kind === 'drawer') dir = arr(d.meta.axis);
      else if (d.kind === 'door' || d.kind === 'curtain') dir = Math.abs(c.x - p.x) > Math.abs(c.z - p.z) ? v3(c.x - p.x, 0, 0) : v3(0, 0, c.z - p.z);
      else if (d.kind === 'lid') dir = v3(0, 0, -1);
    }
    dir = norm(dir);
    if (s.container) {
      const boxes = [...s.owners].map((o) => boxOf(fixed.find((f) => f.node === o)!)).concat(s.doors.map((d) => boxOf(doors.get(d)!.meta)));
      let t = 0; while (t < 1.2 && boxes.some((b) => inside(b, add(p, mul(dir, t)), 0.004))) t += 0.005;
      const rim = s.topEntry ? Math.max(...s.doors.map((d) => (doors.get(d)!.kind === 'lid' ? boxOf(doors.get(d)!.meta).min.y : boxOf(doors.get(d)!.meta).max.y))) - 0.012 : Math.min(p.y, 0.2);
      s.peek = { pos: { ...add(p, mul(dir, t + 0.012)), y: rim }, dir };
    } else s.peek = null;
  }
  return { doors, spots };
}
export const doorFrame = (room: Room, d: DoorInfo): Rigid => compose(room.world[d.node], room.nodes[d.mesh].local);
export const doorDistance = (room: Room, d: DoorInfo, p: V3) => {
  let best = boxDistance(d.box, doorFrame(room, d), p);
  if (d.kind === 'room') for (const f of room.meta.followers) { // the folding door: any leaf will do
    const m = room.idx(f.node + '_mesh'), b = boxDistance(d.box, compose(room.world[room.idx(f.node)], room.nodes[m].local), p); if (b.d < best.d) best = b;
  }
  return best;
};
export const spotDistance = (room: Room, s: SpotInfo, p: V3) => boxDistance(s.box, room.world[s.node], p);
export const spotRim = (room: Room, L: Layout, s: SpotInfo): number => {
  if (!s.topEntry) return 0;
  const d = s.doors.length ? L.doors.get(s.doors[0])! : null;
  if (d?.kind === 'drawer') return toWorld(doorFrame(room, d), d.box.max).y;
  if (d) return d.meta.box_min[1];
  return Math.max(...[...s.owners].map((o) => room.meta.fixed_and_props.find((f) => f.node === o)!.box_max[1]));
};
/** resting place for a hidden body: on the bottom of the clear box, along its long side */
export const spotPose = (room: Room, s: SpotInfo): { pos: V3; yaw: number } => {
  const w = room.world[s.node], pos = toWorld(w, v3(0, s.box.min.y + 0.004, 0));
  const longX = s.box.max.x > s.box.max.z, d = qrot(w.q, longX ? v3(1, 0, 0) : v3(0, 0, 1));
  return { pos, yaw: Math.atan2(-d.x, -d.z) };
};
/** the look-out point rides along with an open drawer */
export const peekPos = (room: Room, s: SpotInfo): V3 => { const w = room.world[s.node].p, m = s.meta.position, k = s.peek!.pos; return { x: k.x + w.x - m[0], y: k.y + w.y - m[1], z: k.z + w.z - m[2] }; };
