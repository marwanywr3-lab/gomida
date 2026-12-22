/**
 * The authoritative match. No DOM, no renderer, fixed 60 Hz step: the same file runs in a browser tab or on a server.
 */
import { Phys, Posture } from './physics.ts';
import { Room, meshBox } from './room.ts';
import { buildLayout, doorDistance, Layout, spotDistance, spotPose, spotRim, peekPos, SpotInfo, DoorInfo } from './layout.ts';
import { BODY, DEFAULT_RULES, NOISE, REACH, Rules, TICK, TOOLS } from './config.ts';
import { Command, GameEvent, GameState, idle, OpenState, PlayerState, Role, ToolId, ToolState, SEEKER_TOOLS, HIDER_TOOLS } from './types.ts';
import { V3, add, arr, clamp, compose, dist, dot, mad, mul, norm, qconj, qmul, qrot, sub, toLocal, toWorld, v3, yawDir, hdist, wrap } from './math.ts';
import { Rng } from './rng.ts';
import { stepCharacter } from './character.ts';

export interface PlayerSetup { id: string; name: string; color: number; role: Role; ai: boolean }
export interface GameOptions { seed: number; rules?: Partial<Rules>; players: PlayerSetup[]; sandbox?: boolean }
export interface Choice { act: string; kind: 'open' | 'close' | 'hide' | 'search' | 'catch' | 'exit'; id: string; score: number; at: V3 }

export class Game {
  phys: Phys; L: Layout; rules: Rules; rng: Rng; S: GameState; events: GameEvent[] = [];
  cmds = new Map<string, Command>(); done = new Map<string, number>(); jumpHeld = new Map<string, boolean>();
  wantExit = new Map<string, number>(); wedged = new Map<string, number>();
  doorsMoving = false; private lastPos = new Map<string, V3>();
  private hallFrame; private hallBox; private seq = 0;

  constructor(public room: Room, public opt: GameOptions) {
    for (const o of room.meta.openable) room.pose(o.clip, 0);
    this.phys = new Phys(room); this.L = buildLayout(room, this.phys);
    this.rules = { ...DEFAULT_RULES, ...opt.rules }; this.rng = new Rng(opt.seed);
    const hi = room.idx('hall_floor_and_walls'); this.hallFrame = room.world[hi]; this.hallBox = meshBox(room.meshOf(hi, null)!);
    this.S = { tick: 0, phase: 'hide', time: 0, round: 0, rng: 0, players: [], doors: [], prints: [], bells: [], thrown: [], wins: { hider: 0, seeker: 0 }, results: [], nextId: 1 };
    this.startRound(1);
  }
  dispose() { this.phys.dispose(); }

