import { newRoom } from './env.ts';
import { loadNav } from './spots.ts';
import { Game } from '../src/sim/game.ts';
import { Brains } from '../src/ai/brains.ts';
import type { Difficulty } from '../src/sim/types.ts';
import { dist, V3 } from '../src/sim/math.ts';

export interface MatchReport { wins: { hider: number; seeker: number }; results: string; worstStill: number; states: Set<string>; tools: Record<string, number>; escapes: number; msPerTick: number; spots: string[]; searched: number; over: boolean; caughtAt: number[]; how: string[] }
/** a whole computer-vs-computer match through the public command interface */
export function runMatch(seed: number, level: Difficulty, hiders: number, seekTime = 180, rounds = 3, trace = false): MatchReport {
  const g = new Game(newRoom(), { seed, rules: { rounds, seekTime }, players: [{ id: 'S', name: 's', color: 0, role: 'seeker', ai: true }, ...Array.from({ length: hiders }, (_, i) => ({ id: 'H' + i, name: 'h', color: 1, role: 'hider' as const, ai: true }))] });
  const b = new Brains(g, loadNav(), level); let ev = g.events; const R: MatchReport = { wins: g.S.wins, results: '', worstStill: 0, states: new Set(), tools: {}, escapes: 0, msPerTick: 0, spots: [], searched: 0, over: false, caughtAt: [], how: [] };
  let anchor: V3 = g.player('S').pos, still = 0, n = 0; const t0 = performance.now();
  while (g.S.phase !== 'matchEnd' && n < 60 * 60 * 14) {
    const tb = g.S.time; b.think(ev); ev = g.step(); n++;
    const s = g.player('S'); if (g.S.phase === 'seek') { if (dist(s.pos, anchor) > 0.06 || s.searching) { anchor = { ...s.pos }; still = 0; } else still += 1 / 60; if (still > R.worstStill) { R.worstStill = still; if (trace && still > 4 && Math.abs(still % 1) < 0.02) console.log('still', still.toFixed(1), g.S.time.toFixed(0), b.seekers[0].state, s.mode, s.posture, [s.pos.x, s.pos.y, s.pos.z].map((v) => v.toFixed(2)).join(), b.seekers[0].navi.status, b.seekers[0].navi.i + '/' + b.seekers[0].navi.steps.length, JSON.stringify(b.seekers[0].navi.steps[b.seekers[0].navi.i] ?? null), b.seekers[0].navi.goal?.hang ?? '', JSON.stringify(b.seekers[0].navi.target), b.seekers[0].job?.spot, s.ride, 'HIDERS', g.S.players.slice(1).map((h) => [h.mode, h.posture, h.pos.x.toFixed(2), h.pos.y.toFixed(2), h.pos.z.toFixed(2), h.spot].join(' ')).join('; '), b.hiders.map((h) => h.state + ' ' + h.navi.status).join(), g.S.doors.filter((d) => d.p > 0).map((d) => d.id).join()); } } else still = 0;
    R.states.add(b.seekers[0].state); for (const h of b.hiders) R.states.add('h:' + h.state);
    for (const p of g.S.players) if (!g.inBounds(p.pos)) R.escapes++;
    for (const e of ev) { if (e.k === 'tool' && e.ok) R.tools[e.tool] = (R.tools[e.tool] ?? 0) + 1; if (e.k === 'hide') R.spots.push(e.spot.replace('hide_', '')); if (e.k === 'searched') R.searched++; if (e.k === 'caught') R.caughtAt.push(Math.round(seekTime - tb)); if (e.k === 'caught') R.how.push(ev.some((q) => q.k === 'searched' && q.found) ? 'spot' : 'open'); if (trace && (e.k === 'phase' || e.k === 'caught' || e.k === 'hide' || e.k === 'searched')) console.log(g.S.round, g.S.time.toFixed(0), JSON.stringify(e)); }
  }
  R.msPerTick = (performance.now() - t0) / n; R.over = g.S.phase === 'matchEnd'; R.results = g.S.results.map((r) => `${r.winner}(${r.caught.length}/${hiders} ${r.time.toFixed(0)}s)`).join(' '); R.wins = g.S.wins; g.dispose(); return R;
}
if (process.argv[1]?.endsWith('match.ts')) {
  const tr = process.argv[2] === 'trace';
  for (const l of (process.argv[3] ? [process.argv[3]] : ['easy', 'normal', 'hard']) as Difficulty[]) for (const h of tr ? [+(process.argv[4] ?? 1)] : [1, 3]) { const r = runMatch(+(process.argv[5] ?? 5 + h), l, h, 180, 3, tr); console.log(l, h, r.results, 'still', r.worstStill.toFixed(1), 'esc', r.escapes, 'ms', r.msPerTick.toFixed(3), 'searched', r.searched, JSON.stringify(r.tools), [...r.states].join(), 'spots', new Set(r.spots).size, '/', r.spots.length); if (tr) break; }
}
