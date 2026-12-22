/** Builds the walkable map by probing the real collision world with the real body shape. Run by `npm run bake`. */
import { Game } from '../sim/game.ts';
import { BODY } from '../sim/config.ts';
import { V3, add, arr, mad, mul, norm, qrot, toWorld, v3, dirYaw, hdist, dist, dot } from '../sim/math.ts';
import { doorDistance, doorFrame, spotRim } from '../sim/layout.ts';
import type { Posture } from '../sim/physics.ts';
import { Anchor, CLIMB, DROP, JUMP, Nav, NavData, WALK } from './nav.ts';

const UP = v3(0, 1, 0), DOWN = v3(0, -1, 0), LIFT = 0.006;
const FACT = [1, 1.75, 2.9];

export function buildNav(g: Game, log: (s: string) => void = () => {}): NavData {
  const P = g.phys, C = 0.05, X0 = -3.2, Z0 = -3.2, N = 104;
  const pose = (id: string, p: number) => { g.door(id).p = p; g.door(id).target = p > 0.5 ? 1 : 0; g.room.pose(g.L.doors.get(id)!.clip, p); P.applyPose(id); P.sync(); };
  const roomDoor = [...g.L.doors.values()].find((d) => d.kind === 'room')!.id; pose(roomDoor, 1);
  const pos: number[] = [], need: number[] = [], cells: number[][] = Array.from({ length: N * N }, () => []);
  const at = (i: number): V3 => v3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
    const x = X0 + (a + 0.5) * C, z = Z0 + (b + 0.5) * C; if (!g.inBounds(v3(x, 0.1, z))) continue;
    let y = 2.88, last = 9;
    for (let k = 0; k < 60 && y > 0; k++) {
      const h = P.ray(v3(x, y, z), DOWN, y + 0.1); if (!h) break;
      const hy = y - h.d;
      if (h.d > 1e-4 && h.n.y > 0.72 && last - hy > 0.03 && hy > -0.01) {
        for (const q of [0, 1, 2] as Posture[]) if (P.free(v3(x, hy + LIFT, z), q)) { cells[a * N + b].push(need.length); pos.push(x, hy, z); need.push(q); last = hy; break; }
      }
      y = hy - 0.02;
    }
  }
  log(`surfaces: ${need.length} nodes`);
  const E: { a: number; b: number; k: number; c: number }[] = [];
  const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
  const cellOf = (i: number) => [Math.floor((pos[i * 3] - X0) / C), Math.floor((pos[i * 3 + 2] - Z0) / C)];
  const get = (a: number, b: number) => (a < 0 || b < 0 || a >= N || b >= N ? [] : cells[a * N + b]);
  const walk = new Set<number>();
  for (let i = 0; i < need.length; i++) {
    const [a, b] = cellOf(i), p = at(i);
    for (const [dx, dz] of DIRS) for (const j of get(a + dx, b + dz)) {
      const q = at(j), dy = q.y - p.y; if (Math.abs(dy) > 0.044) continue;
      const po = Math.max(need[i], need[j]) as Posture, lift = Math.max(0, dy) + 0.012, s = { ...p, y: p.y + lift };
      if (!P.free(s, po) && !P.free({ ...p, y: p.y + LIFT }, po)) continue;
      const d = norm(v3(q.x - p.x, 0, q.z - p.z)), l = hdist(p, q);
      if (P.cast(s, po, d, l)) continue;
      E.push({ a: i, b: j, k: WALK, c: l * FACT[po] / 1 }); walk.add(i * 65536 + j);
    }
  }
  log(`walk edges: ${E.length}`);
  let nc = 0, nd = 0, nj = 0;
  for (let i = 0; i < need.length; i++) {
    const [a, b] = cellOf(i), p = at(i);
    for (const [dx, dz] of DIRS) {
      const seen: number[] = [];
      for (let r = 1; r <= (dx && dz ? 3 : 5); r++) for (const j of get(a + dx * r, b + dz * r)) {
        const q = at(j), dy = q.y - p.y, d = norm(v3(dx, 0, dz)), l = hdist(p, q);
        if (dy > 0.044 && r <= 4) {
          if (seen.some((y) => Math.abs(y - q.y) < 0.05)) continue;
          const s = { ...p, y: p.y + LIFT }, po = Math.max(1, need[j]) as Posture; if (!P.free(s, 1)) continue;
          if (P.cast(s, 1, UP, dy + 0.02)) continue;
          const t = { ...p, y: q.y + 0.018 }; if (P.cast(t, po, d, l)) continue;
          seen.push(q.y); E.push({ a: j, b: i, k: DROP, c: l + 0.35 + dy * 0.25 }); nd++;
          let ok = true, gap = 0, face = 0;
          for (let y = p.y + 0.09; y < q.y - 0.01; y += 0.035) {
            const h = P.ray(v3(p.x, y, p.z), d, l + 0.06);
            if (h && h.info.climb && dot(h.n, d) < -0.55 && h.d < 0.19) { gap = 0; face++; } else if ((gap += 0.035) > 0.11) { ok = false; break; }
          }
          if ((ok && face) || dy < 0.13) { E.push({ a: i, b: j, k: CLIMB, c: l + 0.45 + dy * 2.4 }); nc++; }
        } else if (r >= 2 && Math.abs(dy) <= 0.12 && !(dx && dz)) {
          // hop over a gap: nothing level in between
          let filled = false; for (let m = 1; m < r; m++) if (get(a + dx * m, b + dz * m).some((k) => Math.abs(at(k).y - p.y) < 0.13)) filled = true;
          if (filled || seen.some((y) => Math.abs(y - q.y) < 0.13)) continue;
          if (need[i] || need[j]) continue;
          const s = { ...p, y: p.y + LIFT }; if (P.cast(s, 0, UP, 0.2) || P.cast({ ...p, y: p.y + 0.13 }, 0, d, l)) continue;
          seen.push(q.y); E.push({ a: i, b: j, k: JUMP, c: l + 0.8 }); nj++;
        }
      }
    }
  }
  log(`climb ${nc}, drop ${nd}, hop ${nj}`);
  // keep what can be reached from the spawns and can get back
  const adj: number[][] = need.map(() => []), rev: number[][] = need.map(() => []);
  for (const e of E) { adj[e.a].push(e.b); rev[e.b].push(e.a); }
  const near = (p: V3) => { let b = 0, bd = 9; for (let i = 0; i < need.length; i++) { const d = dist(at(i), p); if (d < bd) { bd = d; b = i; } } return b; };
  const flood = (s: number, A: number[][]) => { const f = new Uint8Array(need.length), q = [s]; f[s] = 1; while (q.length) for (const v of A[q.pop()!]) if (!f[v]) { f[v] = 1; q.push(v); } return f; };
  const s0 = near(arr(g.room.meta.spawn_points[0].position)), F = flood(s0, adj), B = flood(s0, rev);
  const map = new Int32Array(need.length).fill(-1); const P2: number[] = [], N2: number[] = [];
  for (let i = 0; i < need.length; i++) if (F[i] && B[i]) { map[i] = N2.length; N2.push(need[i]); P2.push(+pos[i * 3].toFixed(3), +pos[i * 3 + 1].toFixed(4), +pos[i * 3 + 2].toFixed(3)); }
  const byA: { b: number; k: number; c: number }[][] = N2.map(() => []);
  for (const e of E) if (map[e.a] >= 0 && map[e.b] >= 0) byA[map[e.a]].push({ b: map[e.b], k: e.k, c: e.c });
  const D: NavData = { cell: C, pos: P2, need: N2, first: [0], to: [], kind: [], cost: [], doors: {}, spots: {}, blocks: {}, low: {}, shutFrom: {} };
  for (const l of byA) { for (const e of l) { D.to.push(e.b); D.kind.push(e.k); D.cost.push(+e.c.toFixed(3)); } D.first.push(D.to.length); }
  log(`kept ${N2.length} nodes, ${D.to.length} edges`);

  // ---- anchors
  const nav = new Nav(D), field = nav.field(nav.nearest(arr(g.room.meta.spawn_points[0].position)));
  const p = g.S.players.find((x) => x.role === 'hider')!; const place = (v: V3, po: Posture) => { p.pos = v; p.posture = po; p.mode = 'ground'; p.spot = null; };
  const put = (i: number) => place({ ...nav.at(i), y: nav.at(i).y + LIFT }, N2[i] as Posture);
  const hangAt = (face: V3, out: V3, y: number): Anchor | null => {
    const q = mad(face, out, BODY.r[1] + 0.012); const c = nav.nearest({ ...q, y: 0 }), n = nav.at(c);
    if (hdist(n, q) > 0.09) return null;
    const s = { ...q, y: n.y + LIFT }; if (!P.free(s, 1, 0.001) || P.cast(s, 1, UP, Math.max(0, y - s.y))) return null;
    return { node: c, hang: +y.toFixed(3), yaw: +dirYaw(mul(out, -1)).toFixed(4) };
  };
  const doorsOf = [...g.L.doors.values()];
  for (const d of doorsOf) {
    if (d.id !== roomDoor) {
      pose(d.id, 1); const bl: number[] = []; for (let i = 0; i < N2.length; i++) if (doorDistance(g.room, d, nav.at(i)).d < 1 && !([0, 1, 2] as Posture[]).slice(N2[i]).some((q) => P.free({ ...nav.at(i), y: nav.at(i).y + LIFT }, q, 0.001))) bl.push(i); D.blocks[d.id] = bl; D.low[d.id] = []; for (let i = 0; i < N2.length; i++) if (N2[i] < 2 && doorDistance(g.room, d, nav.at(i)).d < 1 && !P.free({ ...nav.at(i), y: nav.at(i).y + LIFT }, 1, 0.001)) D.low[d.id].push(i); pose(d.id, 0);
    } else { D.blocks[d.id] = []; D.low[d.id] = []; }
  }
  const rank = (l: { i: number; s: number }[]) => l.sort((a, b) => a.s - b.s).slice(0, 14).map((q) => q.i);
  const clearOf = (i: number, ds: string[]) => ds.every((d) => !D.blocks[d].includes(i) && !D.low[d].includes(i));
  for (const d of doorsOf) {
    const L: { i: number; s: number }[] = [];
    const both: number[] = [];
    for (const v of [0, 1]) { pose(d.id, v); for (let i = 0; i < N2.length; i++) { if (doorDistance(g.room, d, nav.at(i)).d > 0.4) continue; put(i); if (g.choices(p, -0.05).some((c) => c.act === 'door:' + d.id)) both[i] = (both[i] ?? 0) | (v + 1); } }
    pose(d.id, d.id === roomDoor ? 1 : 0);
    const c = toWorld(doorFrame(g.room, d), mul(add(d.box.min, d.box.max), 0.5));
    both.forEach((m, i) => { if (m & 1) L.push({ i, s: field[i] + (m === 3 ? 0 : 1.5) + (clearOf(i, [d.id]) ? 0 : 3) + hdist(nav.at(i), c) }); });
    const O: { i: number; s: number }[] = []; both.forEach((m, i) => { if (m & 2 && clearOf(i, [d.id])) O.push({ i, s: field[i] }); });
    D.shutFrom[d.id] = rank(O).map((i) => ({ node: i, yaw: 0 }));
    D.doors[d.id] = rank(L).map((i) => ({ node: i, yaw: +dirYaw(norm(v3(c.x - nav.at(i).x, 0, c.z - nav.at(i).z))).toFixed(4) }));
  }
  for (const s of g.L.spots.values()) {
    for (const d of s.doors) pose(d, 1);
    const L: { i: number; s: number }[] = [], sp = toWorld(g.room.world[s.node], v3());
    for (let i = 0; i < N2.length; i++) {
      if (dist(nav.at(i), sp) > 1.8 || !clearOf(i, s.doors.filter((d) => d !== roomDoor))) continue; put(i);
      if (!g.spotInReach(p, s, -0.065)) continue;
      const canOpen = s.doors.filter((d) => d !== roomDoor).every((d) => D.doors[d].some((a) => hdist(nav.at(a.node), nav.at(i)) < 0.001));
      const inside = Math.abs(nav.at(i).x - sp.x) < s.meta.clear_size[0] / 2 && Math.abs(nav.at(i).z - sp.z) < s.meta.clear_size[2] / 2 && !s.topEntry;
      L.push({ i, s: field[i] + (canOpen ? 0 : 0.8) + (inside ? 1.2 : 0) });
    }
    D.spots[s.id] = rank(L).map((i) => ({ node: i, yaw: +dirYaw(norm(v3(sp.x - nav.at(i).x, 0, sp.z - nav.at(i).z))).toFixed(4) }));
    for (const d of s.doors) pose(d, d === roomDoor ? 1 : 0);
  }
  // things too high for the floor: hang on their front
  for (const s of g.L.spots.values()) {
    const d = s.doors.length === 1 ? g.L.doors.get(s.doors[0])! : null;
    const low = D.spots[s.id].some((a) => nav.at(a.node).y < 0.05);
    if (!s.topEntry || low) continue;
    const H: Anchor[] = [], rim = spotRim(g.room, g.L, s), c = toWorld(g.room.world[s.node], v3());
    if (d && s.peek) {
      const w = [-0.3, 0.3, 0, -0.38, 0.38, 0.15, -0.15], lat = v3(-s.peek.dir.z, 0, s.peek.dir.x);
      const b = d.box, half = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2;
      for (const k of w) {
        const o = mad(mad(c, lat, k * half * 2), s.peek.dir, 0.9); o.y = rim - 0.1;
        const h = P.ray(o, mul(s.peek.dir, -1), 0.9); if (!h || !h.info.climb) continue;
        const a = hangAt(mad(o, s.peek.dir, -h.d), s.peek.dir, rim - 0.215); if (a) H.push(a);
      }
    } else for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2, u = v3(Math.cos(a), 0, Math.sin(a)), o = mad(c, u, 0.45); o.y = rim - 0.15;
      const h = P.ray(o, mul(u, -1), 0.45); if (!h || !h.info.climb || dot(h.n, u) < 0.85) continue;
      const q = hangAt(mad(o, u, -h.d), u, rim - 0.2); if (q) H.push(q);
    }
    H.sort((a, b) => field[a.node] - field[b.node]);
    D.spots[s.id] = [...H, ...D.spots[s.id].filter((a) => !D.doors[s.doors[0]] || D.doors[s.doors[0]].some((q) => q.node === a.node))].slice(0, 14);
    if (d && !D.doors[d.id].some((a) => nav.at(a.node).y < 0.05)) D.doors[d.id] = [...H, ...D.doors[d.id]].slice(0, 14);
  }
  return D;
}
export { qrot };