  // ---------------------------------------------------------------- set-up
  startRound(n: number) {
    const S = this.S; S.round = n; S.prints = []; S.bells = []; S.thrown = [];
    S.doors = [...this.L.doors.keys()].map((id) => ({ id, p: 0, target: 0, blocked: 0 }));
    for (const d of S.doors) this.pose(d);
    this.phys.sync();
    const hs = this.room.meta.spawn_points.filter((s) => s.node.startsWith('spawn_player')), ss = this.room.meta.spawn_points.find((s) => s.node.includes('seeker'))!;
    let hi = this.rng.int(hs.length);
    S.players = this.opt.players.map((p) => {
      const sp = p.role === 'seeker' ? ss : hs[hi++ % hs.length]; let pos = arr(sp.position);
      if (p.role === 'hider') { const k = hi - 1; pos = add(pos, v3(((k >> 1) % 2) * 0.12, 0, (k % 2) * 0.06)); }
      const tools: Record<string, ToolState> = {};
      for (const t of p.role === 'seeker' ? SEEKER_TOOLS : HIDER_TOOLS) tools[t] = { cd: 0, uses: t === 'powder' ? TOOLS.powder.uses : t === 'bell' ? TOOLS.bell.uses : t === 'throw' ? TOOLS.throw.uses : -1, active: 0, charge: 1 };
      return { ...p, pos, vel: v3(), yaw: sp.yaw, pitch: 0, face: sp.yaw, posture: 0, mode: 'air', wall: v3(0, 0, 1), ride: null, airT: 0, climbCd: 0, tween: null, spot: null, entry: null, searching: null, handT: 9, catchT: 9, stride: 0, safe: pos, speed: 0, tools } as PlayerState;
    });
    for (const p of S.players) this.cmds.set(p.id, { ...idle(p.yaw), seq: ++this.seq });
    this.wantExit.clear(); this.wedged.clear(); this.jumpHeld.clear();
    this.setPhase('hide', this.opt.sandbox ? 1e6 : this.rules.hideTime);
  }
  private setPhase(ph: GameState['phase'], time: number) { this.S.phase = ph; this.S.time = time; this.emit({ k: 'phase', phase: ph }); }
  emit(e: GameEvent) { this.events.push(e); }
  noise(pos: V3, r: number, kind: string, by: string) { this.emit({ k: 'noise', pos: { ...pos }, r, kind, by }); }
  player(id: string): PlayerState { const p = this.S.players.find((x) => x.id === id); if (!p) throw new Error('no player ' + id); return p; }
  door(id: string): OpenState { return this.S.doors.find((d) => d.id === id)!; }
  command(id: string, c: Command) { this.cmds.set(id, c); }
  /** may this player act right now? The seeker waits blindfolded in the hall while the others hide. */
  canAct(p: PlayerState) { return p.mode !== 'caught' && !(p.role === 'seeker' && this.S.phase === 'hide' && !this.opt.sandbox) && this.S.phase !== 'matchEnd'; }

  private pose(d: OpenState) { const i = this.L.doors.get(d.id)!; this.room.pose(i.clip, d.p); this.phys.applyPose(d.id); }

  // ---------------------------------------------------------------- step
  step(): GameEvent[] {
    const S = this.S; this.events = []; S.tick++; this.rng.s = this.rng.s >>> 0;
    if (S.phase === 'matchEnd') return this.events;
    if (!(this.opt.sandbox && S.phase === 'hide')) S.time = Math.max(0, S.time - TICK);
    if (S.time <= 0) {
      if (S.phase === 'hide') {
        this.setPhase('seek', this.rules.seekTime);
        const r = this.S.doors.find((d) => this.L.doors.get(d.id)!.kind === 'room')!;
        if (!r.target) { r.target = 1; const at = this.L.doors.get(r.id)!.meta; this.emit({ k: 'door', id: r.id, open: true, pos: arr(at.closed_position), by: '' }); }
      } else if (S.phase === 'seek') this.endRound('hider');
      else if (S.phase === 'roundEnd') { if (S.round >= this.rules.rounds) this.setPhase('matchEnd', 0); else this.startRound(S.round + 1); return this.events; }
    }
    this.doorsMoving = S.doors.some((d) => d.p !== d.target);
    if (this.doorsMoving) for (const d of S.doors) this.moveDoor(d);
    this.phys.sync();
    for (const p of S.players) {
      const c = this.canAct(p) ? this.cmds.get(p.id)! : { ...idle(p.yaw), seq: -1 };
      stepCharacter(this, p, c);
      if (p.mode === 'hidden') this.follow(p);
      if (c.seq > (this.done.get(p.id) ?? -1)) { this.done.set(p.id, c.seq); if (c.act) this.act(p, c.act); if (c.tool) this.useTool(p, c.tool); }
      this.tickTools(p); this.tickSearch(p); this.keepSafe(p); this.unstick(p, c); this.footprint(p);
      const w = this.wantExit.get(p.id); if (w !== undefined) { if (p.mode !== 'hidden' || w <= 0) this.wantExit.delete(p.id); else { this.wantExit.set(p.id, w - TICK); this.tryExit(p); } }
    }
    this.separate(); this.tickThings();
    S.prints = S.prints.filter((f) => S.tick * TICK - f.t < TOOLS.powder.memory);
    S.rng = this.rng.s;
    return this.events;
  }

  private endRound(w: Role) {
    this.S.wins[w]++; this.S.results.push({ winner: w, caught: this.S.players.filter((p) => p.mode === 'caught').map((p) => p.id), time: this.rules.seekTime - this.S.time });
    this.setPhase('roundEnd', 4);
  }

