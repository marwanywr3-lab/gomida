/** Movement of one small body: walk, run, jump, duck, crawl, climb, mantle. Same code for people and computers. */
import type { Game } from './game.ts';
import type { Command, PlayerState } from './types.ts';
import { BODY, MOVE, NOISE, TICK, TOOLS } from './config.ts';
import { V3, add, clamp, dirYaw, dot, hlen, len, lerp3, mad, mul, norm, v3, wrap, yawDir, dist } from './math.ts';
import type { Hit, Posture } from './physics.ts';

const UP = v3(0, 1, 0), DOWN = v3(0, -1, 0);
const flat = (v: V3): V3 => norm({ x: v.x, y: 0, z: v.z });

/** look for a climbable face in direction `dir` (horizontal unit) */
export function wallProbe(g: Game, pos: V3, dir: V3, reach: number): { low: Hit | null; mid: Hit | null; top: Hit | null } {
  const h = BODY.h[1], side = v3(-dir.z, 0, dir.x);
  const at = (y: number): Hit | null => {
    let best: Hit | null = null;
    for (const s of [0, 0.022, -0.022]) {
      const r = g.phys.ray({ x: pos.x + side.x * s, y: pos.y + y, z: pos.z + side.z * s }, dir, reach);
      if (r && r.info.climb && Math.abs(r.n.y) < 0.75 && (!best || r.d < best.d)) best = r;
    }
    return best;
  };
  return { low: at(h * 0.12), mid: at(h * 0.55), top: at(h * 0.98) };
}

function stand(g: Game, p: PlayerState, want: Posture, m: V3) {
  if (want > p.posture) { p.posture = want; return; }
  while (p.posture > want) {
    const q = (p.posture - 1) as Posture, ahead = mad(p.pos, m, 0.05);
    if (g.phys.free(p.pos, q) && (len(m) < 0.1 || g.phys.cast(p.pos, q, norm(m), 0.05) === null || !g.phys.free(ahead, p.posture))) p.posture = q;
    else { // brushing a wall with the wider shape? shuffle a centimetre away from it and get up
      const r = g.phys.free(p.pos, q) ? null : g.phys.depenetrate(p.pos, q, 4);
      if (r && r.clear && dist(r.feet, p.pos) < 0.024) { p.pos = r.feet; p.posture = q; } else break;
    }
  }
}

function tryMantle(g: Game, p: PlayerState, n: V3): boolean {
  const P = g.phys, h = BODY.h[1];
  for (const q of [0, 1, 2] as Posture[]) for (const f of [0.055, 0.08, 0.11, 0.15, 0.2]) {
    const b = mad(p.pos, n, -f), r = P.ray({ x: b.x, y: p.pos.y + h + 0.1, z: b.z }, DOWN, h + 0.11);
    if (!r || r.n.y < 0.6) continue;
    const y = p.pos.y + h + 0.1 - r.d; if (y < p.pos.y - 0.005) continue;
    const c = { x: b.x, y: y + 0.005, z: b.z };
    if (!P.free(c, q)) { c.y += 0.02; if (!P.free(c, q)) continue; }
    const rise = c.y + 0.006 - p.pos.y;
    if (rise > 0 && P.cast(p.pos, 1, UP, rise)) continue;
    const top = { x: p.pos.x, y: Math.max(p.pos.y, c.y + 0.006), z: p.pos.z };
    if (P.cast(top, Math.max(1, q) as Posture, mul(n, -1), f)) continue;
    p.tween = { kind: 'mantle', a: p.pos, b: top, c, t: 0, dur: 0.16 + Math.max(0, rise) / 0.8 + f / 0.8, posture: q };
    p.mode = 'tween'; p.ride = r.info.openable; p.vel = v3();
    return true;
  }
  return false;
}

/** blocked from above while climbing: swing out around the edge of whatever sticks out */
function tryHang(g: Game, p: PlayerState, n: V3): boolean {
  const P = g.phys, up = 0.075;
  for (const sink of [0, 0.03, 0.06]) {
    const dn = sink ? P.cast(p.pos, 1, DOWN, sink) : null, base = { ...p.pos, y: p.pos.y - (dn ? Math.max(0, dn.d - 0.002) : sink) };
    for (let off = 0.02; off <= 0.44; off += 0.02) {
      if (P.cast(base, 1, n, off)) break;
      const o = mad(base, n, off), rise = p.pos.y - base.y + up;
      if (P.cast(o, 1, UP, rise + 0.02)) continue;
      const c = { ...o, y: o.y + rise };
      const w = wallProbe(g, c, mul(n, -1), BODY.r[1] + MOVE.climbReach);
      if (!w.top && !w.mid) continue;
      p.tween = { kind: 'hang', a: p.pos, b: o, c, t: 0, dur: 0.12 + off / 0.35 + rise / 0.4, posture: 1 };
      p.mode = 'tween'; p.vel = v3(); return true;
    }
  }
  return false;
}

