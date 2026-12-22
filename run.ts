/** npm test: the whole rulebook without a browser. */
import { testSpots } from './spots.ts'; import { testDoors, testFuzz, testJson, testSquash } from './doors.ts'; import { runMatch } from './match.ts'; import { testInterest } from './interest.ts';
let bad = 0; const line = (n: string, ok: boolean, x = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${n} ${x}`); };
const d = testDoors(); d.rows.filter((r) => r.startsWith('FAIL')).forEach((r) => console.log(r)); line('every opening clip opens and shuts', d.ok === d.total && d.total === 25, `${d.ok}/${d.total}`);
const s = testSpots(); s.rows.forEach((r) => console.log('   ', r)); line('every hiding place: reach, enter, shut, open, leave, walk away', s.ok === 28, `${s.ok}/28`);
const q = testSquash(); q.rows.forEach((r) => console.log(r)); line('shutting containers on one or two players', q.ok === q.n, `${q.ok}/${q.n}`);
const j = testJson(); line('state survives JSON and continues identically', j.same, `${j.bytes} bytes`);
const it = testInterest(); for (const [k, v] of Object.entries(it)) line('online view filter: ' + k, v);
for (const seed of [1, 2, 3, 4]) { const f = testFuzz(seed, 6); line(`random play, 4 bodies x 6 min, seed ${seed}`, !f.out && !f.wedged, JSON.stringify(f)); }
for (const level of ['easy', 'normal', 'hard'] as const) for (const h of [1, 2, 3]) { const m = runMatch(40 + h, level, h); line(`match ${level}, ${h} hider(s)`, m.over && m.wins.hider + m.wins.seeker === 3 && m.escapes === 0 && m.worstStill < 12, `${m.results} | longest pause ${m.worstStill.toFixed(1)}s | tools ${JSON.stringify(m.tools)}`); }
console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0);
