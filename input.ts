/** Keyboard + mouse, touch and gamepad, all ending in the same intent. Whatever was touched last is the active device. */
import { settings } from './settings.ts';
import { clamp, wrap } from '../sim/math.ts';
export type Device = 'keys' | 'touch' | 'pad';
export interface Intent { mx: number; mz: number; run: boolean; jump: boolean; posture: 0 | 1 | 2 }
export class Input {
  device: Device = matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys'; yaw = 0; pitch = -0.12; posture: 0 | 1 | 2 = 0; enabled = false; looked = 0;
  private keys = new Set<string>(); private stick = { id: -1, x0: 0, y0: 0, x: 0, y: 0 }; private look = { id: -1, x: 0, y: 0 }; private jumpT = false; private runT = false; private padPrev: boolean[] = []; private padTool = 0; padMove = { x: 0, y: 0 }; private padRun = false; private padJump = false; private drag = false;
  on = { device: (_: Device) => {}, act: (_: 'e' | 'f' | 'catch') => {}, tool: (_: number) => {}, pause: () => {}, select: (_: number) => {}, menuPad: (_: 'up' | 'down' | 'ok' | 'back') => {} }; toolCount = 6;
  constructor(private el: HTMLElement, private knob: HTMLElement, private base: HTMLElement) {
    addEventListener('keydown', (e) => { if (e.repeat) { if (this.enabled && /Space|Arrow|Tab/.test(e.code)) e.preventDefault(); return; } if (!this.enabled) { return; } this.use('keys'); this.keys.add(e.code); const c = e.code;
      if (c === 'KeyE') this.on.act('e'); else if (c === 'KeyF') this.on.act('f'); else if (c === 'KeyC' || c === 'ControlLeft' || c === 'ControlRight') this.posture = this.posture === 1 ? 0 : 1; else if (c === 'KeyZ' || c === 'KeyX') this.posture = this.posture === 2 ? 0 : 2; else if (/^(Digit|Numpad)[1-6]$/.test(c)) this.on.tool(+c.slice(-1) - 1); else if (c === 'Escape' || c === 'KeyP') this.on.pause();
      if (/Space|Arrow|Tab|Digit|Control|Key[WASDCEFZX]/.test(c)) e.preventDefault(); });
    addEventListener('keyup', (e) => this.keys.delete(e.code)); addEventListener('blur', () => this.release());
    el.addEventListener('mousedown', (e) => { if (!this.enabled) return; this.use('keys'); if (document.pointerLockElement !== el) { this.lock(); this.drag = true; } else if (e.button === 0) this.on.act('catch'); });
    addEventListener('mouseup', () => { this.drag = false; });
    addEventListener('mousemove', (e) => { if (!this.enabled || this.device === 'touch' && !e.movementX && !e.movementY) return; if (document.pointerLockElement === el || this.drag) this.turn(-e.movementX * 0.0023, -e.movementY * 0.0023); });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    const opt = { passive: false } as const;
    el.addEventListener('touchstart', (e) => { if (!this.enabled) return; e.preventDefault(); this.use('touch'); for (const t of Array.from(e.changedTouches)) { if (t.clientX < innerWidth * 0.42 && this.stick.id < 0) { this.stick = { id: t.identifier, x0: t.clientX, y0: t.clientY, x: 0, y: 0 }; this.drawStick(true); } else if (this.look.id < 0) this.look = { id: t.identifier, x: t.clientX, y: t.clientY }; } }, opt);
    addEventListener('touchmove', (e) => { if (!this.enabled) return; let mine = false; for (const t of Array.from(e.changedTouches)) { if (t.identifier === this.stick.id) { mine = true; const R = 52 * settings.btn, dx = t.clientX - this.stick.x0, dy = t.clientY - this.stick.y0, l = Math.hypot(dx, dy), k = Math.min(1, l / R) / (l || 1); this.stick.x = dx * k; this.stick.y = dy * k; this.runT = l > R * 1.12; this.drawStick(true); } else if (t.identifier === this.look.id) { mine = true; this.turn(-(t.clientX - this.look.x) * 0.0062, -(t.clientY - this.look.y) * 0.0055); this.look.x = t.clientX; this.look.y = t.clientY; } } if (mine && e.cancelable) e.preventDefault(); }, opt);
    const end = (e: TouchEvent) => { for (const t of Array.from(e.changedTouches)) { if (t.identifier === this.stick.id) { this.stick = { id: -1, x0: 0, y0: 0, x: 0, y: 0 }; this.runT = false; this.drawStick(false); } if (t.identifier === this.look.id) this.look.id = -1; } }; addEventListener('touchend', end); addEventListener('touchcancel', end);
  }
  lock() { try { const r = this.el.requestPointerLock?.() as unknown as Promise<void> | undefined; r?.catch?.(() => {}); } catch { /* not allowed here: dragging still turns the camera */ } }
  release() { this.keys.clear(); this.drag = false; this.jumpT = false; this.stick = { id: -1, x0: 0, y0: 0, x: 0, y: 0 }; this.look.id = -1; this.runT = false; this.drawStick(false); }
  private use(d: Device) { if (d !== this.device) { this.device = d; this.on.device(d); } }
  private turn(y: number, p: number) { const s = settings.sens; this.yaw = wrap(this.yaw + y * s); this.pitch = clamp(this.pitch + p * s * (settings.invertY ? -1 : 1), -1.25, 1.2); this.looked += Math.abs(y) + Math.abs(p); }
  private drawStick(on: boolean) { this.base.classList.toggle('on', on); if (on) { this.base.style.transform = `translate(${this.stick.x0}px,${this.stick.y0}px)`; this.knob.style.transform = `translate(${this.stick.x * 46 * settings.btn}px,${this.stick.y * 46 * settings.btn}px)`; } }
  touchJump(v: boolean) { this.use('touch'); this.jumpT = v; }
  cyclePosture() { this.posture = ((this.posture + 1) % 3) as 0; }
  read(dt: number): Intent {
    const k = (a: string, b: string) => this.keys.has(a) || this.keys.has(b); let mx = (k('KeyD', 'ArrowRight') ? 1 : 0) - (k('KeyA', 'ArrowLeft') ? 1 : 0), mz = (k('KeyW', 'ArrowUp') ? 1 : 0) - (k('KeyS', 'ArrowDown') ? 1 : 0), run = k('ShiftLeft', 'ShiftRight'), jump = this.keys.has('Space');
    if (this.stick.id >= 0) { mx = this.stick.x; mz = -this.stick.y; run = this.runT; } if (this.jumpT) jump = true; this.pad(dt); if (this.device === 'pad') { mx = this.padMove.x; mz = this.padMove.y; run = this.padRun; jump = this.padJump; } const l = Math.hypot(mx, mz); if (l > 1) { mx /= l; mz /= l; }
    return { mx, mz, run, jump, posture: this.posture };
  }
  private pad(dt: number) {
    let g: Gamepad | null = null; try { g = Array.from(navigator.getGamepads?.() ?? []).find((q) => q && q.connected && q.buttons.length > 9) ?? null; } catch { return; } if (!g) return;
    const dz = (v: number) => (Math.abs(v) < 0.16 ? 0 : (v - Math.sign(v) * 0.16) / 0.84), lx = dz(g.axes[0] ?? 0), ly = dz(g.axes[1] ?? 0), rx = dz(g.axes[2] ?? 0), ry = dz(g.axes[3] ?? 0), b = g.buttons.map((q) => q.pressed), hit = (i: number) => b[i] && !this.padPrev[i];
    if (lx || ly || rx || ry || b.some(Boolean)) this.use('pad'); if (this.device === 'pad') {
      if (this.enabled) { this.padMove = { x: lx, y: -ly }; this.turn(-rx * Math.abs(rx) * 3.4 * dt, -ry * Math.abs(ry) * 2.4 * dt); this.padRun = b[6] || b[10]; this.padJump = b[0]; if (hit(2)) this.on.act('e'); if (hit(3)) this.on.act('f'); if (hit(1)) this.cyclePosture(); if (hit(4)) { this.padTool = (this.padTool + this.toolCount - 1) % this.toolCount; this.on.select(this.padTool); } if (hit(5)) { this.padTool = (this.padTool + 1) % this.toolCount; this.on.select(this.padTool); } if (hit(7)) this.on.tool(this.padTool); if (hit(9)) this.on.pause(); }
      else { if (hit(12) || (ly < -0.6 && !(this.padPrev as unknown as { u?: boolean }).u)) this.on.menuPad('up'); if (hit(13) || (ly > 0.6 && !(this.padPrev as unknown as { d?: boolean }).d)) this.on.menuPad('down'); if (hit(0)) this.on.menuPad('ok'); if (hit(1) || hit(9)) this.on.menuPad('back'); } }
    this.padPrev = Object.assign(b, { u: ly < -0.6, d: ly > 0.6 });
  }
}