  // ---------------------------------------------------------------- doors and drawers
  private moveDoor(d: OpenState) {
    if (d.p === d.target) return;
    const info = this.L.doors.get(d.id)!, S = this.S, was = d.p;
    // Shutting a container on somebody standing in it tucks them into its hiding place instead of crushing them.
    if (d.target === 0) for (const s of this.L.spots.values()) if (s.container && s.doors.includes(d.id)) for (const p of S.players) {
      if (p.mode === 'hidden' || p.mode === 'caught' || p.tween) continue;
      if (spotDistance(this.room, s, this.phys.centre(p.pos, p.posture)).d < 0.03) { if (!this.occupant(s.id) && p.role === 'hider') this.enter(p, s); else { d.target = 1; return; } }
    }
    const before = this.room.world[info.node];
    d.p = clamp(d.p + (d.target ? 1 : -1) * TICK / info.dur, 0, 1);
    const saved = S.players.map((p) => ({ p, pos: p.pos, face: p.face, tween: p.tween }));
    this.pose(d); this.phys.sync();
    const after = this.room.world[info.node], dq = qmul(after.q, qconj(before.q));
    let jam = false;
    for (const p of S.players) {
      if (p.mode === 'hidden' || p.mode === 'caught') continue;
      if (p.ride === d.id) {
        const mv = (v: V3) => toWorld(after, toLocal(before, v)); const np = mv(p.pos);
        if (p.tween) p.tween = { ...p.tween, a: mv(p.tween.a), b: mv(p.tween.b), c: mv(p.tween.c) };
        p.pos = np; if (p.mode === 'climb') { const w = qrot(dq, p.wall); p.wall = Math.abs(w.y) < 0.9 ? norm(v3(w.x, 0, w.z)) : p.wall; }
        const f = qrot(dq, yawDir(p.face)); p.face = Math.atan2(-f.x, -f.z);
      }
      if (p.tween) continue;
      if (!this.phys.free(p.pos, p.posture, 0.002)) {
        const sh = toWorld(after, toLocal(before, p.pos)); // first try simply being pushed along
        if (dist(sh, p.pos) < 0.05 && this.phys.free(sh, p.posture, 0.001) && this.inBounds(sh)) { p.pos = sh; continue; }
        const r = this.phys.depenetrate(p.pos, p.posture);
        if (r.clear && dist(r.feet, p.pos) < 0.12) p.pos = r.feet; else jam = true;
      }
    }
    if (jam) { // somebody is in the way: hold, and swing back if it stays blocked
      d.p = was; this.pose(d); this.phys.sync();
      for (const s of saved) { s.p.pos = s.pos; s.p.face = s.face; s.p.tween = s.tween; }
      if (++d.blocked > 18) { d.blocked = 0; d.target = d.target ? 0 : 1; }
    } else if (d.blocked > 0) d.blocked -= 0.25;
    if (d.p === d.target && !d.target) this.emit({ k: 'door', id: d.id, open: false, pos: doorDistance(this.room, info, v3()).q, by: '' });
  }
  toggle(p: PlayerState, id: string): boolean {
    const d = this.door(id), i = this.L.doors.get(id)!; if (!d) return false;
    if (i.kind === 'room' && this.S.phase === 'hide' && !this.opt.sandbox) return false;
    d.target = d.target ? 0 : 1; d.blocked = 0; p.handT = 0;
    const at = doorDistance(this.room, i, this.phys.centre(p.pos, p.posture)).q;
    this.noise(at, NOISE.door, 'door', p.id); this.emit({ k: 'door', id, open: !!d.target, pos: at, by: p.id });
    return true;
  }

