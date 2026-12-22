/** Computer seeker: keeps a probability for every hiding place and lets the evidence move it around. */
import type { Game } from '../sim/game.ts';
import { Command, idle, SeekerTool } from '../sim/types.ts';
import { V3, dist, dirYaw, hdist, wrap, toWorld, v3, yawDir, dot, norm, sub, mad, clamp } from '../sim/math.ts';
import { TICK } from '../sim/config.ts';
import { Rng } from '../sim/rng.ts';
import { Nav } from './nav.ts';
import { Navigator, toCommand } from './navigator.ts';
import { SpotJob } from './tasks.ts';
import { Percepts, Seen, Senses, Skill, eyeOf } from './senses.ts';

export type SeekerState = 'count' | 'patrol' | 'investigate' | 'search' | 'chase' | 'lastSeen';
export class SeekerBrain {
  state: SeekerState = 'count'; navi: Navigator; sense: Senses; belief = new Map<string, number>(); searched = new Map<string, number>(); banned = new Map<string, number>();
  job: SpotJob | null = null; private seq = 1; private t = 0; private target: Seen | null = null; private lostT = 0; private lead: { pos: V3; s: number; t: number } | null = null; private leadT = 0;
  private lookT = 0; private lookYaw = 0; private lastPos: V3 = v3(); private stuck = 0; private hold = 0; private toolWait = 0; private round = 0; private steth = 0; private stethHit: V3 | null = null; private replanT = 0; private lastEvidence = 0; private homeAt = v3(); private homeT = 0; private cornerT = 0; private shut: string | null = null;
  log: string[] = [];
  constructor(public g: Game, public id: string, public nav: Nav, public skill: Skill, public rng: Rng) { this.navi = new Navigator(nav, g.phys); this.sense = new Senses(g, id, skill, () => rng.next()); this.reset(); }
  reset() {
    this.sense.reset(); this.belief.clear(); this.searched.clear(); this.banned.clear(); this.job = null; this.target = null; this.lead = null; this.state = 'count'; this.navi.stop(); this.round = this.g.S.round; this.lastEvidence = 0; this.t = 0; this.shut = null; this.hold = 0;
    for (const s of this.g.L.spots.values()) this.belief.set(s.id, (s.hall ? 0.25 : 1) * this.rng.range(0.6, 1.4));
  }
  private at(s: string): V3 { return toWorld(this.g.room.world[this.g.L.spots.get(s)!.node], v3()); }
  private bump(f: (s: string, p: V3) => number) { for (const [s, w] of this.belief) this.belief.set(s, clamp(w * f(s, this.at(s)), 0.01, 60)); }
  private setState(s: SeekerState) { if (s !== this.state) { this.state = s; this.log.push(`${this.g.S.time.toFixed(1)} ${s}`); if (this.log.length > 40) this.log.shift(); } }

