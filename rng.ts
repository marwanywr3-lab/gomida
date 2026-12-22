/** mulberry32: small seedable generator whose whole state is one integer (so it serializes). */
export class Rng {
  constructor(public s: number) { this.s = s >>> 0; }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number { return a + (b - a) * this.next(); }
  int(n: number): number { return Math.floor(this.next() * n); }
  gauss(): number { return Math.sqrt(-2 * Math.log(1 - this.next())) * Math.cos(6.283185307 * this.next()); }
  pick<T>(a: readonly T[]): T { return a[this.int(a.length)]; }
  weighted(w: readonly number[]): number {
    let t = 0; for (const x of w) t += x;
    if (t <= 0) return this.int(w.length);
    let r = this.next() * t;
    for (let i = 0; i < w.length; i++) { r -= w[i]; if (r <= 0) return i; }
    return w.length - 1;
  }
  fork(salt: number): Rng { return new Rng(Math.imul(this.s ^ 0x9e3779b9, 31) + Math.imul(salt + 1, 0x85ebca6b)); }
}
