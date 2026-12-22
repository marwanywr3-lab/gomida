/** What a server may tell one player. Hidden players are left out of a seeker's copy of the state unless they can be seen or heard. */
import type { Game } from '../sim/game.ts';
import type { GameEvent, GameState } from '../sim/types.ts';
import { BODY } from '../sim/config.ts';
import { dist } from '../sim/math.ts';
import { eyeOf } from '../ai/senses.ts';

export function canPerceive(g: Game, viewer: string, other: string): boolean {
  const v = g.player(viewer), o = g.player(other); if (v.role === o.role || o.mode === 'caught') return true;
  if (v.role === 'seeker' && g.S.phase === 'hide') return false;
  const e = eyeOf(g, v).pos; if (dist(e, o.pos) < 0.12) return true;
  return [0.95, 0.5, 0.1].some((k) => g.phys.sees(e, { ...o.pos, y: o.pos.y + BODY.h[o.posture] * k }));
}
export function viewFor(g: Game, viewer: string, events: GameEvent[]): { state: GameState; events: GameEvent[] } {
  const v = g.player(viewer), ok = new Set(g.S.players.filter((p) => canPerceive(g, viewer, p.id)).map((p) => p.id)), e = eyeOf(g, v).pos;
  const state: GameState = { ...g.S, rng: 0, players: g.S.players.filter((p) => ok.has(p.id)), prints: [], bells: v.role === 'seeker' ? g.S.bells : g.S.bells.filter((b) => g.phys.sees(e, b.pos)) };
  const evs = events.filter((x) => {
    if (x.k === 'noise') return dist(x.pos, e) < x.r * 1.2; if (x.k === 'hide' || x.k === 'exit') return ok.has(x.id); if (x.k === 'jump' || x.k === 'land') return ok.has(x.id);
    if (x.k === 'radar' || x.k === 'steth' || x.k === 'powder') return x.by === viewer; return true;
  }).map((x) => (x.k === 'noise' && !ok.has(x.by) ? { ...x, by: '' } : x.k === 'door' && !ok.has(x.by) ? { ...x, by: '' } : x));
  return { state, events: evs };
}
