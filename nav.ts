/** Walkable map of the room: graph, search and anchors (places to stand or hang to use a door or a hiding spot). */
import { V3 } from '../sim/math.ts';

export const WALK = 0, CLIMB = 1, DROP = 2, JUMP = 3;
export interface Anchor { node: number; /** hang height when the thing is too high to use from the floor */ hang?: number; /** facing */ yaw: number }
export interface NavData {
  cell: number; pos: number[]; need: number[];
  /** CSR adjacency: edges of node i are first[i]..first[i+1] */
  first: number[]; to: number[]; kind: number[]; cost: number[];
  doors: Record<string, Anchor[]>; spots: Record<string, Anchor[]>;
  /** nodes covered by an open door or drawer */
  blocks: Record<string, number[]>;
  /** nodes where one can no longer stand or crouch while it is open */
  low: Record<string, number[]>;
  /** places from which an open door can be shut again */
  shutFrom: Record<string, Anchor[]>;
}
export interface PathStep { node: number; kind: number }

export class Nav {
  n: number; private g: Float32Array; private from: Int32Array; private fk: Int8Array; private mark: Int32Array; private closed: Int32Array; private run = 0;
  private grid = new Map<number, number[]>(); private heap: number[] = []; private hv: Float32Array;
  constructor(public d: NavData) {
    this.n = d.need.length; this.g = new Float32Array(this.n); this.hv = new Float32Array(this.n); this.from = new Int32Array(this.n); this.fk = new Int8Array(this.n); this.mark = new Int32Array(this.n); this.closed = new Int32Array(this.n);
    for (let i = 0; i < this.n; i++) { const k = this.key(d.pos[i * 3], d.pos[i * 3 + 2]); const a = this.grid.get(k); if (a) a.push(i); else this.grid.set(k, [i]); }
  }
  private key(x: number, z: number) { return Math.floor((x + 4) / 0.2) * 1000 + Math.floor((z + 4) / 0.2); }
  at(i: number): V3 { const p = this.d.pos; return { x: p[i * 3], y: p[i * 3 + 1], z: p[i * 3 + 2] }; }
  nearest(p: V3, up = 0.12): number {
    for (const R of [1, 2, 4]) {
      let b = -1, bd = 1e9; const cx = Math.floor((p.x + 4) / 0.2), cz = Math.floor((p.z + 4) / 0.2);
      for (let a = -R; a <= R; a++) for (let c = -R; c <= R; c++) for (const i of this.grid.get((cx + a) * 1000 + cz + c) ?? []) {
        const q = this.at(i), dy = q.y - p.y, d = Math.hypot(q.x - p.x, q.z - p.z) + (dy > up ? dy * 6 : dy < 0 ? -dy * 1.2 : dy);
        if (d < bd) { bd = d; b = i; }
      }
      if (b >= 0 && bd < R * 0.25) return b; if (b >= 0 && R === 4) return b;
    }
    return 0;
  }
  /** A*. `avoid` adds cost to nodes (1e9 = wall); `ban` holds edges that failed in practice. */
  path(a: number, goals: number[], avoid?: Map<number, number>, ban?: Set<number>, maxCost = 60): { steps: PathStep[]; cost: number; goal: number } | null {
    const d = this.d, run = ++this.run, H = this.heap; H.length = 0; const goal = new Set(goals); const gp = goals.slice(0, 6).filter((q) => q >= 0).map((q) => this.at(q));
    const h = (i: number) => { let m = 1e9; const x = d.pos[i * 3], y = d.pos[i * 3 + 1], z = d.pos[i * 3 + 2]; for (const q of gp) { const v = Math.hypot(q.x - x, q.z - z) * 1.0 + Math.max(0, q.y - y) * 1.5; if (v < m) m = v; } return goals.length > 6 || !gp.length ? 0 : m; };
    const push = (i: number) => { let k = H.length; H.push(i); while (k) { const p = (k - 1) >> 1; if (this.hv[H[p]] <= this.hv[i]) break; H[k] = H[p]; k = p; } H[k] = i; };
    const pop = () => { const r = H[0], l = H.pop()!; if (H.length) { let k = 0; for (;;) { let c = 2 * k + 1; if (c >= H.length) break; if (c + 1 < H.length && this.hv[H[c + 1]] < this.hv[H[c]]) c++; if (this.hv[H[c]] >= this.hv[l]) break; H[k] = H[c]; k = c; } H[k] = l; } return r; };
    this.g[a] = 0; this.hv[a] = h(a); this.from[a] = -1; this.mark[a] = run; push(a);
    while (H.length) {
      const u = pop(); if (this.closed[u] === run) continue; this.closed[u] = run;
      if (goal.has(u)) { const steps: PathStep[] = []; let k = u; while (k !== a) { steps.push({ node: k, kind: this.fk[k] }); k = this.from[k]; } steps.reverse(); return { steps, cost: this.g[u], goal: u }; }
      if (this.g[u] > maxCost) return null;
      for (let e = d.first[u]; e < d.first[u + 1]; e++) {
        const v = d.to[e]; if (this.closed[v] === run || (ban && ban.has(e))) continue; const av = avoid?.get(v) ?? 0; if (av >= 1e8) continue;
        const c = this.g[u] + d.cost[e] + av; if (this.mark[v] === run && c >= this.g[v]) continue;
        this.mark[v] = run; this.g[v] = c; this.hv[v] = c + h(v); this.from[v] = u; this.fk[v] = d.kind[e]; push(v);
      }
    }
    return null;
  }
  edge(a: number, b: number): number { for (let e = this.d.first[a]; e < this.d.first[a + 1]; e++) if (this.d.to[e] === b) return e; return -1; }
  /** travel costs from one node to everywhere (Dijkstra), for comparing many destinations at once */
  field(a: number, avoid?: Map<number, number>): Float32Array { const f = new Float32Array(this.n).fill(1e9); this.path(a, [-1], avoid, undefined, 1e8); for (let i = 0; i < this.n; i++) if (this.closed[i] === this.run) f[i] = this.g[i]; return f; }
}
