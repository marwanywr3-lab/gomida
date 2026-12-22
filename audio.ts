/** Every sound is synthesised here; there are no audio files. Positioned sounds use 3D panners. */
import { settings } from './settings.ts';
import type { V3 } from '../sim/math.ts';
export class Sound {
  ctx: AudioContext | null = null; private out!: GainNode; private noise!: AudioBuffer; private hrtf = true; private hum: { g: GainNode } | null = null; private beatAt = 0; muffle!: BiquadFilterNode;
  start() {
    if (this.ctx) { if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {}); return; }
    const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext; if (!C) return;
    try { this.ctx = new C(); } catch { return; } const c = this.ctx; this.out = c.createGain(); this.muffle = c.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 18000; const comp = c.createDynamicsCompressor(); this.muffle.connect(this.out); this.out.connect(comp); comp.connect(c.destination); this.setVolume();
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate); const d = this.noise.getChannelData(0); let b = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b = b * 0.6 + w * 0.4; d[i] = w * 0.6 + b * 0.4; }
  }
  setVolume() { if (this.ctx) this.out.gain.value = settings.volume; }
  setHrtf(v: boolean) { this.hrtf = v; }
  suspend(p: boolean) { if (this.ctx) void (p ? this.ctx.suspend() : this.ctx.resume()).catch(() => {}); }
  listener(p: V3, f: V3) { const c = this.ctx; if (!c) return; const L = c.listener, t = c.currentTime; if (L.positionX) { L.positionX.setTargetAtTime(p.x, t, 0.02); L.positionY.setTargetAtTime(p.y, t, 0.02); L.positionZ.setTargetAtTime(p.z, t, 0.02); L.forwardX.setTargetAtTime(f.x, t, 0.02); L.forwardY.setTargetAtTime(f.y, t, 0.02); L.forwardZ.setTargetAtTime(f.z, t, 0.02); } else { L.setPosition(p.x, p.y, p.z); L.setOrientation(f.x, f.y, f.z, 0, 1, 0); } }
  private dest(p: V3 | null, vol: number, ref = 0.35): AudioNode { const c = this.ctx!, g = c.createGain(); g.gain.value = vol; if (!p) { g.connect(this.out); return g; } const n = c.createPanner(); n.panningModel = this.hrtf ? 'HRTF' : 'equalpower'; n.distanceModel = 'inverse'; n.refDistance = ref; n.rolloffFactor = 1.5; if (n.positionX) { n.positionX.value = p.x; n.positionY.value = p.y; n.positionZ.value = p.z; } else n.setPosition(p.x, p.y, p.z); g.connect(n); n.connect(this.muffle); return g; }
  private hiss(to: AudioNode, t: number, dur: number, type: BiquadFilterType, f0: number, f1: number, q: number, peak: number, attack = 0.005) { const c = this.ctx!, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); s.connect(f); f.connect(g); g.connect(to); s.start(t, Math.random()); s.stop(t + dur + 0.02); }
  private tone(to: AudioNode, t: number, dur: number, type: OscillatorType, f0: number, f1: number, peak: number, attack = 0.005) { const c = this.ctx!, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.connect(g); g.connect(to); o.start(t); o.stop(t + dur + 0.02); }

  play(kind: string, p: V3 | null = null, k = 1) {
    if (!this.ctx || this.ctx.state !== 'running') return; const t = this.ctx.currentTime, r = 0.92 + Math.random() * 0.16;
    switch (kind) {
      case 'walk': case 'run': case 'crouch': case 'prone': { const v = { walk: 0.34, run: 0.6, crouch: 0.15, prone: 0.14 }[kind] * k, d = this.dest(p, v); this.hiss(d, t, 0.07, 'lowpass', 900 * r, 220, 0.8, 0.9); this.tone(d, t, 0.06, 'sine', 150 * r, 70, 0.6); if (kind === 'prone') this.hiss(d, t, 0.16, 'bandpass', 1800, 900, 1, 0.6, 0.05); break; }
      case 'climb': { const d = this.dest(p, 0.32 * k); this.hiss(d, t, 0.09, 'bandpass', 1500 * r, 700, 1.4, 0.8); this.tone(d, t + 0.02, 0.05, 'triangle', 240 * r, 160, 0.35); break; }
      case 'land': { const d = this.dest(p, 0.6 * k); this.hiss(d, t, 0.13, 'lowpass', 700, 120, 0.8, 1); this.tone(d, t, 0.12, 'sine', 130, 48, 0.9); break; }
      case 'jump': { const d = this.dest(p, 0.22 * k); this.tone(d, t, 0.13, 'sine', 260 * r, 470 * r, 0.5); this.hiss(d, t, 0.08, 'highpass', 1500, 3000, 0.7, 0.3); break; }
      case 'drawerOpen': case 'drawerClose': { const o = kind === 'drawerOpen', d = this.dest(p, 0.85 * k, 0.5); this.hiss(d, t, 0.72, 'bandpass', o ? 260 : 420, o ? 460 : 230, 2.2, 1, 0.12); this.hiss(d, t, 0.7, 'lowpass', 180, 120, 1, 0.8, 0.1); for (let i = 0; i < 5; i++) this.tone(d, t + 0.1 + i * 0.11 + Math.random() * 0.03, 0.035, 'triangle', 330 + Math.random() * 120, 200, 0.12); if (!o) { this.tone(d, t + 0.72, 0.13, 'sine', 120, 50, 1); this.hiss(d, t + 0.72, 0.08, 'lowpass', 1200, 200, 1, 0.9); } break; }
      case 'doorOpen': case 'doorClose': { const o = kind === 'doorOpen', d = this.dest(p, 0.75 * k, 0.5); for (let i = 0; i < 3; i++) this.tone(d, t + i * 0.2, 0.24, 'sawtooth', (o ? 210 : 330) * r + i * 37, (o ? 320 : 200) + i * 25, 0.05, 0.08); this.hiss(d, t, 0.6, 'bandpass', 500, 800, 5, 0.35, 0.2); if (!o) { this.tone(d, t + 0.7, 0.16, 'sine', 105, 44, 1); this.hiss(d, t + 0.7, 0.07, 'lowpass', 1500, 250, 1, 0.8); } break; }
      case 'cloth': { const d = this.dest(p, 0.6 * k, 0.5); this.hiss(d, t, 0.5, 'highpass', 900, 2600, 0.6, 0.6, 0.12); this.hiss(d, t + 0.14, 0.4, 'bandpass', 700, 1500, 0.8, 0.5, 0.1); break; }
      case 'roomDoor': { const d = this.dest(p, 1.3, 0.9); for (let i = 0; i < 8; i++) { this.hiss(d, t + i * 0.09, 0.1, 'bandpass', 900 - i * 40, 400, 2, 0.8); this.tone(d, t + i * 0.09, 0.07, 'triangle', 190 - i * 8, 90, 0.5); } this.hiss(d, t, 0.85, 'lowpass', 220, 320, 1, 1, 0.2); break; }
      case 'hide': { const d = this.dest(p, 0.3 * k); this.hiss(d, t, 0.32, 'bandpass', 900, 380, 0.8, 0.8, 0.06); break; }
      case 'search': { const d = this.dest(p, 0.5 * k); for (let i = 0; i < 5; i++) this.hiss(d, t + i * 0.16, 0.12, 'bandpass', 1300 + Math.random() * 900, 700, 1.2, 0.7, 0.02); break; }
      case 'throw': { const d = this.dest(p, 0.9 * k, 0.6); this.tone(d, t, 0.05, 'square', 1500 * r, 900, 0.25); this.hiss(d, t, 0.05, 'highpass', 2500, 1500, 1, 0.8); for (let i = 1; i < 4; i++) this.tone(d, t + 0.1 * i + 0.02 * i * i, 0.035, 'square', 1300 + i * 130, 900, 0.14 / i); break; }
      case 'bell': { const d = this.dest(p, 1.1, 0.8); for (let i = 0; i < 9; i++) { this.tone(d, t + i * 0.085, 0.24, 'sine', 2093, 2080, 0.4); this.tone(d, t + i * 0.085, 0.16, 'sine', 3520 + (i % 2) * 300, 3500, 0.22); } break; }
      case 'place': { const d = this.dest(p, 0.4); this.tone(d, t, 0.3, 'sine', 2093, 2060, 0.3); this.tone(d, t, 0.08, 'triangle', 300, 150, 0.5); break; }
      case 'radar': { const d = this.dest(null, 0.4); this.tone(d, t, 0.7, 'sine', 880, 440, 0.6, 0.01); this.tone(d, t + 0.18, 0.7, 'sine', 1320, 660, 0.25, 0.01); break; }
      case 'steth': { const d = this.dest(null, 0.3); this.hiss(d, t, 0.25, 'bandpass', 300, 900, 2, 0.8, 0.05); this.tone(d, t + 0.1, 0.12, 'sine', 420, 620, 0.4); break; }
      case 'breathing': { const d = this.dest(p, 1.6 * k, 0.5); this.hiss(d, t, 0.42, 'bandpass', 500, 1100, 1.6, 0.7, 0.2); this.hiss(d, t + 0.5, 0.5, 'bandpass', 900, 380, 1.6, 0.6, 0.15); break; }
      case 'powder': { const d = this.dest(null, 0.4); this.hiss(d, t, 0.7, 'highpass', 2200, 5200, 0.6, 0.6, 0.12); for (let i = 0; i < 4; i++) this.tone(d, t + 0.15 + i * 0.07, 0.2, 'sine', 1400 + i * 260, 1400 + i * 260, 0.08); break; }
      case 'dash': { const d = this.dest(p, 0.6); this.hiss(d, t, 0.4, 'bandpass', 400, 2600, 1.2, 0.9, 0.04); break; }
      case 'flash': { const d = this.dest(p, 0.35); this.tone(d, t, 0.025, 'square', 1700, 1100, 0.4); this.tone(d, t + 0.035, 0.02, 'square', 1200, 900, 0.3); break; }
      case 'breath': { const d = this.dest(null, 0.35); this.hiss(d, t, 0.4, 'bandpass', 500, 1500, 1.4, 0.8, 0.22); break; }
      case 'nope': { const d = this.dest(null, 0.2); this.tone(d, t, 0.09, 'triangle', 190, 150, 0.7); this.tone(d, t + 0.1, 0.1, 'triangle', 160, 120, 0.7); break; }
      case 'tap': { const d = this.dest(null, 0.18); this.tone(d, t, 0.05, 'triangle', 520, 700, 0.7); break; }
      case 'tick': { const d = this.dest(null, 0.16 * k); this.tone(d, t, 0.03, 'square', 1200, 1000, 0.4); break; }
      case 'caught': { const d = this.dest(p, 0.7, 1); [523, 415, 330].forEach((f, i) => this.tone(d, t + i * 0.12, 0.22, 'triangle', f, f * 0.97, 0.6)); this.hiss(d, t, 0.1, 'lowpass', 1400, 200, 1, 0.8); break; }
      case 'win': { const d = this.dest(null, 0.36); [523, 659, 784, 1047, 784, 1047].forEach((f, i) => { this.tone(d, t + i * 0.12, 0.35, 'triangle', f, f, 0.5); this.tone(d, t + i * 0.12, 0.2, 'sine', f * 2, f * 2, 0.2); }); break; }
      case 'lose': { const d = this.dest(null, 0.34); [440, 415, 370, 311].forEach((f, i) => this.tone(d, t + i * 0.2, 0.42, 'triangle', f, f * 0.98, 0.5)); break; }
      case 'go': { const d = this.dest(null, 0.34); [392, 392, 587].forEach((f, i) => this.tone(d, t + i * 0.15, i === 2 ? 0.5 : 0.12, 'triangle', f, f, 0.6)); break; }
    }
  }
  /** steady hum of the computer fans, from where the computer is */
  room(p: V3) { if (!this.ctx || this.hum) return; const c = this.ctx, d = this.dest(p, 0.16, 0.4), s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; s.loop = true; f.type = 'lowpass'; f.frequency.value = 260; g.gain.value = 0.7; s.connect(f); f.connect(g); g.connect(d); s.start(); const o = c.createOscillator(), og = c.createGain(); o.frequency.value = 96; og.gain.value = 0.12; o.connect(og); og.connect(d); o.start(); this.hum = { g }; }
  /** heart: 0 = calm (silent), 1 = the seeker is right here */
  heart(level: number): boolean { if (!this.ctx || level <= 0.02) return false; const t = this.ctx.currentTime; if (t < this.beatAt) return false; this.beatAt = t + 1.05 - level * 0.68; if (this.ctx.state !== 'running') return true; const d = this.dest(null, 0.25 + level * 0.65); this.tone(d, t, 0.13, 'sine', 74, 40, 1); this.tone(d, t + 0.16 - level * 0.05, 0.12, 'sine', 62, 36, 0.75); return true; }
}
