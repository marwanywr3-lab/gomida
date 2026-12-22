/** One match (or the tutorial) on screen: takes Frames from the transport, draws them, plays them, sends Commands back. */
import * as THREE from 'three';
import type { Transport, Frame } from '../net/transport.ts';
import type { GameEvent, GameState, PlayerState, ToolId, Command } from '../sim/types.ts';
import { HIDER_TOOLS, SEEKER_TOOLS } from '../sim/types.ts';
import { BODY, REACH, TOOLS, MOVE } from '../sim/config.ts';
import { Layout, peekPos } from '../sim/layout.ts';
import { clamp, dirYaw, dist, V3, wrap, toWorld, v3 } from '../sim/math.ts';
import type { WorldView } from './view/world.ts';
import { Sock } from './view/sock.ts';
import type { Input } from './input.ts';
import type { Sound } from './audio.ts';
import type { Hud } from './ui/hud.ts';
import { settings } from './settings.ts';
import { t } from './ui/text.ts';
import type { Choice } from '../sim/game.ts';

const V = (p: V3) => new THREE.Vector3(p.x, p.y, p.z);
export class Session {
  S: GameState | null = null; private prev = new Map<string, V3>(); private cur = new Map<string, V3>(); socks = new Map<string, Sock>(); private round = -1; private seq = 1; private sent = false; private queue: { act?: string; tool?: ToolId }[] = []; private choices: Choice[] = [];
  private camDist = 0.5; private camY = 0; private pos = new THREE.Vector3(); private head = new THREE.Vector3(); private fx = new THREE.Group(); private prints: { m: THREE.Mesh; t: number }[] = []; private bells = new Map<string, THREE.Mesh>(); private thrown = new Map<string, THREE.Mesh>(); private puffs: { m: THREE.Mesh; t: number }[] = []; private torch: THREE.SpotLight; private ring: THREE.Mesh; private ringT = 9;
  private wasHidden = false; private stood = true; over = false; private lastTick = -1; private lastSec = -1; stats = { looked: 0, walked: 0, ran: 0, climbed: 0, opened: 0, hid: 0, shut: 0, left: 0 }; onEnd: (S: GameState) => void = () => {}; onRound: (S: GameState) => void = () => {}; private roundShown = 0; private printGeo = new THREE.CircleGeometry(0.014, 12).rotateX(-Math.PI / 2).scale(0.75, 1, 1.3); private printMat = new THREE.MeshBasicMaterial({ color: '#7ff0ff', transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }); private shake = 0;
  constructor(public tr: Transport, private L: Layout, private scene: THREE.Scene, private cam: THREE.PerspectiveCamera, private world: WorldView, private input: Input, private snd: Sound, private hud: Hud, private torchShadow: boolean, private softShadow = true) {
    this.torch = new THREE.SpotLight('#fff3d2', 0, TOOLS.flash.range * 1.7, TOOLS.flash.cone, 0.45, 1.6); this.torch.castShadow = torchShadow; if (torchShadow) { this.torch.shadow.mapSize.set(1024, 1024); this.torch.shadow.camera.near = 0.03; this.torch.shadow.bias = -0.002; } this.fx.add(this.torch, this.torch.target);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffcf5e', transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })); this.fx.add(this.ring); scene.add(this.fx);
    tr.onFrame((f) => this.frame(f));
  }
  get me(): PlayerState | null { return this.S?.players.find((p) => p.id === this.tr.me) ?? null; }
  close() { for (const s of this.socks.values()) { this.scene.remove(s.root); s.dispose(); } this.scene.remove(this.fx); this.tr.close(); this.world.setDoors(this.world.room.meta.openable.map((o) => ({ id: o.node, p: 0 }))); }

