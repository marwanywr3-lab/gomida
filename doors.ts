import { newRoom } from './env.ts';
import { loadNav } from './spots.ts';
import { Game } from '../src/sim/game.ts';
import { idle } from '../src/sim/types.ts';
import { Rng } from '../src/sim/rng.ts';
import { arr, dist, v3 } from '../src/sim/math.ts';

/** every clip: a player standing (or jumping) next to it opens it and shuts it with the ordinary "act" command */
export function testDoors() {
  const nav = loadNav(), rows: string[] = []; let ok = 0;
  const g = new Game(newRoom(), { seed: 3, sandbox: true, players: [{ id: 'p', name: '', color: 0, role: 'hider', ai: false }] }); g.S.phase = 'seek'; g.S.time = 1e9; let seq = 1e6;
  for (const d of g.L.doors.values()) {
    const p = g.player('p'), mode = (): string => p.mode; const go = (want: 'open' | 'close'): boolean => {
      const shutPos = g.room.world[d.node].p, q0 = g.room.world[d.node].q;
      const near = Array.from({ length: nav.n }, (_, i) => i).filter((i) => dist(nav.at(i), arr(d.meta.closed_position)) < 1.6).sort((a, b) => dist(nav.at(a), arr(d.meta.closed_position)) - dist(nav.at(b), arr(d.meta.closed_position)));
      for (const i of near) for (const jump of [false, true]) {
        const at = { ...nav.at(i), y: nav.at(i).y + 0.006 }; if (nav.d.need[i] || !g.phys.free(at, 0, 0.001)) continue;
        p.pos = at; p.vel = v3(); p.mode = 'ground'; p.posture = 0; p.tween = null; p.spot = null; p.ride = null;
        for (let k = 0; k < (jump ? 22 : 1); k++) { g.command('p', { ...idle(0), seq: seq++, jump }); g.step(); if (g.choices(p).some((c) => c.id === d.id && c.kind === want)) { g.command('p', { ...idle(0), seq: seq++, act: 'door:' + d.id }); g.step(); break; } }
        if (g.door(d.id).target === (want === 'open' ? 1 : 0)) { p.pos = v3(0.47, 0.01, 0.45); p.mode = 'air'; for (let k = 0; k < d.dur * 60 + 5; k++) { g.command('p', { ...idle(0), seq: seq++ }); g.step(); } const w = g.room.world[d.node]; const moved = dist(w.p, shutPos) + Math.abs(w.q.x - q0.x) + Math.abs(w.q.y - q0.y) + Math.abs(w.q.z - q0.z); return g.door(d.id).p === (want === 'open' ? 1 : 0) && moved > 0.05; }
      }
      // too high for the floor: climb to it like a player would
      for (const a of (want === 'open' ? nav.d.doors[d.id] : nav.d.spots[Object.keys(nav.d.spots).find((s) => g.L.spots.get(s)!.doors.includes(d.id))!] ?? []).filter((x) => x.hang)) {
        const n = nav.at(a.node); p.pos = { ...n, y: n.y + 0.01 }; p.vel = v3(); p.mode = 'ground'; p.posture = 0; p.tween = null; p.spot = null; p.ride = null;
        for (let k = 0; k < 420; k++) { const hit = g.choices(p).some((c) => c.id === d.id && c.kind === want) && mode() === 'climb'; g.command('p', { ...idle(a.yaw), seq: seq++, mz: 1, jump: mode() !== 'climb' && k % 24 < 6, act: hit ? 'door:' + d.id : undefined }); g.step(); if (hit) break; }
        if (g.door(d.id).target === (want === 'open' ? 1 : 0)) { for (let k = 0; k < d.dur * 60 + 5; k++) { g.command('p', { ...idle(a.yaw), seq: seq++ }); g.step(); } return g.door(d.id).p === (want === 'open' ? 1 : 0); }
      }
      return false;
    };
    const o = go('open'), c = o && go('close'); rows.push(`${o && c ? 'ok  ' : 'FAIL'} ${d.id.padEnd(26)} clip ${d.clip} ${d.dur.toFixed(1)}s open:${o} shut:${c}`); if (o && c) ok++; g.door(d.id).p = 0; g.door(d.id).target = 0;
  }
  g.dispose(); return { ok, total: g.L.doors.size, rows };
}