  // ---------------------------------------------------------------- hiding
  occupant(spot: string): PlayerState | undefined { return this.S.players.find((p) => p.spot === spot && p.mode !== 'caught'); }
  isOpen(s: SpotInfo): boolean { return s.doors.every((d) => this.door(d).p > 0.75); }
  /** can this body get into (or search) a hiding place from where it is? */
  spotInReach(p: PlayerState, s: SpotInfo, slack = 0): { d: number; q: V3 } | null {
    const c = this.phys.centre(p.pos, p.posture), r = spotDistance(this.room, s, c);
    if (r.d > REACH.spot + slack) return null;
    const open = this.isOpen(s);
    if (!open && (s.container || r.d > 0.02)) return null;
    if (s.topEntry && p.pos.y + BODY.h[0] < spotRim(this.room, this.L, s) - 0.05 - slack) return null;
    if (r.d > 0.03 && !this.phys.sees(c, mad(r.q, norm(sub(c, r.q)), 0.01), (i) => s.owners.has(i.node) || (i.openable !== null && s.doors.includes(i.openable)) || /curtain|clothes|robe/.test(i.node))) return null;
    return r;
  }
  enter(p: PlayerState, s: SpotInfo) {
    const t = spotPose(this.room, s), up = Math.max(p.pos.y, t.pos.y, s.topEntry ? spotRim(this.room, this.L, s) + 0.01 : 0);
    p.entry = p.pos; p.spot = s.id; p.mode = 'tween'; p.vel = v3(); p.face = t.yaw; p.searching = null;
    p.tween = { kind: 'enter', a: p.pos, b: { x: (p.pos.x + t.pos.x) / 2, y: up, z: (p.pos.z + t.pos.z) / 2 }, c: t.pos, t: 0, dur: 0.42, spot: s.id, posture: s.posture };
    this.noise(p.pos, NOISE.hide, 'hide', p.id); this.emit({ k: 'hide', id: p.id, spot: s.id });
  }
  settleHidden(p: PlayerState, spot: string) { p.mode = 'hidden'; p.spot = spot; p.posture = this.L.spots.get(spot)!.posture; p.ride = null; this.follow(p); }
  private follow(p: PlayerState) { const t = spotPose(this.room, this.L.spots.get(p.spot!)!); p.pos = t.pos; p.vel = v3(); p.speed = 0; }
  requestExit(p: PlayerState) {
    if (p.mode !== 'hidden') return; const s = this.L.spots.get(p.spot!)!;
    if (s.container) for (const d of s.doors) if (!this.door(d).target) this.toggle(p, d);
    this.wantExit.set(p.id, 3); this.tryExit(p);
  }
  private tryExit(p: PlayerState) {
    const s = this.L.spots.get(p.spot!)!; if (s.container && !this.isOpen(s)) return;
    const c = toWorld(this.room.world[s.node], v3()), cands: V3[] = [];
    if (p.entry) cands.push(p.entry, mad(p.entry, v3(0, 1, 0), 0.03));
    const dirs: V3[] = [];
    if (s.doors.length) { const m = this.L.doors.get(s.doors[0])!.meta; if (m.motion === 'slide') dirs.push(arr(m.axis)); }
    if (s.peek) dirs.push(s.peek.dir);
    for (let i = 0; i < 8; i++) dirs.push(yawDir(i * Math.PI / 4));
    const rim = s.topEntry ? spotRim(this.room, this.L, s) + 0.02 : p.pos.y + 0.01;
    for (const y of [rim, rim + 0.1, 0.02]) for (const r of [0.15, 0.3, 0.45, 0.6, 0.8, 1]) for (const d of dirs) cands.push({ x: c.x + d.x * r, y, z: c.z + d.z * r });
    for (const e of cands) for (const q of [0, 1, 2] as Posture[]) if (this.inBounds(e) && this.phys.free(e, q, 0.001)) {
      const inSpot = spotDistance(this.room, s, this.phys.centre(e, q)).d < 0.02; if (inSpot && s.container) continue;
      p.tween = { kind: 'exit', a: p.pos, b: { x: (p.pos.x + e.x) / 2, y: Math.max(e.y, rim), z: (p.pos.z + e.z) / 2 }, c: e, t: 0, dur: 0.4, posture: q };
      this.emit({ k: 'exit', id: p.id, spot: s.id }); this.noise(p.pos, NOISE.hide, 'hide', p.id);
      p.mode = 'tween'; p.spot = null; p.ride = null; this.wantExit.delete(p.id); return;
    }
  }