  think(events: import('../sim/types.ts').GameEvent[]): Command {
    const g = this.g, p = g.player(this.id); if (g.S.round !== this.round) this.reset();
    this.sense.blind = g.S.phase === 'hide'; const x = this.sense.read(events);
    if (g.S.phase !== 'seek') { this.state = g.S.phase === 'hide' ? 'count' : this.state; return { ...idle(p.yaw), seq: this.seq++ }; }
    if (this.state === 'count') { this.setState('patrol'); this.hold = Math.round(this.skill.hesitate * 40); for (const d of g.L.doors.values()) if (d.kind === 'room') this.sense.doors.set(d.id, true); }
    this.t++; this.learn(x, p.pos);
    let tool: SeekerTool | undefined, act: string | null = null, yaw = p.yaw;

    // --- watchdog on top of the navigator's own
    if (dist(p.pos, this.lastPos) > 0.05 || p.searching || this.lookT > 0 || this.hold > 0) { this.lastPos = { ...p.pos }; this.stuck = 0; } else if (++this.stuck > 180) { this.stuck = 0; if (this.job) { this.banned.set(this.job.spot, this.t + 1500); this.job = null; } this.navi.stop(); this.lead = null; if (this.state !== 'chase') this.setState('patrol'); }

    const cs = this.t % 3 === 0 ? g.choices(p) : [], grab = cs.find((c) => c.kind === 'catch' && (this.sense.acc.get(c.id) ?? 0) > 0.35 + (1 - this.skill.wits) * 0.4);
    if (dist(p.pos, this.homeAt) > 0.15 || p.searching || this.lookT > 0) { this.homeAt = { ...p.pos }; this.homeT = 0; } else if (++this.homeT > 420) { act = 'unstick'; this.homeT = 0; }
    if (grab) act = grab.act;
    else if (this.stuck === 75) { const c = g.choices(p).find((q) => q.kind === 'close' && !g.L.spots.get(this.job?.spot ?? '')?.doors.includes(q.id)); if (c) act = c.act; } // something open is in the way

    // --- see somebody
    const best = x.seen.sort((a, b) => dist(a.pos, p.pos) - dist(b.pos, p.pos))[0];
    const cornering = !!(best && this.job && this.t < this.cornerT && dist(this.at(this.job.spot), best.pos) < 0.9);
    if (best && !cornering) { this.target = { ...best, pos: { ...best.pos } }; this.lostT = 0; if (this.state !== 'chase') { this.setState('chase'); this.job = null; this.navi.stop(); this.lookT = 0; this.hold = 0; } } else if (this.state === 'chase') { this.lostT++; if (this.target && this.lostT < 20) this.target.pos = mad(this.target.pos, this.target.vel, TICK); }

    if (this.hold > 0) { this.hold--; return { ...idle(p.yaw), seq: this.seq++, act: act ?? undefined }; }

    if (this.state === 'chase' && this.target) {
      const T = this.target.pos, d = dist(p.pos, T);
      const den = this.stuck > 50 ? [...g.L.spots.keys()].map((q) => ({ q, d: dist(this.at(q), T) })).sort((a, b) => a.d - b.d)[0] : null;
      if (den && den.d < 0.8 && this.t > this.cornerT + 120) { this.cornerT = this.t + 480; this.navi.stop(); this.job = new SpotJob(g, this.navi, den.q, 'search', { run: true, avoid: () => this.avoid(), limit: 9 }); this.setState('search'); }
      else if (this.lostT > 25) { this.setState('lastSeen'); this.navi.stop(); this.navi.goTo(p, [{ node: this.nav.nearest(T), yaw: 0 }], { run: true, avoid: this.avoid() }); const q = T; this.bump((_, s) => 1 + 9 * Math.exp(-((dist(s, q) / 0.6) ** 2))); this.lastEvidence = this.t; if (this.chance(0.8)) tool = this.want('powder'); }
      else {
        if (d > 0.5 && d < 2.2 && this.t % 30 === 0 && this.chance(0.7)) tool = this.want('dash');
        const level = Math.abs(T.y - p.pos.y) < 0.12;
        if (d < 0.5 && level && p.mode === 'ground' && this.stuck < 15) { this.navi.stop(); const yw = dirYaw(sub(T, p.pos)); return { seq: this.seq++, mx: 0, mz: 1, yaw: yw, pitch: 0, run: true, jump: false, posture: 0, act: act ?? undefined, tool }; }
        if (this.t > this.replanT || !this.navi.busy) { this.replanT = this.t + 24; this.navi.goTo(p, [{ node: this.nav.nearest(T), yaw: 0 }], { run: true, avoid: this.avoid() }); }
      }
    } else if (this.state === 'lastSeen') {
      if (!this.navi.busy) { if (this.lookT === 0) this.lookT = 1; if (this.lookT > 70) { this.lookT = 0; this.target = null; this.setState('patrol'); } }
    } else if (this.state === 'investigate') {
      if (!this.lead) this.setState('patrol');
      else if (!this.navi.busy) {
        if (this.lookT === 0) { this.lookT = 1; if (this.chance(0.6)) tool = this.want('powder'); }
        if (this.lookT > 60) { this.lookT = 0; const q = this.lead.pos; this.lead = null; this.setState('patrol'); this.job = this.pick(p, (s) => Math.exp(-((dist(this.at(s), q) / 0.7) ** 2)) + 0.03); this.setState('search'); }
      }
    }
    if ((this.state === 'patrol' || this.state === 'search') && !act) {
      if (this.lead && this.lead.s > 0.25 && !(this.job && dist(this.at(this.job.spot), this.lead.pos) < 0.5) && !p.searching && this.t > this.leadT) { // follow a sound
        this.leadT = this.t + 200; this.job = null; this.setState('investigate'); this.lookT = 0; this.navi.goTo(p, [{ node: this.nav.nearest(this.lead.pos), yaw: 0 }], { run: this.rng.next() < this.skill.run, avoid: this.avoid() });
      } else {
        if (this.shut) { const c = g.choices(p).find((q) => q.act === 'door:' + this.shut && q.kind === 'close'); if (c) { act = c.act; this.hold = 30; } this.shut = null; }
        else if (!this.job) { this.job = this.pick(p); this.setState('search'); }
        else {
          const near = dist(p.pos, this.at(this.job.spot)) < 0.95;
          if (near && this.steth === 0 && this.t % 30 === 0 && this.chance(0.5) && [...this.belief].filter(([s, w]) => w > 0.3 && dist(this.at(s), p.pos) < 1.2).length >= 3) { tool = this.want('steth'); if (tool) { this.steth = 95; this.stethHit = null; } }
          if (this.steth > 0) { this.steth--; if (this.steth === 0) this.job = this.pick(p); if (p.mode !== 'climb') return { ...idle(p.yaw), seq: this.seq++, tool }; }
          const r = this.job.tick(p, () => g.choices(p)); if (this.job.act) act = this.job.act;
          if (r === 'failed') { this.banned.set(this.job.spot, this.t + 1800); this.belief.set(this.job.spot, (this.belief.get(this.job.spot) ?? 1) * 0.5); this.job = null; }
        }
      }
    }
    // --- spare tools
    if (!tool && this.t % 45 === 0 && this.state !== 'chase') {
      const quiet = (this.t - this.lastEvidence) * TICK;
      if (quiet > 7 && this.chance(0.5)) tool = this.want('radar');
      else if (quiet > 14 && this.chance(0.25) && p.mode === 'ground' && !g.S.bells.some((b) => dist(b.pos, p.pos) < 0.8)) tool = this.want('bell');
      const fl = p.tools.flash, dark = this.job && ['hide_under', 'hide_ward', 'hide_corner', 'hide_behind', 'hide_hall'].some((k) => this.job!.spot.startsWith(k)) && dist(p.pos, this.at(this.job.spot)) < 1.4;
      if (!tool && fl.active && !dark) tool = 'flash'; else if (!tool && !fl.active && dark && fl.charge > 0.3 && this.chance(0.9)) tool = 'flash';
    }
    // --- eyes wander when standing
    if (this.lookT > 0) { this.lookT++; if (this.lookT % 20 === 2) this.lookYaw = wrap(p.yaw + this.rng.range(0.8, 2.2) * (this.rng.next() < 0.5 ? -1 : 1)); yaw = p.yaw + clamp(wrap(this.lookYaw - p.yaw), -0.16, 0.16); }
    const c = toCommand(this.navi.drive(p, yaw), this.seq++); if (act) c.act = act; if (tool) c.tool = tool;
    if (this.navi.busy && this.skill.wits > 0.5 && this.state === 'search' && !c.run) c.run = this.rng.s % 97 < 60 && this.skill.run > 0.5;
    return c;
  }
  private chance(p: number) { return this.rng.next() < p * this.skill.tools; }
  private want(t: SeekerTool): SeekerTool | undefined { const s = this.g.player(this.id).tools[t]; if (this.t < this.toolWait || s.cd > 0 || s.uses === 0) return undefined; this.toolWait = this.t + 40; return t; }
  private avoid(): Map<number, number> { const m = new Map<number, number>(); for (const [d, open] of this.sense.doors) if (open) { for (const n of this.nav.d.low[d] ?? []) m.set(n, 0.8); for (const n of this.nav.d.blocks[d] ?? []) m.set(n, 1e9); } return m; }