/** button-mashing players for `minutes` of game time: nobody may leave the room, end inside furniture, or be unable to move */
export function testFuzz(seed: number, minutes: number) {
  const g = new Game(newRoom(), { seed, sandbox: true, players: Array.from({ length: 4 }, (_, i) => ({ id: 'p' + i, name: '', color: i, role: 'hider' as const, ai: false })) }); g.S.phase = 'seek'; g.S.time = 1e9; g.door('door_leaf_1').target = 1;
  const r = new Rng(seed), nav = loadNav(); let seq = 1e6, out = 0, wedged = 0, rescues = 0, hides = 0, doors = 0, worst = 0; const cmd = new Map<string, { c: ReturnType<typeof idle>; n: number }>(), last = new Map<string, { p: { x: number; y: number; z: number }; t: number }>(), wt = new Map<string, number>();
  const orig = g.rescue.bind(g); g.rescue = (p) => { rescues++; orig(p); };
  for (const p of g.S.players) { const i = r.int(nav.n); p.pos = { ...nav.at(i), y: nav.at(i).y + 0.01 }; p.posture = nav.d.need[i] as 0; }
  for (let t = 0; t < minutes * 3600; t++) {
    for (const p of g.S.players) {
      let k = cmd.get(p.id); if (!k || k.n-- <= 0) { k = { n: 10 + r.int(80), c: { ...idle(r.range(-3.14, 3.14)), mx: r.range(-1, 1) * (r.next() < 0.3 ? 1 : 0), mz: r.next() < 0.85 ? 1 : -1, run: r.next() < 0.5, jump: r.next() < 0.4, posture: r.next() < 0.2 ? (r.int(3) as 0) : 0 } }; cmd.set(p.id, k); }
      const c: ReturnType<typeof idle> = { ...k.c, seq: seq++, jump: k.c.jump && t % 20 < 6 }; if (p.mode === 'climb' && r.next() < 0.9) { c.jump = false; c.mz = 1; c.mx = 0; }
      if (r.next() < 0.03) { const ch = g.choices(p); if (ch.length) { c.act = r.pick(ch).act; if (c.act.startsWith('door')) doors++; else hides++; } }
      g.command(p.id, c);
    }
    g.step();
    for (const p of g.S.players) {
      if (!g.inBounds(p.pos)) out++;
      if (p.mode !== 'hidden' && p.mode !== 'tween' && t % 10 === 0) { if (!g.phys.free(p.pos, p.posture, 0.004)) { const w = (wt.get(p.id) ?? 0) + 10; wt.set(p.id, w); if (w > 70) wedged++; } else wt.set(p.id, 0); }
      const l = last.get(p.id); if (!l || dist(l.p, p.pos) > 0.1 || p.mode === 'hidden') last.set(p.id, { p: { ...p.pos }, t }); else worst = Math.max(worst, (t - l.t) / 60);
    }
  }
  g.dispose(); return { out, wedged, rescues, hides, doors, longestInOnePlace: +worst.toFixed(1) };
}
/** shut every drawer/door on somebody standing inside it */
export function testSquash() {
  const g = new Game(newRoom(), { seed: 5, sandbox: true, players: [{ id: 'p', name: '', color: 0, role: 'hider', ai: false }, { id: 'q', name: '', color: 1, role: 'hider', ai: false }] }); let seq = 1e6; const rows: string[] = []; let ok = 0, n = 0; g.S.phase = 'seek'; g.S.time = 1e9;
  for (const s of g.L.spots.values()) if (s.container) for (const two of [false, true]) {
    n++; const [p, q] = g.S.players; for (const d of g.S.doors) { d.p = d.target = 0; g.room.pose(g.L.doors.get(d.id)!.clip, 0); g.phys.applyPose(d.id); }
    for (const x of [p, q]) { x.mode = 'air'; x.spot = null; x.tween = null; x.pos = v3(0.4, 0.01, 0.4); }
    for (const d of s.doors) g.door(d).target = 1; const run = (k: number, c = {}) => { for (let i = 0; i < k; i++) { g.command('p', { ...idle(), seq: seq++, ...c }); g.command('q', { ...idle(), seq: seq++ }); g.step(); } }; run(110);
    const w = g.room.world[s.node]; const put = (x: typeof p, dx: number) => { x.pos = { x: w.p.x + dx, y: w.p.y - s.meta.clear_size[1] / 2 + 0.01, z: w.p.z + dx }; x.mode = 'air'; x.posture = 2; x.vel = v3(); }; put(p, 0); if (two) put(q, 0.05);
    run(5); for (const d of s.doors) g.toggle(p, d); run(200);
    const good = [p, q].every((x) => g.inBounds(x.pos) && (x.mode === 'hidden' || g.phys.free(x.pos, x.posture, 0.005)));
    let freed = true; if (p.mode === 'hidden') { run(1, { act: 'exit' }); run(260); freed = (p.mode as string) === 'ground'; }
    if (good && freed) ok++; else rows.push(`FAIL ${s.id} two:${two} ${p.mode}/${q.mode} good:${good} freed:${freed}`);
  }
  g.dispose(); return { ok, n, rows };
}
/** the match survives a trip through JSON and carries on identically */
export function testJson() {
  const mk = () => new Game(newRoom(), { seed: 9, players: [{ id: 'S', name: '', color: 0, role: 'seeker', ai: false }, { id: 'H', name: '', color: 1, role: 'hider', ai: false }], rules: { hideTime: 5 } });
  const a = mk(), r = new Rng(4); let seq = 1e6; const drive = (g: Game, cs: ReturnType<typeof idle>[]) => { g.command('S', cs[0]); g.command('H', cs[1]); g.step(); };
  const script = Array.from({ length: 1600 }, (_, t) => ['S', 'H'].map(() => ({ ...idle(Math.sin(t / 90 + r.next() * 0.01) * 3), seq: seq++, mz: 1, run: t % 200 < 100, jump: t % 60 < 5, tool: t % 97 === 0 ? (['radar', 'bell', 'throw', 'dash', 'breath'] as const)[r.int(5)] : undefined }))) as unknown as ReturnType<typeof idle>[][];
  for (let t = 0; t < 800; t++) drive(a, script[t]); const json = a.serialize(), b = mk(); b.restore(json); for (let t = 800; t < 1600; t++) { drive(a, script[t]); drive(b, script[t]); }
  const same = JSON.stringify(a.S) === JSON.stringify(b.S); a.dispose(); b.dispose(); return { same, bytes: json.length };
}
if (process.argv[1]?.endsWith('doors.ts')) { const d = testDoors(); console.log(d.rows.join('\n'), '\n', d.ok, '/', d.total); console.log('squash', testSquash()); console.log('json', testJson()); for (const s of [1, 2, 3]) console.log('fuzz', testFuzz(s, 6)); }