  // ---------------------------------------------------------------- requests
  /** everything this player could do right now, best first; the UI and the computer players both read this */
  choices(p: PlayerState, slack = 0): Choice[] {
    const out: Choice[] = []; if (p.mode === 'caught' || (p.mode === 'tween')) return out;
    const c = this.phys.centre(p.pos, p.posture), cp = Math.cos(p.pitch), yd = yawDir(p.yaw), look = v3(yd.x * cp, Math.sin(p.pitch), yd.z * cp);
    const aim = (q: V3, d: number) => d + 0.14 * (1 - dot(look, norm(sub(q, c))));
    if (p.mode === 'hidden') {
      const s = this.L.spots.get(p.spot!)!; out.push({ act: 'exit', kind: 'exit', id: s.id, score: 0, at: c });
      for (const d of s.doors) if (!/door_leaf/.test(d)) out.push({ act: 'door:' + d, kind: this.door(d).target ? 'close' : 'open', id: d, score: 1, at: c });
      return out;
    }
    if (p.role === 'seeker') for (const h of this.S.players) if (h.role === 'hider' && this.canCatch(p, h)) out.push({ act: 'catch:' + h.id, kind: 'catch', id: h.id, score: -5, at: h.pos });
    for (const s of this.L.spots.values()) {
      const r = this.spotInReach(p, s, slack); if (!r) continue; const at = toWorld(this.room.world[s.node], v3());
      if (p.role === 'seeker') out.push({ act: 'search:' + s.id, kind: 'search', id: s.id, score: aim(at, r.d) - 0.05, at });
      else if (!this.occupant(s.id)) out.push({ act: 'hide:' + s.id, kind: 'hide', id: s.id, score: aim(at, r.d) - 0.05, at });
    }
    for (const d of this.L.doors.values()) {
      const r = doorDistance(this.room, d, c); if (r.d > REACH.door + slack) continue;
      if (d.kind === 'room' && this.S.phase === 'hide' && !this.opt.sandbox) continue;
      if (r.d > 0.05 && !this.phys.sees(c, mad(r.q, norm(sub(c, r.q)), 0.008), (i) => i.openable === d.id || d.owners.has(i.node))) continue;
      out.push({ act: 'door:' + d.id, kind: this.door(d.id).target ? 'close' : 'open', id: d.id, score: aim(r.q, r.d), at: r.q });
    }
    return out.sort((a, b) => a.score - b.score);
  }
  canCatch(p: PlayerState, h: PlayerState): boolean {
    if (h.mode === 'caught' || this.S.phase !== 'seek') return false;
    const a = this.phys.centre(p.pos, p.posture), b = this.phys.centre(h.pos, h.posture);
    if (h.spot) { const s = this.L.spots.get(h.spot)!; return h.mode === 'hidden' && dist(a, b) < 0.34 && (s.container ? this.isOpen(s) && !!this.spotInReach(p, s) : this.phys.sees(a, b) || (this.isOpen(s) && !!this.spotInReach(p, s))); }
    return dist(a, b) < REACH.catch && this.phys.sees(a, b);
  }
  private act(p: PlayerState, act: string) {
    if (act === 'exit') { this.requestExit(p); return; }
    if (act === 'unstick') { const a = this.home.get(p.id); if (a && a.t > 3 && p.mode !== 'hidden' && p.mode !== 'tween') this.rescue(p); return; } // same offer to people and computers: only after three seconds on one spot
    if (act === 'catch') p.catchT = 0; // a swing and a miss
    if (!this.choices(p, 0.04).some((c) => c.act === act)) return;
    const [k, id] = act.split(':');
    if (k === 'door') this.toggle(p, id);
    else if (k === 'hide') this.enter(p, this.L.spots.get(id)!);
    else if (k === 'search') { p.searching = { spot: id, t: 0 }; p.handT = 0; this.noise(p.pos, NOISE.search, 'search', p.id); }
    else if (k === 'catch') this.catchPlayer(p, this.player(id));
  }
  private catchPlayer(p: PlayerState, h: PlayerState) {
    p.catchT = 0; h.mode = 'caught'; h.tween = null; h.spot = null; h.vel = v3(); this.wantExit.delete(h.id);
    if (h.entry && !this.phys.free(h.pos, 2, 0.004)) h.pos = h.entry;
    this.emit({ k: 'caught', id: h.id, by: p.id, pos: h.pos });
    if (this.S.players.every((x) => x.role === 'seeker' || x.mode === 'caught')) this.endRound('seeker');
  }
  private tickSearch(p: PlayerState) {
    const w = p.searching; if (!w) return; const s = this.L.spots.get(w.spot)!;
    if (!this.spotInReach(p, s, 0.05)) { p.searching = null; return; }
    w.t += TICK; p.handT = Math.min(p.handT, 0.2);
    if (w.t >= REACH.search) { p.searching = null; const o = this.occupant(s.id); this.emit({ k: 'searched', by: p.id, spot: s.id, found: !!o }); if (o && this.S.phase === 'seek') this.catchPlayer(p, o); }
  }

