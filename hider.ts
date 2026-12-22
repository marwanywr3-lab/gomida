/** Computer hider: picks varied places, shuts the door behind itself, moves when danger has passed close and the way is clear. */
import type { Game } from '../sim/game.ts';
import { Command, GameEvent, idle, HiderTool, PlayerState } from '../sim/types.ts';
import { V3, dist, dirYaw, sub, toWorld, v3, clamp, wrap } from '../sim/math.ts';
import { TICK } from '../sim/config.ts';
import { Rng } from '../sim/rng.ts';
import { Nav } from './nav.ts';
import { Navigator, toCommand } from './navigator.ts';
import { SpotJob } from './tasks.ts';
import { Percepts, Senses, Skill, eyeOf } from './senses.ts';

export type HiderState = 'choose' | 'going' | 'shutting' | 'still' | 'leaving' | 'flee';
export interface HiderTeam { claimed: Map<string, string>; used: Map<string, number> }
export class HiderBrain {
  state: HiderState = 'choose'; navi: Navigator; sense: Senses; job: SpotJob | null = null;
  private seq = 1; private t = 0; private round = 0; private danger: { pos: V3; t: number } | null = null; private scare = 0; private shutQ: string[] = []; private wait = 0; private fleeT = 0; private patience = 0; private bad = new Map<string, number>(); private opened = 0; private toolT = 0; private idleT = 0; private homeAt = v3(); private homeT = 0; private lastPos = v3(); private stuck = 0;
  constructor(public g: Game, public id: string, public nav: Nav, public skill: Skill, public rng: Rng, public team: HiderTeam) { this.navi = new Navigator(nav, g.phys); this.sense = new Senses(g, id, skill, () => rng.next()); this.reset(); }
  reset() { this.sense.reset(); this.state = 'choose'; this.job = null; this.danger = null; this.scare = 0; this.shutQ = []; this.wait = this.rng.int(40); this.navi.stop(); this.round = this.g.S.round; this.t = 0; this.bad.clear(); this.team.claimed.delete(this.id); this.patience = this.rng.range(25, 70); }