  // ---- what the player asked for
  press(k: 'e' | 'f' | 'catch') {
    const c = this.choices, me = this.me; if (!me) return; const grab = c.find((x) => x.kind === 'catch'), door = c.find((x) => x.kind === 'open' || x.kind === 'close'), main = c.find((x) => x.kind !== 'open' && x.kind !== 'close');
    const q = k === 'catch' ? grab : k === 'f' ? main : grab ?? door ?? main; if (q) { this.ask({ act: q.act }); this.buzz(12); } else if (k === 'catch' && me.role === 'seeker') this.ask({ act: 'catch' });
  }
  useTool(i: number) { const me = this.me; if (!me) return; const id = (me.role === 'seeker' ? SEEKER_TOOLS : HIDER_TOOLS)[i]; if (id) this.ask({ tool: id }); }
  unstick() { this.ask({ act: 'unstick' }); }
  private ask(x: { act?: string; tool?: ToolId }) { if (this.queue.length < 4) this.queue.push(x); }
  private buzz(ms: number | number[]) { if (settings.haptics && this.input.device === 'touch') try { navigator.vibrate?.(ms); } catch { /* not supported */ } }

  // ---- news from the game
  private frame(f: Frame) {
    const S = (this.S = f.state); this.choices = f.choices; if (S.round !== this.round) this.newRound(S);
    for (const p of S.players) { const c = this.cur.get(p.id); this.prev.set(p.id, c && dist(c, p.pos) < 0.5 ? c : p.pos); this.cur.set(p.id, { ...p.pos }); }
    for (const e of f.events) this.event(e, S); if (this.sent) { this.queue.shift(); this.sent = false; } this.seq++;
    this.world.setDoors(S.doors);
  }
  private newRound(S: GameState) {
    this.round = S.round; for (const s of this.socks.values()) { this.scene.remove(s.root); s.dispose(); } this.socks.clear(); this.prev.clear(); this.cur.clear(); for (const p of this.prints) this.fx.remove(p.m); this.prints = []; for (const m of [this.bells, this.thrown]) { for (const x of m.values()) this.fx.remove(x); m.clear(); }
    for (const p of S.players) { const s = new Sock(this.world.shared, p.color, p.role === 'seeker', this.softShadow ? 0.11 : 0.3); s.yaw = p.face; this.socks.set(p.id, s); this.scene.add(s.root); }
    const me = this.me!; this.input.yaw = me.yaw; this.input.pitch = -0.1; this.input.posture = 0; this.input.toolCount = me.role === 'seeker' ? 6 : 2; this.camDist = 0.3; this.hud.setRole(me.role); this.lastSec = -1; if (me.role === 'hider' && S.phase === 'hide' && S.time < 9e4) { this.hud.say(t('hideNow'), 2); this.snd.play('go'); }
  }
  private event(e: GameEvent, S: GameState) {
    const me = this.me!, s = this.snd;
    switch (e.k) {
      case 'noise': { if (/door|hide|search|bell/.test(e.kind) && e.kind !== 'throw') break; s.play(e.kind, { ...e.pos, y: e.pos.y + 0.03 }, e.by === me.id ? 0.6 : 1.25); if (e.kind === 'run' || e.kind === 'land') this.puff(e.pos); break; }
      case 'door': { const d = this.L.doors.get(e.id)!; if (e.by === '' && !e.open) break; s.play(d.kind === 'room' ? 'roomDoor' : d.kind === 'curtain' || d.kind === 'lid' ? 'cloth' : d.kind === 'drawer' || d.kind === 'window' ? (e.open ? 'drawerOpen' : 'drawerClose') : e.open ? 'doorOpen' : 'doorClose', e.pos, e.by === me.id ? 0.7 : 1.2); if (e.by === me.id) { if (e.open) this.stats.opened++; else if (me.spot) this.stats.shut++; } break; }
      case 'phase': if (e.phase === 'seek') { if (me.role === 'seeker') this.hud.say(t('seekNow'), 2); else this.hud.say(t('heComes'), 3); s.play('go'); this.buzz([30, 60, 30]); } else if (e.phase === 'roundEnd') { const r = S.results[S.results.length - 1], w = r.winner === me.role; s.play(w ? 'win' : 'lose'); this.hud.say(`${t(w ? 'win' : 'lose')}<br><small>${t(r.winner === 'seeker' ? 'why_caught' : 'why_time')}</small>`, 3.6); this.onRound(S); } else if (e.phase === 'matchEnd') { this.over = true; this.onEnd(S); } break;
      case 'caught': s.play('caught', e.pos); if (e.id === me.id) { this.hud.say(t('caughtYou'), 2); this.shake = 1; this.buzz([60, 40, 90]); } else if (S.phase === 'seek') this.hud.say(t('gotOne'), 1.6); break;
      case 'hide': s.play('hide', this.at(e.id)); if (e.id === me.id) { this.stats.hid++; this.buzz(20); } break;
      case 'exit': s.play('hide', this.at(e.id)); if (e.id === me.id) this.stats.left++; break;
      case 'searched': if (e.by === me.id && !e.found) this.hud.say(t('empty'), 0.9); break;
      case 'tool': if (e.by === me.id && !e.ok) { s.play('nope'); break; } if (e.tool === 'throw') break; if (e.tool === 'flash' || e.tool === 'dash' || (e.tool === 'bell' && e.by === me.id)) s.play(e.tool === 'bell' ? 'place' : e.tool, this.at(e.by)); else if (e.by === me.id) s.play(e.tool); if (e.by === me.id) this.buzz(15); break;
      case 'radar': if (e.by === me.id) { this.ringT = 0; if (e.dir !== null) this.hud.radar(e.dir); } break;
      case 'steth': if (e.by === me.id) { if (e.pos) { s.play('breathing', e.pos, 0.5 + e.strength); this.hud.ear(dirYaw({ x: e.pos.x - me.pos.x, y: 0, z: e.pos.z - me.pos.z }), e.strength); } } break;
      case 'powder': if (e.by === me.id) { if (!e.prints.length) this.hud.say(t('none'), 1.2); for (const f of e.prints) for (const side of [-1, 1]) { const m = new THREE.Mesh(this.printGeo, this.printMat); m.position.set(f.pos.x + Math.cos(f.yaw) * 0.018 * side, f.pos.y + 0.004, f.pos.z - Math.sin(f.yaw) * 0.018 * side - 0); m.rotation.y = f.yaw; this.fx.add(m); this.prints.push({ m, t: TOOLS.powder.show }); } } break;
      case 'bell': s.play('bell', e.pos); if (me.role === 'seeker') { this.hud.say(t('rang'), 1.6); this.hud.ear(dirYaw({ x: e.pos.x - me.pos.x, y: 0, z: e.pos.z - me.pos.z }), 1); } break;
      case 'jump': s.play('jump', e.pos, e.id === me.id ? 0.8 : 1); break;
    }
  }
  private at(id: string): V3 | null { return this.S?.players.find((p) => p.id === id)?.pos ?? null; }
  private puff(p: V3) { if (this.puffs.length > 14) return; const m = new THREE.Mesh(new THREE.SphereGeometry(0.012, 7, 5), new THREE.MeshBasicMaterial({ color: '#e9dcc4', transparent: true, opacity: 0.35, depthWrite: false })); m.position.set(p.x, p.y + 0.01, p.z); this.fx.add(m); this.puffs.push({ m, t: 0 }); }

