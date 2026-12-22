/** Turns a route on the map into stick and button presses. It has no powers a person does not have. */
import type { Command, PlayerState } from '../sim/types.ts';
import type { Phys } from '../sim/physics.ts';
import { V3, clamp, dirYaw, hdist, mul, wrap, dist } from '../sim/math.ts';
import { Anchor, CLIMB, DROP, JUMP, Nav, PathStep, WALK } from './nav.ts';

export type NavStatus = 'idle' | 'moving' | 'arrived' | 'failed';
export interface Drive { mx: number; mz: number; yaw: number; jump: boolean; run: boolean; posture: 0 | 1 | 2 }

export class Navigator {
  status: NavStatus = 'idle'; steps: PathStep[] = []; i = 0; goals: Anchor[] = []; goal: Anchor | null = null;
  run = false; sneak = false; avoid?: Map<number, number>;
  private ban = new Set<number>(); private banT = 0; private from = 0; private t = 0; private still = 0; private stillPos: V3 = { x: 9, y: 9, z: 9 }; private fails = 0; private wiggle = 0; private wdir = 0; private tick = 0; private hangT = 0;
  replans = 0;
    private esc = 0; private escDir = 0; private escAll = 0; private trap = 0; private trapAt: V3 = { x: 9, y: 9, z: 9 }; private forced = false; private escAt: V3 = { x: 9, y: 9, z: 9 };
  constructor(public nav: Nav, private phys?: Phys) {}
  /** standing in a drawer, on a door, or hanging somewhere the map does not cover */
  private offMap(p: PlayerState): boolean {
    if (p.ride && this.phys && p.mode === 'ground') { const n = this.nav.at(this.nav.nearest(p.pos)); return Math.abs(n.y - p.pos.y) > 0.05 || hdist(n, p.pos) > 0.06; }
    const n = this.nav.at(this.nav.nearest(p.pos)); return p.mode === 'climb' ? n.y - p.pos.y > 0.12 || p.pos.y - n.y > 0.12 : p.mode === 'ground' && (Math.abs(n.y - p.pos.y) > 0.1 || hdist(n, p.pos) > 0.1);
  }
  private escapeDir(p: PlayerState, k: number): number {
    if (!this.phys) return k * 2.4; const c: { a: number; s: number }[] = [];
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2, d = { x: -Math.sin(a), y: 0, z: -Math.cos(a) }, o = { ...p.pos, y: p.pos.y + 0.2 };
      const h = this.phys.ray(o, d, 0.6), free = h ? h.d : 0.6; if (free < 0.12) continue; const r = Math.min(free - 0.05, 0.42), q = this.phys.ray({ x: o.x + d.x * r, y: o.y, z: o.z + d.z * r }, { x: 0, y: -1, z: 0 }, 3); c.push({ a, s: free * 2 + (q ? Math.min(0.6, q.d) : 0) }); }
    if (!c.length) return k * 2.4; c.sort((x, y) => y.s - x.s); return c[Math.min(c.length - 1, k)].a;
  }
  stop() { this.status = 'idle'; this.goals = []; this.goal = null; this.steps = []; }
  get busy() { return this.status === 'moving'; }
  get target(): V3 | null { return this.goal ? this.nav.at(this.goal.node) : null; }

  goTo(p: PlayerState, goals: Anchor[], o: { run?: boolean; sneak?: boolean; avoid?: Map<number, number> } = {}): boolean {
    this.goals = goals; this.run = !!o.run; this.sneak = !!o.sneak; this.avoid = o.avoid; if (dist(p.pos, this.trapAt) > 0.2) { this.trapAt = { ...p.pos }; this.trap = 0; } this.fails = 0; this.wiggle = 0; this.stillPos = p.pos; this.still = 0; this.hangT = 0; this.esc = 0; if (dist(p.pos, this.escAt) > 0.15) { this.escAt = { ...p.pos }; this.escAll = 0; }
    return this.plan(p);
  }
  private plan(p: PlayerState): boolean {
    if (!this.goals.length) { this.status = 'failed'; return false; }
    if ((this.forced || this.offMap(p)) && this.esc >= 0) { this.esc = 1; this.escDir = this.escapeDir(p, this.fails); this.status = 'moving'; this.steps = []; this.i = 0; this.goal = this.goals[0]; return true; }
    this.esc = 0; const a = this.nav.nearest(p.pos); const r = this.nav.path(a, [...new Set(this.goals.map((g) => g.node))], this.avoid, this.ban) ?? this.nav.path(a, this.goals.map((g) => g.node), undefined, this.ban);
    if (!r) { this.status = 'failed'; return false; }
    this.goal = this.goals.find((g) => g.node === r.goal)!; this.steps = r.steps; this.i = 0; this.from = a; this.t = 0; this.status = 'moving'; this.replans++;
    if (p.mode === 'climb' && r.steps.length && r.steps[0].kind !== CLIMB) { this.esc = 61; this.escDir = p.yaw; } // hanging, but the way on starts from the floor: let go
    return true;
  }
  private clearLine(a: V3, k: number): boolean {
    const b = this.nav.at(this.steps[k].node), l = hdist(a, b), n = Math.ceil(l / 0.03), need = this.nav.d.need[this.steps[k].node];
    for (let j = 1; j < n; j++) { const q = { x: a.x + (b.x - a.x) * j / n, y: a.y + (b.y - a.y) * j / n, z: a.z + (b.z - a.z) * j / n }; const m = this.nav.nearest(q), c = this.nav.at(m); if (Math.abs(c.y - q.y) > 0.045 || hdist(c, q) > 0.037 || this.nav.d.need[m] > need || (this.avoid?.get(m) ?? 0) > 1) return false; }
    return true;
  }
  /** one 60 Hz tick of driving */
  drive(p: PlayerState, idleYaw: number): Drive {
    const out: Drive = { mx: 0, mz: 0, yaw: idleYaw, jump: false, run: this.run, posture: this.sneak ? 1 : 0 }; this.tick++;
    if (this.ban.size && ++this.banT > 1500) { this.ban.clear(); this.banT = 0; }
    if (this.status !== 'moving') { if (this.status === 'arrived' && p.mode === 'climb') out.yaw = dirYaw(mul(p.wall, -1)); return out; }
    if (p.mode === 'tween' || p.mode === 'hidden') return out;
    this.t++;
    // watchdog: three seconds without getting anywhere means the plan is wrong
    if (dist(p.pos, this.stillPos) > 0.06) { this.stillPos = { ...p.pos }; this.still = 0; } else if (++this.still > 150) { this.giveUpEdge(p); }
    if (this.wiggle > 0) { this.wiggle--; out.yaw = this.wdir; out.mz = p.mode === 'climb' ? -1 : 1; out.jump = p.mode === 'climb' ? this.wiggle % 30 === 0 : this.wiggle % 40 < 4; if (!this.wiggle) this.plan(p); return out; }

    if (this.esc > 0) { // get back onto the map first
      this.esc++; out.yaw = this.escDir; out.mz = 1; out.run = true;
      this.escAll++; const ph = this.escAll % 460;
      if (p.mode === 'climb') { // room behind: push off; none: climb out; neither works: slide down, then shuffle sideways
        out.yaw = dirYaw(mul(p.wall, -1)); const roomy = !this.phys || !this.phys.ray({ ...p.pos, y: p.pos.y + 0.08 }, p.wall, 0.3);
        if (ph < 230) { const up = !roomy || (p.ride !== null && ph < 60); out.mz = up ? 1 : 0; out.jump = !up && this.esc % 14 < 4; }
        else if (ph < 290) { out.mz = 0; out.jump = this.esc % 14 < 4; } else if (ph < 380) out.mz = -1; else { out.mz = 0.4; out.mx = this.escAll % 920 < 460 ? 1 : -1; }
      }
      else if (p.mode === 'ground') { out.jump = this.esc % 22 < 5; if (this.forced ? dist(p.pos, this.trapAt) > 0.2 : this.esc > 12 && !this.offMap(p)) { this.forced = false; this.esc = 0; this.plan(p); return out; } }
      if (this.esc > 130) { this.fails++; if (this.fails > 5) this.forced = false; if (this.fails > 6) this.esc = -1; this.esc = this.esc < 0 ? -1 : 1; this.escDir = this.escapeDir(p, this.fails); if (this.esc < 0) this.plan(p); }
      return out;
    }
    if (this.i >= this.steps.length) return this.arrive(p, out);
    const s = this.steps[this.i], T = this.nav.at(s.node), F = this.nav.at(this.from), hd = hdist(p.pos, T), dy = T.y - p.pos.y;
    const need = Math.max(this.nav.d.need[s.node], this.nav.d.need[this.from]) as 0 | 1 | 2; out.posture = Math.max(out.posture, need) as 0 | 1 | 2;
    if (p.mode === 'ground' && hd < 0.05 && Math.abs(dy) < 0.09) { this.advance(); return this.drive(p, idleYaw); }
    const limit = s.kind === WALK ? 130 + hd * 300 : 220 + Math.abs(dy) * 260; if (this.t > limit) { this.giveUpEdge(p); return out; }
    if (p.mode === 'climb') {
      out.yaw = dirYaw(mul(p.wall, -1)); out.posture = 0;
      if (dy > 0.03 || (s.kind === CLIMB && dy > -0.1)) { out.mz = 1; const along = (T.x - p.pos.x) * -Math.sin(out.yaw - Math.PI / 2) + (T.z - p.pos.z) * -Math.cos(out.yaw - Math.PI / 2); out.mx = clamp(along * 8, -0.6, 0.6); }
      else out.mz = -1;
      return out;
    }
    if (s.kind === WALK) {
      let k = this.i; while (k + 1 < this.steps.length && k - this.i < 7 && this.steps[k + 1].kind === WALK && this.nav.d.need[this.steps[k + 1].node] <= need) k++;
      while (k > this.i && !this.clearLine(p.pos, k)) k--;
      if (k > this.i) { this.from = this.steps[k - 1].node; this.i = k; this.t = 0; }
      const A = this.nav.at(this.steps[this.i].node); out.yaw = dirYaw({ x: A.x - p.pos.x, y: 0, z: A.z - p.pos.z });
      const last = this.i === this.steps.length - 1 || this.steps[this.i + 1].kind !== WALK, d = hdist(p.pos, A); out.mz = last ? clamp(d * 9, 0.35, 1) : 1; if (last && d < 0.18) out.run = false;
      return out;
    }
    const lined = Math.hypot(p.pos.x - F.x, p.pos.z - F.z);
    if (s.kind === CLIMB && p.mode === 'ground') {
      if (lined > 0.045 && dy > 0.05 && this.t < 60 && Math.abs(p.pos.y - F.y) < 0.08) { out.yaw = dirYaw({ x: F.x - p.pos.x, y: 0, z: F.z - p.pos.z }); out.mz = clamp(lined * 10, 0.3, 0.8); out.run = false; return out; }
      out.yaw = dirYaw({ x: T.x - F.x, y: 0, z: T.z - F.z }); out.mz = 1; out.run = false; out.jump = dy > 0.05 && this.tick % 24 < 6; if (dy <= 0.05) out.yaw = dirYaw({ x: T.x - p.pos.x, y: 0, z: T.z - p.pos.z }); out.posture = p.pos.y < T.y - 0.05 ? 0 : need; return out;
    }
    if (s.kind === JUMP && p.mode === 'ground') { out.yaw = dirYaw({ x: T.x - p.pos.x, y: 0, z: T.z - p.pos.z }); out.mz = 1; out.run = hd > 0.18; out.posture = 0; out.jump = lined > 0.015 && this.tick % 20 < 5; return out; }
    // dropping or flying: steer at the landing spot
    out.yaw = dirYaw({ x: T.x - p.pos.x, y: 0, z: T.z - p.pos.z }); out.mz = p.mode === 'air' ? clamp(hd * 14, 0, 1) : clamp(hd * 10, 0.4, 1); out.run = s.kind === JUMP;
    if (s.kind === DROP && dy > 0.06) this.t += 4;
    return out;
  }
  private advance() { this.from = this.steps[this.i].node; this.i++; this.t = 0; }
  private arrive(p: PlayerState, out: Drive): Drive {
    const g = this.goal!, T = this.nav.at(g.node); out.posture = this.nav.d.need[g.node] as 0 | 1 | 2;
    if (g.hang === undefined) {
      if (p.mode === 'climb') { out.yaw = dirYaw(mul(p.wall, -1)); out.mz = -1; if (this.t > 200) this.giveUpEdge(p); return out; }
      if (p.mode === 'ground' && p.speed < 0.12) this.status = 'arrived'; else if (this.t > 120) this.giveUpEdge(p); return out;
    }
    out.posture = 0; this.hangT++;
    if (this.hangT > 420 + g.hang * 300) { this.fail(p); return out; }
    if (p.mode === 'climb') { out.yaw = dirYaw(mul(p.wall, -1)); const e = g.hang - p.pos.y; if (Math.abs(e) < 0.02) { this.status = 'arrived'; return out; } out.mz = clamp(e * 14, -1, 1); if (Math.abs(out.mz) < 0.25) out.mz = 0.25 * Math.sign(e); return out; }
    const l = hdist(p.pos, T);
    if (l > 0.06 && p.mode === 'ground') { if (p.pos.y > T.y + 0.12) { this.plan(p); return out; } out.yaw = dirYaw({ x: T.x - p.pos.x, y: 0, z: T.z - p.pos.z }); out.mz = clamp(l * 9, 0.3, 1); if (Math.abs(wrap(out.yaw - g.yaw)) < 0.6 && l < 0.12) out.jump = this.tick % 24 < 5; return out; }
    out.yaw = g.yaw; out.mz = 1; out.run = false; out.jump = this.tick % 24 < 6; return out;
  }
  private giveUpEdge(p: PlayerState) {
    if (this.i < this.steps.length) { const e = this.nav.edge(this.from, this.steps[this.i].node); if (e >= 0) this.ban.add(e); }
    this.still = 0; this.t = 0; if (dist(p.pos, this.trapAt) > 0.2) { this.trapAt = { ...p.pos }; this.trap = 0; } else if (++this.trap >= 3) { this.trap = 0; this.forced = true; this.esc = 0; this.plan(p); return; } // on the map on paper, boxed in in practice
    if (++this.fails > 5) { this.fail(p); return; }
    if (this.fails % 2 === 0) { this.wiggle = 45; this.wdir = Math.sin(this.tick * 12.9898) * Math.PI; } else if (!this.plan(p)) this.status = 'failed';
  }
  private fail(_p: PlayerState) { this.status = 'failed'; }
}
export function toCommand(d: Drive, seq: number): Command { return { seq, mx: d.mx, mz: d.mz, yaw: d.yaw, pitch: 0, run: d.run, jump: d.jump, posture: d.posture }; }