  think(events: GameEvent[]): Command {
    const g = this.g, p = g.player(this.id); if (g.S.round !== this.round) this.reset();
    if (p.mode === 'caught' || g.S.phase === 'roundEnd' || g.S.phase === 'matchEnd') return { ...idle(p.yaw), seq: this.seq++ };
    this.t++; const x = this.sense.read(events); this.feel(x, p);
    let act: string | null = null, tool: HiderTool | undefined; const seek = g.S.phase === 'seek', dd = this.danger && this.t - this.danger.t < 240 ? dist(this.danger.pos, eyeOf(g, p).pos) : 9;
    const seen = x.seen[0];
    if (dist(p.pos, this.lastPos) > 0.04 || p.mode === 'hidden' || this.wait > 0) { this.stuck = 0; this.lastPos = { ...p.pos }; } else if (++this.stuck > 180) { this.stuck = 0; if (this.job) { this.bad.set(this.job.spot, this.t + 1500); this.job = null; } this.navi.stop(); this.state = 'choose'; }

    if (dist(p.pos, this.homeAt) > 0.15 || p.mode === 'hidden') { this.homeAt = { ...p.pos }; this.homeT = 0; } else if (++this.homeT > 420) { act = 'unstick'; this.homeT = 0; }
    if (this.stuck === 75) { const c = g.choices(p).find((q) => q.kind === 'close' && !g.L.spots.get(this.job?.spot ?? '')?.doors.includes(q.id)); if (c) act = c.act; }
    // caught in the open with the seeker in view
    if (seek && seen && p.mode !== 'hidden' && dist(seen.pos, p.pos) < 1.7 && this.state !== 'flee') { this.state = 'flee'; this.fleeT = 0; this.job = null; this.navi.stop(); this.team.claimed.delete(this.id); }

    if (this.wait > 0) this.wait--;
    else switch (this.state) {
      case 'choose': { const s = this.choose(p); if (s) { this.job = new SpotJob(g, this.navi, s, 'hide', { run: !seek || dd < 2, sneak: seek && dd >= 1 && dd < 2.2 && this.skill.wits > 0.5, limit: 28 }); this.team.claimed.set(this.id, s); this.state = 'going'; } else this.wait = 30; break; }
      case 'going': {
        const r = this.job!.tick(p, () => g.choices(p)); if (this.job!.act) act = this.job!.act;
        if (r === 'done') { this.team.used.set(this.job!.spot, g.S.round); this.shutQ = [...this.job!.g.L.spots.get(this.job!.spot)!.doors].filter((d) => !/door_leaf/.test(d)).reverse(); this.state = 'shutting'; this.wait = 6; }
        else if (r === 'failed') { this.bad.set(this.job!.spot, this.t + 2400); this.job = null; this.state = 'choose'; }
        else if (g.occupant(this.job!.spot) && g.occupant(this.job!.spot)!.id !== this.id) { this.job = null; this.state = 'choose'; }
        break;
      }
      case 'shutting': {
        const d = this.shutQ[0]; if (!d) { this.state = 'still'; this.idleT = 0; break; }
        if (g.door(d).p > 0 && g.door(d).target) { act = 'door:' + d; this.wait = 12; } else this.shutQ.shift(); break;
      }
      case 'still': {
        this.idleT += TICK; if (p.mode !== 'hidden') { this.state = 'choose'; break; }
        const s = g.L.spots.get(p.spot!)!; if (!seek) break;
        const ajar = s.container && s.doors.some((q) => g.door(q).target === 1); // somebody pulled my door open
        this.opened = ajar ? this.opened + 1 : 0;
        if (ajar && dd < 1.2 && this.opened > 12 + this.skill.react * 60) { act = 'exit'; this.state = 'leaving'; this.scare = 1; this.wait = 4; break; }
        if (ajar && dd >= 1.2) { this.shutQ = s.doors.filter((q) => g.door(q).target === 1); this.state = 'shutting'; break; }
        if (dd < 1.0) this.scare = Math.min(1, this.scare + TICK * 0.5);
        if (dd < 1.1 && this.t > this.toolT && p.tools.breath.cd <= 0 && this.rng.next() < this.skill.tools * 0.05) { tool = 'breath'; this.toolT = this.t + 120; }
        else if (dd > 0.7 && dd < 1.6 && this.t > this.toolT && p.tools.throw.uses > 0 && this.t % 60 === 0 && this.rng.next() < this.skill.tools * 0.12) { tool = 'throw'; this.toolT = this.t + 400; }
        const away = !this.danger || dd > 2.3 || this.t - this.danger.t > 420;
        if (this.t % 60 === 0 && away && ((this.scare > 0.7 && this.rng.next() < 0.03 + this.skill.wits * 0.05) || (this.idleT > this.patience && this.rng.next() < 0.012))) { act = 'exit'; this.state = 'leaving'; this.wait = 10; this.bad.set(p.spot!, this.t + 3600); }
        break;
      }
      case 'leaving': {
        if (p.mode === 'hidden') { if (this.t % 90 === 0) act = 'exit'; break; } if (p.mode === 'tween') break;
        this.scare = 0; this.patience = this.rng.range(40, 100); this.team.claimed.delete(this.id);
        const sh = g.choices(p).find((c) => c.kind === 'close' && this.g.L.spots.get(this.job?.spot ?? '')?.doors.includes(c.id)); if (sh && dd > 1.4 && this.skill.wits > 0.5) { act = sh.act; this.wait = 25; }
        this.job = null; this.state = 'choose'; break;
      }
      case 'flee': {
        this.fleeT++; const D = this.danger?.pos;
        if (!D || (this.t - this.danger!.t > 110 && dd > 1)) { this.state = 'choose'; this.navi.stop(); break; }
        if (!this.navi.busy || this.fleeT % 50 === 0) this.run(p, D); break;
      }
    }
    // small idle glances through the gap
    let yaw = p.yaw; if (p.mode === 'hidden') { const s = g.L.spots.get(p.spot!)!; const want = this.danger && dd < 2.5 ? dirYaw(sub(this.danger.pos, p.pos)) : dirYaw(s.peek?.dir ?? v3(-p.pos.x, 0, -p.pos.z)) + Math.sin(this.t * 0.012) * 0.7; yaw = p.yaw + clamp(wrap(want - p.yaw), -0.05, 0.05); }
    const c = toCommand(this.navi.drive(p, yaw), this.seq++); if (act) c.act = act; if (tool) { c.tool = tool; c.yaw = wrap(c.yaw + this.rng.range(1.2, 2.2) * (this.rng.next() < 0.5 ? -1 : 1)); c.pitch = 0.3; } if (this.state === 'flee') c.run = true;
    return c;
  }
  private feel(x: Percepts, _p: PlayerState) {
    if (x.seen[0]) this.danger = { pos: x.seen[0].pos, t: this.t };
    else for (const h of x.heard) if (!/throw|bell/.test(h.kind) && (!this.danger || this.t - this.danger.t > 20)) this.danger = { pos: h.pos, t: this.t };
    this.scare = Math.max(0, this.scare - TICK * 0.012);
  }
  private blocked(): Map<number, number> { const m = new Map<number, number>(); for (const [d, open] of this.sense.doors) if (open) { for (const n of this.nav.d.low[d] ?? []) m.set(n, 0.8); for (const n of this.nav.d.blocks[d] ?? []) m.set(n, 1e9); } if (this.danger && this.t - this.danger.t < 300) { const D = this.danger.pos; for (let i = 0; i < this.nav.n; i++) { const q = dist(this.nav.at(i), D); if (q < 1.1) m.set(i, (m.get(i) ?? 0) + (1.1 - q) * 6); } } return m; }
  private choose(p: PlayerState): string | null {
    const g = this.g, seek = g.S.phase === 'seek', f = this.nav.field(this.nav.nearest(p.pos), this.blocked()), ids: string[] = [], w: number[] = [], left = g.S.time;
    for (const s of g.L.spots.values()) {
      if (s.hall && !seek) continue; if ((this.bad.get(s.id) ?? 0) > this.t) continue;
      if ([...this.team.claimed].some(([id, q]) => id !== this.id && q === s.id)) continue;
      const c = Math.min(...this.nav.d.spots[s.id].map((a) => f[a.node])); if (c > 1e8) continue;
      if (!seek && c * 1.25 + 4 > left) continue; if (seek && c > 9) continue;
      let k = s.container ? 1 : 0.45; const u = this.team.used.get(s.id); if (u !== undefined) k *= g.S.round - u < 2 ? 0.12 : 0.4;
      if (seek) { k *= Math.exp(-c / 4); if (this.danger) k *= clamp(dist(toWorld(g.room.world[s.node], v3()), this.danger.pos) / 1.6, 0.05, 1.5); }
      else if (this.skill.wits > 0.6) k *= 0.6 + Math.min(1, c / 6) * 0.6;
      ids.push(s.id); w.push(k);
    }
    return ids.length ? ids[this.rng.weighted(w)] : null;
  }
  private run(p: PlayerState, D: V3) {
    const f = this.nav.field(this.nav.nearest(p.pos), this.blocked()); let b = -1, bs = -1e9;
    for (let k = 0; k < 60; k++) { const i = this.rng.int(this.nav.n), c = f[i]; if (c > 6 || this.nav.d.need[i] > 1) continue; const q = this.nav.at(i), s = dist(q, D) * 1.6 - c * 0.35 + (this.g.phys.sees({ ...q, y: q.y + 0.12 }, { ...D, y: D.y + 0.2 }) ? 0 : 0.9) + this.rng.next() * 0.3; if (s > bs) { bs = s; b = i; } }
    if (b >= 0) this.navi.goTo(p, [{ node: b, yaw: 0 }], { run: true, avoid: this.blocked() });
  }
}
