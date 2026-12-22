import type { Game } from '../sim/game.ts';
import type { Difficulty, GameEvent } from '../sim/types.ts';
import { Nav } from './nav.ts';
import { SKILLS } from './senses.ts';
import { SeekerBrain } from './seeker.ts';
import { HiderBrain, HiderTeam } from './hider.ts';

/** Runs every computer player next to the sim. On a server this sits beside the Game, exactly like here. */
export class Brains {
  seekers: SeekerBrain[] = []; hiders: HiderBrain[] = [];
  constructor(public g: Game, nav: Nav, level: Difficulty) {
    const team: HiderTeam = { claimed: new Map(), used: new Map() };
    g.S.players.forEach((p, i) => { if (!p.ai) return; const r = g.rng.fork(i + 11); if (p.role === 'seeker') this.seekers.push(new SeekerBrain(g, p.id, nav, SKILLS[level], r)); else this.hiders.push(new HiderBrain(g, p.id, nav, SKILLS[level], r, team)); });
  }
  think(events: GameEvent[]) { for (const b of [...this.seekers, ...this.hiders]) this.g.command(b.id, b.think(events)); }
}
