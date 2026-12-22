import { newRoom } from './env.ts';
import { Game } from '../src/sim/game.ts';
import { Nav } from '../src/ai/nav.ts';
import { Navigator, toCommand } from '../src/ai/navigator.ts';
import { SpotJob } from '../src/ai/tasks.ts';
import { readFileSync } from 'node:fs';
export const loadNav = () => new Nav(JSON.parse(readFileSync(new URL('../src/ai/nav.json', import.meta.url), 'utf8')));

/** A body starts at a spawn and, using only commands, walks/climbs to each hiding place, opens it, gets in, shuts it, opens it and gets out. */
export function testSpots(verbose = false, only?: string): { ok: number; bad: string[]; rows: string[] } {
  const nav = loadNav(); let ok = 0; const bad: string[] = [], rows: string[] = [];
  for (const id of Object.keys(nav.d.spots)) {
    if (only && !id.includes(only)) continue;
    const g = new Game(newRoom(), { seed: 7 + ok, sandbox: true, players: [{ id: 'p', name: '', color: 0, role: 'hider', ai: true }] });
    const p = () => g.player('p'), navi = new Navigator(nav, g.phys); let seq = 1e6, why = '';
    const tick = (act?: string) => { const c = toCommand(navi.drive(p(), p().yaw), seq++); if (act) c.act = act; g.command('p', c); g.step(); };
    const s = g.L.spots.get(id)!;
    if (s.hall) { g.S.phase = 'seek'; g.S.time = 1e9; const j = [...g.L.doors.values()].find((d) => d.kind === 'room')!; g.door(j.id).target = 1; for (let i = 0; i < 90; i++) tick(); }
    const job = new SpotJob(g, navi, id, 'hide', { run: true }); let t = 0;
    while (job.tick(p(), () => g.choices(p())) === 'run' && t < 60 * 60) { tick(job.act ?? undefined); t++; if (verbose && t % 30 === 0) console.log(id, t, p().mode, p().posture, [p().pos.x, p().pos.y, p().pos.z].map((v) => v.toFixed(2)).join(), navi.status, navi.i + '/' + navi.steps.length); }
    if (job.state !== 'done') why = 'could not enter: ' + p().mode + ' ' + [p().pos.x, p().pos.y, p().pos.z].map((v) => v.toFixed(2)).join();
    const enter = t / 60;
    if (!why && s.container) {
      for (const d of [...s.doors].reverse()) { tick('door:' + d); for (let i = 0; i < 100; i++) tick(); if (g.door(d).p !== 0) why = 'did not shut ' + d; }
      if (!why && p().mode !== 'hidden') why = 'fell out when shut';
    }
    if (!why) {
      tick('exit'); let k = 0; while (k++ < 300 && !(p().mode === 'ground' && p().spot === null)) tick();
      if (p().mode !== 'ground') why = 'could not get out: ' + p().mode; else if (!g.phys.free(p().pos, p().posture, 0.003)) why = 'came out inside something';
      else { navi.goTo(p(), [{ node: nav.nearest({ x: -0.775, y: 0, z: -0.1 }), yaw: 0 }]); k = 0; while (navi.status === 'moving' && k++ < 1800) tick(); if ((navi.status as string) !== 'arrived') why = 'could not walk away: ' + navi.status + ' ' + [p().pos.x, p().pos.y, p().pos.z].map((v) => v.toFixed(2)).join(); }
    }
    rows.push(`${why ? 'FAIL' : 'ok  '} ${id.padEnd(28)} ${enter.toFixed(1)}s ${why}`); if (why) bad.push(id); else ok++;
    g.dispose();
  }
  return { ok, bad, rows };
}
if (process.argv[1]?.endsWith('spots.ts')) { const r = testSpots(!!process.argv[2], process.argv[2]); console.log(r.rows.join('\n')); console.log(r.ok, 'ok; failed:', r.bad); }
