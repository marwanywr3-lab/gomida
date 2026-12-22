/**
 * The seam for online play. The client only ever talks to a Transport: it sends Commands and receives Frames.
 * Today the only implementation runs the match in this tab.
 */
import { Game, Choice, PlayerSetup } from '../sim/game.ts';
import type { Room } from '../sim/room.ts';
import type { Command, Difficulty, GameEvent, GameState } from '../sim/types.ts';
import type { Rules } from '../sim/config.ts';
import { TICK } from '../sim/config.ts';
import { Brains } from '../ai/brains.ts';
import type { Nav } from '../ai/nav.ts';

export interface MatchSetup { seed: number; level: Difficulty; rules: Partial<Rules>; players: PlayerSetup[]; me: string; sandbox?: boolean }
export interface Frame { state: GameState; events: GameEvent[]; /** what the server says I can do right now */ choices: Choice[] }
export interface Transport {
  readonly me: string;
  send(c: Command): void;
  onFrame(f: (x: Frame) => void): void;
  /** called by the render loop; a network transport would ignore it. Returns the blend factor between the last two frames. */
  advance(dt: number): number;
  pause(p: boolean): void;
  close(): void;
}

export class LocalTransport implements Transport {
  me: string; game: Game; brains: Brains; private cb: (x: Frame) => void = () => {}; private acc = 0; private paused = false; private ev: GameEvent[] = []; private choices: Choice[] = [];
  constructor(room: Room, nav: Nav, public setup: MatchSetup) {
    this.me = setup.me; this.game = new Game(room, { seed: setup.seed, rules: setup.rules, players: setup.players, sandbox: setup.sandbox }); this.brains = new Brains(this.game, nav, setup.level); this.ev = this.game.events;
  }
  send(c: Command) { this.game.command(this.me, c); }
  onFrame(f: (x: Frame) => void) { this.cb = f; }
  advance(dt: number): number {
    if (this.paused) return 1; this.acc = Math.min(this.acc + dt, 0.1);
    while (this.acc >= TICK) {
      this.acc -= TICK; this.brains.think(this.ev); const first = this.game.S.tick === 0 ? this.ev : []; this.ev = this.game.step();
      if (this.game.S.tick % 5 === 0 || this.ev.length) this.choices = this.game.choices(this.game.player(this.me));
      this.cb({ state: this.game.S, events: [...first, ...this.ev], choices: this.choices });
    }
    return this.acc / TICK;
  }
  pause(p: boolean) { this.paused = p; }
  close() { this.game.dispose(); }
}
