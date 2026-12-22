/** Small multi-step jobs both computer roles share: get a hiding place open and act on it. */
import type { Game, Choice } from '../sim/game.ts';
import type { PlayerState } from '../sim/types.ts';
import { Anchor, Nav } from './nav.ts';
import { Navigator } from './navigator.ts';

export type JobState = 'run' | 'done' | 'failed';
/** Go to a spot, open what is in front of it, then `hide` in it or `search` it. */
export class SpotJob {
  state: JobState = 'run'; act: string | null = null; opened: string[] = []; private wait = 0; private t = 0; private tries = 0; private sent = 0; private last = ''; private shutTries = 0;
  constructor(public g: Game, public navi: Navigator, public spot: string, public verb: 'hide' | 'search', public opt: { run?: boolean; sneak?: boolean; avoid?: () => Map<number, number> | undefined; limit?: number } = {}) {}
  /** an open door that sits on every place I could work from; it has to be shut first */
  private blocker: string | null = null;
  private free(l: Anchor[]): Anchor[] {
    const D = this.navi.nav.d, mine = this.g.L.spots.get(this.spot)!.doors, open = Object.keys(D.blocks).filter((d) => !mine.includes(d) && this.g.door(d).p > 0.3);
    const ok = l.filter((a) => !open.some((d) => D.low[d].includes(a.node))); this.blocker = ok.length || !l.length ? null : open.find((d) => D.low[d].includes(l[0].node))!; return ok.length ? ok : l;
  }
  private anchors(): Anchor[] { return this.free(this.pickAnchors()); }
  private pickAnchors(): Anchor[] {
    const D: Nav['d'] = this.navi.nav.d, s = this.g.L.spots.get(this.spot)!, closed = s.doors.filter((d) => !/door_leaf/.test(d) && this.g.door(d).p < 0.76);
    if (!closed.length) return D.spots[this.spot];
    const both = D.spots[this.spot].filter((a) => D.doors[closed[0]].some((b) => b.node === a.node && b.hang === a.hang));
    return both.length && this.tries < 2 ? both : D.doors[closed[0]];
  }
  /** call once per tick; read `act` for a request to send */
  tick(p: PlayerState, choices: () => Choice[]): JobState {
    this.act = null; if (this.state !== 'run') return this.state; this.t++;
    if (this.t > (this.opt.limit ?? 45) * 60) return (this.state = 'failed');
    if (this.verb === 'hide' && p.mode === 'hidden' && p.spot === this.spot) return (this.state = 'done');
    if (p.mode === 'tween' || p.searching) return 'run';
    if (this.wait > 0) { this.wait--; return 'run'; }
    if (this.navi.status !== 'moving' || this.t % 12 === 0) {
      const c = choices(), s = this.g.L.spots.get(this.spot)!, go = c.find((x) => x.act === this.verb + ':' + this.spot);
      const settled = this.navi.status !== 'moving' || (p.mode !== 'climb' && p.speed < 0.2);
      if (go && (this.verb === 'search' || settled)) { this.navi.stop(); this.act = go.act; this.wait = 10; if (++this.sent > 6) return (this.state = 'failed'); return 'run'; }
      const shut = s.doors.filter((d) => !/door_leaf/.test(d) && !this.g.door(d).target), near = shut.map((d) => c.find((x) => x.act === 'door:' + d)).find(Boolean);
      if (near && settled && this.opened.filter((o) => o === near.id).length >= 1 + this.tries) { if (++this.tries > 7) return (this.state = 'failed'); this.navi.goTo(p, this.navi.nav.d.doors[near.id].filter((_, i) => i % 4 === this.tries % 4), { avoid: this.opt.avoid?.() }); return 'run'; } // I am in its way
      if (near && settled) { this.navi.stop(); this.act = near.act; this.last = near.id; this.opened.push(near.id); this.wait = Math.ceil(this.g.L.doors.get(near.id)!.dur * 60) + 4; return 'run'; }
    }
    if (this.navi.status !== 'moving') {
      if (this.navi.status === 'arrived' || this.navi.status === 'failed') { if (++this.tries > 7) return (this.state = 'failed'); }
      let a = this.anchors(); if (this.tries) a = a.filter((_, i) => (i + this.tries) % 3 !== 0); if (!a.length) a = this.anchors();
      if (this.blocker) { const b = this.blocker, c = choices().find((q) => q.act === 'door:' + b); if (c && c.kind === 'close') { this.act = c.act; this.wait = 58; this.tries = Math.max(0, this.tries - 1); if (++this.shutTries > 4) return (this.state = 'failed'); return 'run'; } a = D2(this.navi.nav, b); if (!a.length) return (this.state = 'failed'); }
      this.navi.goTo(p, a, { run: this.opt.run, sneak: this.opt.sneak, avoid: this.opt.avoid?.() });
      if (this.navi.status === 'failed') this.wait = 20;
    }
    return 'run';
  }
}
const D2 = (n: Nav, d: string): Anchor[] => n.d.shutFrom[d] ?? [];