  // ---- every drawn frame
  update(dt: number) {
    const inp = this.input, me0 = this.me, i = inp.read(dt); if (me0) {
      const c: Command = { seq: this.seq, mx: i.mx, mz: i.mz, yaw: inp.yaw, pitch: inp.pitch, run: i.run, jump: i.jump, posture: i.posture, ...this.queue[0] }; this.tr.send(c); this.sent = this.queue.length > 0;
    }
    const a = this.tr.advance(dt); const S = this.S, me = this.me; if (!S || !me) return;
    for (const p of S.players) { const q = this.socks.get(p.id); if (!q) continue; const u = this.prev.get(p.id)!, v = this.cur.get(p.id)!; this.pos.set(u.x + (v.x - u.x) * a, u.y + (v.y - u.y) * a, u.z + (v.z - u.z) * a); q.update(p, this.pos, dt); if (p.id === me.id) this.head.copy(this.pos); q.root.visible = true; }
    this.camera(me, dt); this.effects(S, me, dt);
    this.stats.looked = inp.looked; if (me.mode === 'ground' && me.speed > 0.1) this.stats.walked += dt; if (me.speed > 0.7 && me.mode === 'ground') this.stats.ran += dt; if (me.mode === 'climb') this.stats.climbed += dt;
    if (me.mode === 'hidden' || me.mode === 'caught') inp.posture = 0;
    const sec = Math.ceil(S.time); if (sec !== this.lastSec) { this.lastSec = sec; if (S.phase === 'hide' ? sec <= 5 && sec > 0 : S.phase === 'seek' && sec <= 10 && sec > 0) this.snd.play('tick', null, 1.6); }
    const grab = this.choices.find((x) => x.kind === 'catch'), door = this.choices.find((x) => x.kind === 'open' || x.kind === 'close'), main = this.choices.find((x) => x.kind !== 'open' && x.kind !== 'close' && x.kind !== 'catch');
    const free = S.phase !== 'roundEnd' && me.mode !== 'caught'; this.hud.update(S, me, free ? grab ?? door ?? null : null, free ? main ?? null : null, inp.yaw, dt, this.input.posture);
    // heartbeat grows as the seeker gets near
    let h = 0; if (me.role === 'hider' && S.phase === 'seek' && me.mode !== 'caught') for (const p of S.players) if (p.role === 'seeker') h = Math.max(h, clamp(1 - (dist(p.pos, me.pos) - 0.25) / 1.7, 0, 1)); this.hud.heart(h, this.snd.heart(h));
  }
  private camera(me: PlayerState, dt: number) {
    const c = this.cam, P = this.world.phys, inp = this.input, hid = me.mode === 'hidden', s = hid ? this.L.spots.get(me.spot!)! : null, sock = this.socks.get(me.id)!;
    if (hid && !this.wasHidden) { const d = s!.peek?.dir ?? v3(-me.pos.x, 0, -me.pos.z); inp.yaw = dirYaw(d); inp.pitch = 0; } if (hid !== this.wasHidden) { this.wasHidden = hid; this.camDist = 0.12; this.hud.slit(hid, !!s?.container); }
    if (hid) { // look out through a narrow gap at the front of the furniture
      const base = s!.peek ? dirYaw(s!.peek.dir) : null; if (base !== null && s!.container) { inp.yaw = wrap(base + clamp(wrap(inp.yaw - base), -1.15, 1.15)); inp.pitch = clamp(inp.pitch, -0.75, 0.6); }
      const e = s!.peek && s!.container ? peekPos(this.world.room, s!) : { ...me.pos, y: me.pos.y + BODY.h[me.posture] * 0.75 }; c.position.set(e.x, e.y + Math.sin(performance.now() * 0.0016) * 0.0015, e.z); c.rotation.set(inp.pitch, inp.yaw, 0, 'YXZ'); sock.root.visible = false; this.fov(66, dt); this.snd.listener(e, { x: -Math.sin(inp.yaw), y: 0, z: -Math.cos(inp.yaw) }); return;
    }
    const h = me.mode === 'climb' ? 0.17 : [0.2, 0.135, 0.075][me.posture]; this.camY += (h - this.camY) * (1 - Math.exp(-dt * 12)); const o = { x: this.head.x, y: this.head.y + this.camY, z: this.head.z };
    const up = Math.min(0.055, Math.max(0, P.ball(o, { x: 0, y: 1, z: 0 }, 0.055, 0.02) - 0.004)); o.y += up;
    const cp = Math.cos(inp.pitch), b = { x: Math.sin(inp.yaw) * cp, y: -Math.sin(inp.pitch), z: Math.cos(inp.yaw) * cp }; const want = me.mode === 'climb' ? 0.62 : 0.52, hit = P.ball(o, b, want, 0.03), d = Math.max(0.0, hit - 0.004);
    this.camDist = d < this.camDist ? d : this.camDist + (d - this.camDist) * (1 - Math.exp(-dt * 6)); const j = this.shake > 0 ? this.shake * 0.012 : 0; this.shake = Math.max(0, this.shake - dt * 2);
    c.position.set(o.x + b.x * this.camDist + (Math.random() - 0.5) * j, o.y + b.y * this.camDist + (Math.random() - 0.5) * j, o.z + b.z * this.camDist); c.rotation.set(inp.pitch, inp.yaw, 0, 'YXZ'); sock.root.visible = this.camDist > 0.13; this.fov((me.tools.dash?.active ?? 0) > 0 ? 80 : me.speed > MOVE.run * 0.8 ? 69 : 63, dt);
    this.snd.listener(c.position, { x: -b.x, y: -b.y, z: -b.z });
  }
  private fov(f: number, dt: number) { if (Math.abs(this.cam.fov - f) > 0.05) { this.cam.fov += (f - this.cam.fov) * (1 - Math.exp(-dt * 7)); this.cam.updateProjectionMatrix(); } }
  private effects(S: GameState, me: PlayerState, dt: number) {
    const k = S.players.find((p) => p.role === 'seeker'), sock = k && this.socks.get(k.id); let on = false;
    if (k && sock && k.tools.flash.active && !(S.phase === 'hide')) { on = true; const mine = k.id === me.id, yaw = mine ? this.input.yaw : k.yaw, pit = mine ? this.input.pitch : -0.12, h = [0.19, 0.125, 0.06][k.posture], p = sock.root.position; const f = v3(-Math.sin(yaw) * Math.cos(pit), Math.sin(pit), -Math.cos(yaw) * Math.cos(pit)); this.torch.position.set(p.x + f.x * 0.055, p.y + h, p.z + f.z * 0.055); this.torch.target.position.set(p.x + f.x * 2, p.y + h + f.y * 2, p.z + f.z * 2); }
    this.torch.intensity = on ? 3.4 : 0;
    this.ringT += dt; if (this.ringT < 1.3 && k) { const r = this.ringT * 2.6; this.ring.scale.setScalar(Math.max(0.01, r)); this.ring.position.copy(this.socks.get(k.id)!.root.position).y += 0.05; (this.ring.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - this.ringT / 1.3); } else (this.ring.material as THREE.MeshBasicMaterial).opacity = 0;
    this.prints = this.prints.filter((p) => { p.t -= dt; if (p.t <= 0) { this.fx.remove(p.m); return false; } p.m.scale.setScalar(Math.min(1, p.t * 0.8)); return true; });
    this.puffs = this.puffs.filter((p) => { p.t += dt; if (p.t > 0.4) { this.fx.remove(p.m); p.m.geometry.dispose(); (p.m.material as THREE.Material).dispose(); return false; } p.m.scale.setScalar(1 + p.t * 5); p.m.position.y += dt * 0.05; (p.m.material as THREE.MeshBasicMaterial).opacity = 0.35 * (1 - p.t / 0.4); return true; });
    for (const b of S.bells) { let m = this.bells.get(b.id); if (!m) { m = new THREE.Mesh(new THREE.LatheGeometry([[0, 0.034], [0.006, 0.033], [0.011, 0.026], [0.013, 0.012], [0.02, 0.003], [0.02, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 18), new THREE.MeshStandardMaterial({ color: '#f0b02f', metalness: 0.6, roughness: 0.3, emissive: '#6a4400' })); m.castShadow = true; this.fx.add(m); this.bells.set(b.id, m); } m.position.copy(V(b.pos)); m.rotation.z = b.ready < 0.2 ? Math.sin(performance.now() * 0.05) * 0.4 : 0; m.visible = true; }
    for (const o of S.thrown) { let m = this.thrown.get(o.id); if (!m) { m = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.005, 16), new THREE.MeshStandardMaterial({ color: '#e2502f', roughness: 0.4, emissive: '#501505' })); this.fx.add(m); this.thrown.set(o.id, m); } m.position.copy(V(o.pos)); if (o.live) m.rotation.set(o.t * 14, o.t * 9, 0); }
    for (const [id, m] of this.thrown) if (!S.thrown.some((o) => o.id === id)) { this.fx.remove(m); this.thrown.delete(id); }
  }
}
export { REACH, toWorld };