  // ---------------------------------------------------------------- tools
  private useTool(p: PlayerState, id: ToolId) {
    const t = p.tools[id]; if (!t || !this.canAct(p)) return; const no = () => this.emit({ k: 'tool', by: p.id, tool: id, ok: false });
    if (id === 'flash') { if (t.active) t.active = 0; else if (t.charge > 0.05) t.active = 1; else return no(); this.emit({ k: 'tool', by: p.id, tool: id, ok: true }); return; }
    if (t.cd > 0 || t.uses === 0 || (p.role === 'seeker' && this.S.phase !== 'seek' && !this.opt.sandbox)) return no();
    if (t.uses > 0) t.uses--;
    this.emit({ k: 'tool', by: p.id, tool: id, ok: true });
    const hiders = this.S.players.filter((h) => h.role === 'hider' && h.mode !== 'caught');
    if (id === 'radar') {
      t.cd = TOOLS.radar.cd; let b: PlayerState | null = null; for (const h of hiders) if (!b || dist(h.pos, p.pos) < dist(b.pos, p.pos)) b = h;
      this.emit({ k: 'radar', by: p.id, dir: b ? wrap(Math.atan2(-(b.pos.x - p.pos.x), -(b.pos.z - p.pos.z)) + this.rng.range(-1, 1) * TOOLS.radar.noise) : null });
    } else if (id === 'steth') { t.cd = TOOLS.steth.cd; t.active = TOOLS.steth.dur; }
    else if (id === 'dash') { t.cd = TOOLS.dash.cd; t.active = TOOLS.dash.dur; }
    else if (id === 'powder') { t.cd = TOOLS.powder.cd; this.emit({ k: 'powder', by: p.id, prints: this.S.prints.filter((f) => dist(f.pos, p.pos) < TOOLS.powder.range) }); }
    else if (id === 'bell') { t.cd = TOOLS.bell.cd; this.S.bells.push({ id: 'bell' + this.S.nextId++, pos: { ...p.pos }, ready: 1 }); }
    else if (id === 'breath') { t.cd = TOOLS.breath.cd; t.active = TOOLS.breath.dur; }
    else if (id === 'throw') {
      t.cd = TOOLS.throw.cd; const cp = Math.cos(p.pitch + 0.35), f = yawDir(p.yaw), v = v3(f.x * cp, Math.sin(p.pitch + 0.35), f.z * cp);
      let o = { ...p.pos, y: p.pos.y + BODY.h[p.posture] * 0.8 }; const s = p.spot ? this.L.spots.get(p.spot) : null; if (s?.peek && s.container) o = peekPos(this.room, s);
      this.S.thrown.push({ id: 'thr' + this.S.nextId++, by: p.id, pos: o, vel: mul(v, TOOLS.throw.speed), live: true, t: 0 });
    }
  }
  private tickTools(p: PlayerState) {
    for (const [id, t] of Object.entries(p.tools)) {
      t.cd = Math.max(0, t.cd - TICK);
      if (id === 'flash') { if (t.active) { t.charge = Math.max(0, t.charge - TICK * TOOLS.flash.drain); if (t.charge <= 0) t.active = 0; } else t.charge = Math.min(1, t.charge + TICK * TOOLS.flash.charge); }
      else if (t.active > 0) t.active = Math.max(0, t.active - TICK);
    }
    const st = p.tools.steth;
    if (st && st.active > 0 && this.S.tick % 30 === 0) {
      const ear = this.phys.centre(p.pos, p.posture); let any = false;
      for (const h of this.S.players) if (h.role === 'hider' && h.mode !== 'caught') {
        const d = dist(ear, h.pos), quiet = h.tools.breath.active > 0 && h.speed < 0.05;
        if (d < TOOLS.steth.range && !quiet) { any = true; this.emit({ k: 'steth', by: p.id, pos: { ...h.pos }, strength: 1 - d / TOOLS.steth.range }); }
      }
      if (!any) this.emit({ k: 'steth', by: p.id, pos: null, strength: 0 });
    }
  }
  private tickThings() {
    const S = this.S;
    for (const b of S.bells) {
      if (b.ready < 1) { b.ready = Math.min(1, b.ready + TICK / TOOLS.bell.rearm); continue; }
      for (const h of S.players) if (h.role === 'hider' && h.mode !== 'caught' && h.mode !== 'hidden' && h.speed > 0.03 && dist(h.pos, b.pos) < TOOLS.bell.range) { b.ready = 0; this.emit({ k: 'bell', id: b.id, pos: b.pos }); this.noise(b.pos, NOISE.bell, 'bell', b.id); break; }
    }
    for (const t of S.thrown) {
      t.t += TICK; if (!t.live) continue; t.vel.y -= 7.5 * TICK; const l = Math.hypot(t.vel.x, t.vel.y, t.vel.z), d = mul(t.vel, 1 / l), h = this.phys.ray(t.pos, d, l * TICK + 0.012);
      if (h) { t.live = false; t.pos = mad(t.pos, d, Math.max(0, h.d - 0.012)); this.noise(t.pos, NOISE.throw, 'throw', t.id); } else t.pos = mad(t.pos, t.vel, TICK);
      if (t.t > 5) t.live = false;
    }
    S.thrown = S.thrown.filter((t) => t.t < 12);
  }
  private footprint(p: PlayerState) {
    if (p.role !== 'hider' || p.mode !== 'ground' || p.speed < 0.05) return;
    let last: { pos: V3 } | null = null; for (let i = this.S.prints.length - 1; i >= 0; i--) if (this.S.prints[i].by === p.id) { last = this.S.prints[i]; break; }
    if (!last || dist(last.pos, p.pos) > 0.075) this.S.prints.push({ by: p.id, pos: { ...p.pos }, yaw: p.face, t: this.S.tick * TICK });
  }