  private learn(x: Percepts, me: V3) {
    for (const h of x.heard) {
      const k = h.kind === 'throw' ? h.strength * (1.3 - this.skill.wits * 0.7) : h.strength;
      this.bump((_, s) => 1 + 3 * k * Math.exp(-((dist(s, h.pos) / 0.55) ** 2))); this.lastEvidence = this.t;
      if (h.kind === 'bell' || !this.lead || k > this.lead.s || this.t - this.lead.t > 120) this.lead = { pos: h.pos, s: h.kind === 'bell' ? 1 : k, t: this.t };
    }
    if (this.lead && this.t - this.lead.t > 600) this.lead = null;
    for (const d of x.doorChanged) { // a door is not how I last saw it: someone was here
      const mine = this.job?.opened.includes(d.id); if (mine) continue;
      for (const s of this.g.L.spots.values()) if (s.doors.includes(d.id) && this.g.L.doors.get(d.id)!.kind !== 'room') { this.belief.set(s.id, Math.min(60, (this.belief.get(s.id) ?? 1) * (1 + 4 * this.skill.wits) + this.skill.wits)); this.lastEvidence = this.t; }
    }
    for (const e of x.own) {
      if (e.k === 'radar' && e.dir !== null) { const dir = yawDir(e.dir); this.bump((_, s) => { const u = norm(v3(s.x - me.x, 0, s.z - me.z)), c = dot(u, dir); return hdist(s, me) < 0.3 ? 1.5 : c > 0.8 ? 1 + 3 * this.skill.wits : c > 0.4 ? 1 : 1 - 0.6 * this.skill.wits; }); this.lastEvidence = this.t; }
      if (e.k === 'steth') { if (e.pos) { const q = mad(e.pos, v3(this.rng.gauss(), this.rng.gauss() * 0.6, this.rng.gauss()), 0.16); this.stethHit = q; this.bump((_, s) => 1 + 2.5 * Math.exp(-((dist(s, q) / 0.35) ** 2))); this.lastEvidence = this.t; } else if (!this.stethHit) this.bump((_, s) => (dist(s, me) < 1.4 ? 1 - 0.3 * this.skill.wits : 1)); }
      if (e.k === 'powder' && e.prints.length) { const q = e.prints[e.prints.length - 1].pos; this.bump((_, s) => 1 + 7 * Math.exp(-((dist(s, q) / 0.45) ** 2))); this.lead = { pos: q, s: 0.9, t: this.t }; this.leadT = 0; this.lastEvidence = this.t; }
      if (e.k === 'searched') {
        this.searched.set(e.spot, this.t); this.belief.set(e.spot, 0.02); const o = this.job?.opened ?? []; this.job = null; this.hold = Math.round(this.skill.hesitate * 20 + 8);
        const dr = o[o.length - 1]; if (dr && this.rng.next() < 0.45) this.shut = dr; // sometimes tidy up behind
      }
    }
    if (this.t % 60 === 0) for (const [s, w] of this.belief) if (this.searched.has(s) && w < 0.35) this.belief.set(s, w + 0.006); // people move
    if (this.t % 25 === 0) { // a glance is enough for open places
      const me2 = this.g.player(this.id), eye = eyeOf(this.g, me2);
      for (const s of this.g.L.spots.values()) if (!s.container && (this.belief.get(s.id) ?? 0) > 0.1) { const q = this.at(s.id), d = dist(q, eye.pos), low = { ...q, y: q.y - s.meta.clear_size[1] / 2 + 0.08 }; if (d < 0.9 && dot(norm(sub(low, eye.pos)), eye.dir) > 0.5 && this.g.phys.sees(eye.pos, low)) this.belief.set(s.id, this.belief.get(s.id)! * 0.6); }
    }
  }
  /** choose where to look next: likely and close first, with some randomness so no two rounds go the same way */
  private pick(p: import('../sim/types.ts').PlayerState, bias?: (s: string) => number): SpotJob {
    const f = this.nav.field(this.nav.nearest(p.pos), this.avoid()), ids: string[] = [], w: number[] = [];
    for (const [s, b] of this.belief) {
      if ((this.banned.get(s) ?? 0) > this.t) continue; const c = Math.min(...this.nav.d.spots[s].map((a) => f[a.node])); if (c > 1e8) continue;
      ids.push(s); w.push(Math.pow(b * (bias ? bias(s) : 1) * Math.exp(-c / 3.2), 1.6 / this.skill.temp));
    }
    const s = ids.length ? ids[this.rng.weighted(w)] : [...this.belief.keys()][this.rng.int(28)];
    this.navi.stop();
    return new SpotJob(this.g, this.navi, s, 'search', { run: this.rng.next() < this.skill.run, avoid: () => this.avoid(), limit: 22 });
  }
}
