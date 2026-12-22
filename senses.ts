/**
 * What a computer player is allowed to know. Brains never read other players' positions from the game:
 * they only get what this file lets through (line of sight, sound, door states they can see, results of their own tools).
 */
import type { Game } from '../sim/game.ts';
import type { Difficulty, GameEvent, PlayerState } from '../sim/types.ts';
import { V3, add, dist, dot, mul, norm, sub, v3, yawDir, arr } from '../sim/math.ts';
import { BODY, TICK, TOOLS } from '../sim/config.ts';
import { doorFrame, peekPos } from '../sim/layout.ts';
import { toWorld } from '../sim/math.ts';

export interface Skill { view: number; fov: number; react: number; hear: number; temp: number; tools: number; wits: number; run: number; hesitate: number }
export const SKILLS: Record<Difficulty, Skill> = {
  easy: { view: 1.5, fov: 0.55, react: 1.1, hear: 0.6, temp: 3.2, tools: 0.25, wits: 0.2, run: 0.1, hesitate: 2.6 },
  normal: { view: 2.1, fov: 0.38, react: 0.65, hear: 0.85, temp: 1.9, tools: 0.5, wits: 0.5, run: 0.35, hesitate: 1.5 },
  hard: { view: 3.2, fov: 0.2, react: 0.26, hear: 1.2, temp: 1.0, tools: 0.9, wits: 0.9, run: 0.8, hesitate: 0.6 },
};
export interface Seen { id: string; pos: V3; vel: V3; at: number }
export interface Heard { pos: V3; strength: number; kind: string }
export interface Percepts { seen: Seen[]; heard: Heard[]; own: GameEvent[]; doorChanged: { id: string; open: boolean }[] }

export const eyeOf = (g: Game, p: PlayerState): { pos: V3; dir: V3; spot: string | null } => {
  const s = p.mode === 'hidden' && p.spot ? g.L.spots.get(p.spot)! : null;
  if (s?.peek && s.container) { const f = p.yaw; return { pos: peekPos(g.room, s), dir: dot(yawDir(f), s.peek.dir) > 0.3 ? yawDir(f) : s.peek.dir, spot: s.id }; }
  return { pos: { ...p.pos, y: p.pos.y + BODY.h[p.posture] * 0.85 }, dir: yawDir(p.yaw), spot: s?.id ?? null };
};
const lamp = (g: Game, p: V3): number => {
  let l = 0.12; for (const L of g.room.meta.lights) { const q = arr(L.position), d = dist(p, q); if (d < L.suggested_distance_m && l < 1.2) { const u = norm(sub(p, q)); if (g.phys.sees(add(q, mul(u, Math.min(0.12, d * 0.5))), p, (i) => /lamp|sconce/.test(i.node))) l += L.suggested_intensity_candela / (1 + d * d) * 0.45; } }
  return Math.min(1, l);
};
export const isLit = (g: Game, p: V3) => lamp(g, p);

export class Senses {
  acc = new Map<string, number>(); doors = new Map<string, boolean>(); private t: number; blind = false; private last = new Map<string, Seen>();
  constructor(public g: Game, public id: string, public skill: Skill, private rand: () => number) { this.t = Math.floor(rand() * 5); }
  reset() { this.acc.clear(); this.doors.clear(); this.last.clear(); for (const d of this.g.L.doors.keys()) this.doors.set(d, false); }

  read(events: GameEvent[]): Percepts {
    const g = this.g, me = g.player(this.id), out: Percepts = { seen: [], heard: [], own: [], doorChanged: [] }; this.t++;
    for (const e of events) if ('by' in e && e.by === this.id && (e.k === 'radar' || e.k === 'steth' || e.k === 'powder' || e.k === 'searched')) out.own.push(e);
    if (this.blind) return out;
    const eye = eyeOf(g, me);
    for (const e of events) if (e.k === 'noise' && e.by !== this.id) {
      const d = dist(e.pos, eye.pos); let R = e.r * this.skill.hear; if (d > R) continue;
      if (!g.phys.sees(eye.pos, add(e.pos, v3(0, 0.06, 0)))) R *= 0.62; if (d > R) continue;
      const s = 1 - d / R, err = 0.06 + d * 0.13 * (1.4 - s);
      out.heard.push({ pos: add(e.pos, v3((this.rand() - 0.5) * 2 * err, 0, (this.rand() - 0.5) * 2 * err)), strength: s, kind: e.kind });
    }
    if (this.t % 5 === 0) this.look(me, eye);
    if (this.t % 20 === 0) for (const d of g.L.doors.values()) {
      const c = toWorld(doorFrame(g.room, d), mul(add(d.box.min, d.box.max), 0.5)), to = sub(c, eye.pos), l = Math.hypot(to.x, to.y, to.z), open = g.door(d.id).p > 0.4;
      if (l > this.skill.view * 1.2 || (l > 0.35 && dot(norm(to), eye.dir) < this.skill.fov)) continue;
      if (l > 0.2 && !g.phys.sees(eye.pos, c, (i) => i.openable === d.id)) continue;
      if (this.doors.get(d.id) !== open) { this.doors.set(d.id, open); out.doorChanged.push({ id: d.id, open }); }
    }
    for (const s of this.last.values()) if ((this.acc.get(s.id) ?? 0) >= 1 && this.t * TICK - s.at < 0.2) out.seen.push(s);
    return out;
  }
  private look(me: PlayerState, eye: { pos: V3; dir: V3; spot: string | null }) {
    const g = this.g, dt = 5 * TICK;
    for (const o of g.S.players) {
      if (o.role === me.role || o.mode === 'caught') continue; let a = this.acc.get(o.id) ?? 0;
      const h = BODY.h[o.posture], mid = { ...o.pos, y: o.pos.y + h * 0.5 }, to = sub(mid, eye.pos), d = Math.hypot(to.x, to.y, to.z);
      let vis = 0;
      if (d < this.skill.view && (d < 0.2 || dot(norm(to), eye.dir) > this.skill.fov)) {
        const os = o.spot ? g.L.spots.get(o.spot)! : null;
        for (const y of [0.9, 0.5, 0.15]) if (g.phys.sees(eye.pos, { ...o.pos, y: o.pos.y + h * y }, (i) => /curtain|clothes|robe|jacket/.test(i.node) && false)) vis++;
        if (vis) {
          let lit = lamp(g, mid); const f = me.tools.flash; if (f?.active && dot(norm(to), eye.dir) > 1 - TOOLS.flash.cone * 0.35 && d < TOOLS.flash.range) lit = 1; if (o.tools.flash?.active) lit = 1;
          const range = this.skill.view * (0.42 + 0.58 * lit) * [1, 0.85, 0.7][o.posture] * (o.speed > 0.06 ? 1 : 0.8) * (os && o.mode === 'hidden' ? 0.5 : 1);
          if (d > range) vis = 0; else a += (dt * (vis / 3) * (1.35 - d / range)) / this.skill.react;
        }
      }
      if (!vis) a -= dt * 0.8; a = Math.max(0, Math.min(1.6, a)); this.acc.set(o.id, a);
      if (vis) this.last.set(o.id, { id: o.id, pos: { ...o.pos }, vel: { ...o.vel }, at: this.t * TICK });
    }
  }
}