  // ---------------------------------------------------------------- safety net
  inBounds(p: V3): boolean {
    const r = this.room.meta.room_inner_size, m = 0.03;
    if (p.y < -0.05 || p.y > r.y) return false;
    if (Math.abs(p.x) < r.x / 2 + m && Math.abs(p.z) < r.z / 2 + m) return true;
    const l = toLocal(this.hallFrame, p), b = this.hallBox;
    return l.x > b.min.x - m && l.x < b.max.x + m && l.z > b.min.z - m && l.z < b.max.z + m;
  }
  unwedge(p: PlayerState) { if (!this.phys.free(p.pos, p.posture, 0.002)) { const r = this.phys.depenetrate(p.pos, p.posture); if (r.clear) p.pos = r.feet; } }
  rescue(p: PlayerState) {
    const spawns = this.room.meta.spawn_points.map((s) => arr(s.position)); spawns.sort((a, b) => hdist(a, p.pos) - hdist(b, p.pos));
    const at = [p.safe, ...spawns].find((s) => this.inBounds(s) && this.phys.free(s, 0, 0.001)) ?? spawns[0];
    p.pos = { ...at }; p.vel = v3(); p.mode = 'air'; p.posture = 0; p.tween = null; p.spot = null; p.ride = null; p.airT = 0; this.wedged.set(p.id, 0);
  }
  private keepSafe(p: PlayerState) {
    if (p.mode === 'hidden' || p.mode === 'caught') return;
    if (!this.inBounds(p.pos) || !Number.isFinite(p.pos.x + p.pos.y + p.pos.z)) { this.rescue(p); return; }
    if (p.mode === 'tween' || (this.lastPos.get(p.id) === p.pos && !this.doorsMoving && !this.wedged.get(p.id))) return;
    this.lastPos.set(p.id, p.pos);
    if (!this.phys.free(p.pos, p.posture, 0.003)) {
      const r = this.phys.depenetrate(p.pos, p.posture); if (r.clear) { p.pos = r.feet; this.wedged.set(p.id, 0); return; }
      const n = (this.wedged.get(p.id) ?? 0) + TICK; this.wedged.set(p.id, n);
      if (n > 0.6) { for (const q of [1, 2] as Posture[]) if (this.phys.free(p.pos, q, 0.003)) { p.posture = q; this.wedged.set(p.id, 0); return; } this.rescue(p); }
    } else { this.wedged.set(p.id, 0); if (p.mode === 'ground' && p.posture === 0 && !p.ride && this.S.tick % 15 === 0) p.safe = { ...p.pos }; }
  }
  private home = new Map<string, { p: V3; t: number }>();
  private idleAt = new Map<string, { p: V3; t: number }>();
  /** Last resort for everybody: pushing the stick for four seconds with every way out closed puts you back on your last good footing. */
  private unstick(p: PlayerState, c: Command) {
    const hm = this.home.get(p.id); if (!hm || dist(hm.p, p.pos) > 0.15 || p.searching) this.home.set(p.id, { p: { ...p.pos }, t: 0 }); else hm.t += TICK;
    const a = this.idleAt.get(p.id);
    if (p.mode === 'hidden' || p.mode === 'caught' || p.mode === 'tween' || p.searching || Math.hypot(c.mx, c.mz) < 0.3 || !a || dist(a.p, p.pos) > 0.07) { this.idleAt.set(p.id, { p: { ...p.pos }, t: 0 }); return; }
    a.t += TICK; if (a.t < 4) return; a.t = 0;
    const lift = [0, 0.03, 0.15].map((y) => ({ ...p.pos, y: p.pos.y + y })).filter((q, i) => i === 0 || !this.phys.cast(p.pos, 2, v3(0, 1, 0), q.y - p.pos.y));
    for (const o of lift) for (let i = 0; i < 12; i++) if (!this.phys.cast(o, 2, yawDir(i * Math.PI / 6), 0.12)) return;
    this.rescue(p);
  }
  /** players do not block each other, they just shuffle apart */
  private separate() {
    const P = this.S.players;
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
      const a = P[i], b = P[j]; if (a.mode !== 'ground' || b.mode !== 'ground' || Math.abs(a.pos.y - b.pos.y) > 0.2) continue;
      const d = hdist(a.pos, b.pos); if (d > 0.08 || d < 1e-5) continue; const n = mul(sub(b.pos, a.pos), 1 / d), k = (0.08 - d) * 0.15; n.y = 0;
      a.pos = this.phys.slide(a.pos, a.posture, mul(n, -k)).feet; b.pos = this.phys.slide(b.pos, b.posture, mul(n, k)).feet;
    }
  }

  // ---------------------------------------------------------------- JSON
  serialize(): string { return JSON.stringify({ v: 1, S: this.S, rules: this.rules, opt: this.opt, cmds: [...this.cmds], done: [...this.done], jump: [...this.jumpHeld], exit: [...this.wantExit], wedge: [...this.wedged], seq: this.seq }); }
  restore(json: string) {
    const o = JSON.parse(json); this.S = o.S; this.rules = o.rules; this.opt = o.opt; this.rng.s = o.S.rng; this.cmds = new Map(o.cmds); this.done = new Map(o.done); this.jumpHeld = new Map(o.jump); this.wantExit = new Map(o.exit); this.wedged = new Map(o.wedge); this.seq = o.seq;
    for (const d of this.S.doors) this.pose(d); this.phys.sync();
  }
}
export { compose, qmul };
export type { DoorInfo };