export function stepCharacter(g: Game, p: PlayerState, cmd: Command): void {
  const P = g.phys, dt = TICK;
  p.handT += dt; p.catchT += dt; p.climbCd = Math.max(0, p.climbCd - dt);
  if (p.mode === 'caught') return;
  p.yaw = wrap(cmd.yaw); p.pitch = clamp(cmd.pitch, -1.45, 1.45);
  const jumpEdge = cmd.jump && !g.jumpHeld.get(p.id); g.jumpHeld.set(p.id, cmd.jump);
  if (p.mode === 'hidden') { if (jumpEdge) g.requestExit(p); return; }

  if (p.mode === 'tween') {
    const w = p.tween!; w.t += dt;
    const u = clamp(w.t / w.dur, 0, 1), l1 = dist(w.a, w.b), l2 = dist(w.b, w.c), k = l1 + l2 < 1e-5 ? 1 : l1 / (l1 + l2);
    p.pos = u < k ? lerp3(w.a, w.b, u / Math.max(k, 1e-5)) : lerp3(w.b, w.c, k > 0.9999 ? 1 : (u - k) / (1 - k));
    if (u >= 1) {
      p.tween = null; p.vel = v3(); p.pos = w.c;
      if (w.kind === 'enter') { g.settleHidden(p, w.spot!); return; }
      p.mode = w.kind === 'hang' ? 'climb' : 'air'; p.airT = 0; p.posture = w.posture; p.climbCd = w.kind === 'hang' ? 0 : 0.12;
      if (w.kind === 'exit') p.climbCd = 0.3;
      g.unwedge(p);
    }
    return;
  }

  const f = yawDir(p.yaw), r = v3(-f.z, 0, f.x);
  let m = add(mul(f, cmd.mz), mul(r, cmd.mx)); const ml = len(m); if (ml > 1) m = mul(m, 1 / ml);
  const boost = (p.role === 'seeker' ? MOVE.seekerBoost : 1) * ((p.tools.dash?.active ?? 0) > 0 ? TOOLS.dash.mult : 1);

  if (p.mode === 'climb') {
    const n = p.wall, w = wallProbe(g, p.pos, mul(n, -1), BODY.r[1] + MOVE.climbReach);
    p.posture = 1; p.face = dirYaw(mul(n, -1));
    if (jumpEdge) { // push off
      p.mode = 'air'; p.vel = add(mul(n, 0.75), v3(0, 1.25, 0)); p.climbCd = 0.3; p.ride = null; p.airT = 0; g.emit({ k: 'jump', id: p.id, pos: p.pos }); return;
    }
    const up = cmd.mz, any = w.mid ?? w.low ?? w.top;
    if (!any) {
      p.mode = 'air'; p.airT = 0; p.climbCd = 0.12; p.ride = null; p.vel = up > 0.1 ? add(mul(n, -0.6), v3(0, 0.55, 0)) : v3(); return;
    }
    p.ride = any.info.openable; const nn = flat(any.n);
    if (Math.abs(any.n.y) < 0.6) p.wall = norm(lerp3(n, nn, 0.25));
    if (up > 0.1 && !w.top && tryMantle(g, p, p.wall)) return;
    const side = v3(p.wall.z, 0, -p.wall.x), sp = MOVE.climb * boost;
    let d = v3(0, up * sp * dt, 0);
    d = mad(d, side, cmd.mx * MOVE.climbSide * boost * dt);
    d = mad(d, p.wall, -clamp(any.d - (BODY.r[1] + 0.007), -0.006, 0.006));
    const s = P.slide(p.pos, 1, d), rose = s.feet.y - p.pos.y;
    p.speed = len(d) / dt; p.pos = s.feet; p.vel = v3();
    p.stride += Math.abs(up) * sp * dt + Math.abs(cmd.mx) * MOVE.climbSide * dt;
    if (p.stride > 0.13) { p.stride = 0; g.noise(p.pos, NOISE.climb, 'climb', p.id); }
    if (up > 0.3 && rose < up * sp * dt * 0.25 && (tryMantle(g, p, p.wall) || tryHang(g, p, p.wall))) return;
    if (up < -0.1 && rose > up * sp * dt * 0.3) { const q = P.cast(p.pos, 1, DOWN, 0.02); if (q && q.n.y > 0.5) { p.mode = 'ground'; p.climbCd = 0.3; } }
    return;
  }

  // ---- on foot or in the air
  const onGround = p.mode === 'ground';
  const want = cmd.jump && onGround ? 0 : cmd.posture;
  stand(g, p, want as Posture, m);
  const top = (p.posture === 2 ? MOVE.prone : p.posture === 1 ? MOVE.crouch : cmd.run ? MOVE.run : MOVE.walk) * boost;
  const a = (onGround ? MOVE.accel : MOVE.airAccel) * dt;
  const tv = mul(m, top); let dv = { x: tv.x - p.vel.x, y: 0, z: tv.z - p.vel.z }; const dl = hlen(dv);
  if (onGround || ml > 0.05) { if (dl > a) dv = mul(dv, a / dl); p.vel = add(p.vel, dv); }
  if (ml > 0.1) { const t = dirYaw(m); p.face = wrap(p.face + clamp(wrap(t - p.face), -12 * dt, 12 * dt)); }

  if (onGround && jumpEdge && p.posture === 0) {
    p.vel.y = MOVE.jump; p.mode = 'air'; p.airT = 0; p.ride = null; g.emit({ k: 'jump', id: p.id, pos: p.pos });
  }
  // grab a face when jumping or falling into it
  if (p.mode === 'air' && ml > 0.3 && p.climbCd <= 0) {
    const w = wallProbe(g, p.pos, norm(m), BODY.r[0] + 0.05), hit = w.mid ?? w.top;
    if (hit && Math.abs(hit.n.y) < 0.6 && dot(norm(m), hit.n) < -0.4) {
      p.mode = 'climb'; p.wall = flat(hit.n); p.vel = v3(); p.posture = 1; p.ride = hit.info.openable; p.stride = 0; p.airT = 0;
      g.noise(p.pos, NOISE.climb, 'climb', p.id); return;
    }
  }

  if (onGround && p.mode === 'ground' && ml < 0.01 && hlen(p.vel) < 0.01 && p.posture === want && !g.doorsMoving) { p.speed = 0; return; } // at rest: nothing to solve
  const before = p.pos;
  const hd = v3(p.vel.x * dt, 0, p.vel.z * dt), hl = hlen(hd);
  if (hl > 1e-6) {
    let res = P.slide(p.pos, p.posture, hd); const got = Math.hypot(res.feet.x - p.pos.x, res.feet.z - p.pos.z);
    if (got < hl * 0.75 && res.hits.length && p.mode === 'ground') {
      // small step
      const u = P.cast(p.pos, p.posture, UP, MOVE.step), rise = Math.max(0, (u ? u.d : MOVE.step) - MOVE.skin);
      const hi = { ...p.pos, y: p.pos.y + rise }, s2 = P.slide(hi, p.posture, hd), g2 = Math.hypot(s2.feet.x - p.pos.x, s2.feet.z - p.pos.z);
      if (g2 > got + hl * 0.2) {
        const dn = P.cast(s2.feet, p.posture, DOWN, rise + 0.01);
        if (dn && dn.n.y > 0.5) res = { feet: { ...s2.feet, y: s2.feet.y - Math.max(0, dn.d - MOVE.skin) }, hits: [] };
      }
      // duck under things by itself
      if (res.hits.length && ml > 0.3 && p.posture < 2) {
        const dir = norm(m);
        for (let q = (p.posture + 1) as Posture; q <= 2; q = (q + 1) as Posture) if (P.free(p.pos, q) && !P.cast(p.pos, q, dir, 0.05)) { p.posture = q; break; }
      }
    }
    p.pos = res.feet;
    for (const h of res.hits) { const s = dot(p.vel, h.n); if (s < 0 && h.n.y < 0.5) { const y = p.vel.y; p.vel = mad(p.vel, flat(h.n), -dot(p.vel, flat(h.n))); p.vel.y = y; } }
  }
  if (p.mode === 'ground') {
    const q = P.cast(p.pos, p.posture, DOWN, 0.05);
    if (q && q.n.y > 0.5) { p.pos = { ...p.pos, y: p.pos.y - (q.d - MOVE.skin) }; p.ride = q.info.openable; p.vel.y = 0; p.airT = 0; }
    else if (q) { const s = P.slide(p.pos, p.posture, v3(0, -0.012, 0)); p.pos = s.feet; p.ride = null; if (p.airT++ > 25) { p.mode = 'air'; p.airT = 0; } }
    else { p.mode = 'air'; p.airT = 0; p.ride = null; p.vel.y = 0; }
  } else {
    p.airT += dt; p.vel.y = Math.max(-4, p.vel.y - MOVE.gravity * dt);
    const s = P.slide(p.pos, p.posture, v3(0, p.vel.y * dt, 0)); const vy = p.vel.y; p.pos = s.feet;
    if (vy < 0) {
      const q = P.cast(p.pos, p.posture, DOWN, 0.008);
      if (q && (q.n.y > 0.5 || p.airT > 1.2)) {
        p.mode = 'ground'; p.airT = 0; p.vel.y = 0; p.ride = q.info.openable;
        if (vy < -0.9) { g.noise(p.pos, NOISE.land * clamp(-vy / 2, 0.4, 1.3), 'land', p.id); g.emit({ k: 'land', id: p.id, pos: p.pos }); }
      }
    } else if (s.hits.some((h) => h.n.y < -0.5)) p.vel.y = 0;
  }
  p.speed = Math.hypot(p.pos.x - before.x, p.pos.z - before.z) / dt;
  if (p.mode === 'ground' && p.speed > 0.05) {
    p.stride += p.speed * dt;
    const gait = p.posture === 2 ? 0.16 : p.posture === 1 ? 0.12 : cmd.run ? 0.17 : 0.13;
    if (p.stride > gait) { p.stride = 0; const k = p.posture === 2 ? 'prone' : p.posture === 1 ? 'crouch' : cmd.run && p.speed > 0.65 ? 'run' : 'walk'; g.noise(p.pos, NOISE[k], k, p.id); }
  }
}
