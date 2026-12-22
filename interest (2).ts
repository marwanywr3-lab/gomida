import { newRoom } from './env.ts'; import { Game } from '../src/sim/game.ts'; import { viewFor } from '../src/net/interest.ts'; import { v3 } from '../src/sim/math.ts';
/** a seeker's copy of the state must not contain a hider it cannot see */
export function testInterest() {
  const g = new Game(newRoom(), { seed: 2, players: [{ id: 'S', name: '', color: 0, role: 'seeker', ai: false }, { id: 'H', name: '', color: 1, role: 'hider', ai: false }] }); const s = g.player('S'), h = g.player('H'); const has = () => viewFor(g, 'S', []).state.players.some((p) => p.id === 'H'); const r: Record<string, boolean> = {};
  r.blindWhileCounting = !has(); g.S.phase = 'seek'; s.pos = v3(0, 0.01, 0.2); h.pos = v3(0.5, 0.01, 0.2); r.seenInTheOpen = has();
  g.settleHidden(h, 'hide_dresser_drawer_3'); r.goneInShutDrawer = !has(); r.printsNotLeaked = viewFor(g, 'S', []).state.prints.length === 0; r.noiseAnonymous = JSON.stringify(viewFor(g, 'S', [{ k: 'noise', pos: h.pos, r: 3, kind: 'walk', by: 'H' }]).events).includes('"by":""'); r.farNoiseDropped = viewFor(g, 'S', [{ k: 'noise', pos: h.pos, r: 0.3, kind: 'walk', by: 'H' }]).events.length === 0; g.dispose(); return r;
}
