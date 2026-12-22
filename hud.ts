import type { GameState, PlayerState, Role } from '../../sim/types.ts';
import { HIDER_TOOLS, SEEKER_TOOLS } from '../../sim/types.ts';
import type { Choice } from '../../sim/game.ts';
import { REACH } from '../../sim/config.ts';
import { wrap } from '../../sim/math.ts';
import { icon } from './icons.ts';
import { Key, t } from './text.ts';
import type { Device } from '../input.ts';

/** Play screen: time, tools, one or two context buttons. Nothing else unless it is needed. */
export class Hud {
  el = document.createElement('div'); private q = <T extends HTMLElement>(s: string) => this.el.querySelector(s) as T; private toolEls: HTMLElement[] = []; private role: Role | null = null; private sayT = 0; private radarYaw: number | null = null; private radarT = 0; private earT = 0; private earYaw = 0; private earK = 0; private dev: Device = 'keys'; private cache = new Map<HTMLElement, string>(); beat = 0;
  constructor(root: HTMLElement, private on: { press: (k: 'e' | 'f') => void; tool: (i: number) => void; pause: () => void; jump: (v: boolean) => void; duck: () => void }) {
    this.el.className = 'hud'; this.el.hidden = true;
    this.el.innerHTML = `<div class="slit"></div><div class="vein"></div><div class="dirw rd"></div><div class="dirw er"></div><div class="srch"><i></i></div><div class="heart">${icon('heart')}</div>
      <div class="clock lab"><span class="tm">0:00</span><small></small><div class="pips"></div></div><button class="pz lab" aria-label="pause">${icon('pause')}</button><div class="tools"></div>
      <div class="asks"><button class="ask lab main"></button><button class="ask lab door"></button></div>
      <div class="touch"><button class="rnd lab b-duck"></button><button class="rnd lab b-jump">${icon('jump')}</button></div><div class="say lab"></div><div class="blind"><h2></h2><b></b><p></p></div>`;
    root.appendChild(this.el); const wedge = (c: string, w: number) => { const a = w / 2, r1 = 84, r2 = 98, p = (r: number, x: number) => `${100 + Math.sin(x) * r} ${100 - Math.cos(x) * r}`; return `<svg viewBox="0 0 200 200"><path d="M${p(r1, -a)}A${r1} ${r1} 0 0 1 ${p(r1, a)}L${p(r2, a)}A${r2} ${r2} 0 0 0 ${p(r2, -a)}z" fill="${c}" stroke="#1d2740" stroke-width="1.5"/></svg>`; };
    this.q('.rd').innerHTML = wedge('#f0b02f', 0.75); this.q('.er').innerHTML = wedge('#7fe3d8', 0.4);
    const tap = (e: HTMLElement, f: () => void) => { e.addEventListener('pointerdown', (v) => { v.preventDefault(); v.stopPropagation(); f(); }); e.addEventListener('touchstart', (v) => v.stopPropagation(), { passive: true }); };
    tap(this.q('.pz'), this.on.pause); tap(this.q('.ask.door'), () => this.on.press('e')); tap(this.q('.ask.main'), () => this.on.press('f')); tap(this.q('.b-duck'), this.on.duck);
    const j = this.q('.b-jump'); tap(j, () => { this.on.jump(true); j.classList.add('dn'); }); for (const n of ['pointerup', 'pointercancel', 'pointerleave']) j.addEventListener(n, () => { this.on.jump(false); j.classList.remove('dn'); });
  }
  show(v: boolean) { this.el.hidden = !v; if (!v) { this.sayT = 0; this.q('.say').classList.remove('on'); this.slit(false, false); this.radarT = this.earT = 0; this.q('.rd').classList.remove('on'); this.q('.er').classList.remove('on'); this.heart(0, false); this.role = null; } }
  device(d: Device) { this.dev = d; this.cache.clear(); }
  private set(e: HTMLElement, html: string) { if (this.cache.get(e) !== html) { this.cache.set(e, html); e.innerHTML = html; } }
  setRole(r: Role) {
    this.role = r; const list = r === 'seeker' ? SEEKER_TOOLS : HIDER_TOOLS, box = this.q('.tools'); box.innerHTML = ''; this.cache.clear();
    this.toolEls = list.map((id, i) => { const b = document.createElement('button'); b.className = 'tool lab'; b.setAttribute('aria-label', t(id as Key)); b.title = t(id as Key); b.innerHTML = `<span class="key">${i + 1}</span>${icon(id)}<span class="n"></span><span class="cd"></span>${id === 'flash' ? '<span class="bar"></span>' : ''}`; b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.on.tool(i); }); b.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true }); box.appendChild(b); return b; });
    this.q('.blind h2').textContent = t('counting'); this.q('.blind p').textContent = t('countD');
  }
  select(i: number) { this.toolEls.forEach((e, k) => e.classList.toggle('sel', k === i)); }
  say(html: string, sec: number) { const e = this.q('.say'); e.innerHTML = html; e.classList.add('on'); this.sayT = sec; }
  radar(yaw: number) { this.radarYaw = yaw; this.radarT = 4.5; }
  ear(yaw: number, k: number) { this.earYaw = yaw; this.earK = k; this.earT = 0.7; }
  slit(on: boolean, narrow: boolean) { const e = this.q('.slit'); e.classList.toggle('on', on); e.classList.toggle('wide', !narrow); }
  heart(k: number, beat: boolean) { const h = this.q('.heart'); h.style.opacity = k > 0.02 ? '1' : '0'; if (beat) this.beat = 1; this.beat = Math.max(0, this.beat - 0.06); h.style.transform = `scale(${1 + this.beat * 0.28})`; this.q('.vein').style.opacity = String(k * 0.5 * (0.35 + this.beat * 0.65)); }
  update(S: GameState, me: PlayerState, door: Choice | null, main: Choice | null, yaw: number, dt: number, posture: number) {
    const s = Math.ceil(S.time), endless = S.time > 9e4 || S.time === 0 && S.phase === 'hide'; const ck = this.q('.clock'); ck.style.visibility = endless ? 'hidden' : 'visible'; this.set(this.q('.tm'), S.phase === 'roundEnd' ? '–' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`); ck.classList.toggle('hot', S.phase === 'seek' && s <= 20);
    const hs = S.players.filter((p) => p.role === 'hider'), left = hs.filter((p) => p.mode !== 'caught').length; this.set(this.q('.clock small'), `${t('round')} ${S.round}${hs.length > 1 ? `<br>${t('left')} ${left}` : ''}`); this.set(this.q('.pips'), S.results.map((r) => `<i class="${r.winner === me.role ? 'w' : 'l'}"></i>`).join(''));
    const blind = me.role === 'seeker' && S.phase === 'hide' && !endless, b = this.q('.blind'); b.classList.toggle('on', blind); if (blind) this.set(this.q('.blind b'), String(s));
    const ids = me.role === 'seeker' ? SEEKER_TOOLS : HIDER_TOOLS; ids.forEach((id, i) => { const u = me.tools[id], e = this.toolEls[i]; if (!e) return; const waiting = u.cd > 0.05 && u.active <= 0; e.classList.toggle('wait', waiting); e.classList.toggle('act', u.active > 0); e.classList.toggle('out', u.uses === 0 && u.active <= 0); if (waiting) this.set(e.querySelector('.cd')!, String(Math.ceil(u.cd))); this.set(e.querySelector('.n')!, u.uses >= 0 ? String(u.uses) : u.active > 0 && id !== 'flash' ? String(Math.ceil(u.active)) : ''); if (id === 'flash') (e.querySelector('.bar') as HTMLElement).style.transform = `scaleX(${u.charge.toFixed(2)})`; });
    const K = this.dev === 'pad' ? ['X', 'Y'] : ['E', 'F'], put = (e: HTMLElement, c: Choice | null, k: string) => { e.classList.toggle('on', !!c); e.classList.toggle('hot', c?.kind === 'catch'); if (c) this.set(e, `<kbd>${k}</kbd>${icon(c.kind)}<span>${t(c.kind)}</span>`); };
    put(this.q('.ask.door'), me.searching ? null : door, K[0]); put(this.q('.ask.main'), me.searching ? null : main, K[1]); this.set(this.q('.b-duck'), icon('p' + ((posture + 1) % 3)));
    const sr = this.q('.srch'); sr.style.display = me.searching ? 'block' : 'none'; if (me.searching) (sr.firstElementChild as HTMLElement).style.width = `${(me.searching.t / REACH.search) * 100}%`;
    if (this.sayT > 0) { this.sayT -= dt; if (this.sayT <= 0) this.q('.say').classList.remove('on'); }
    const spin = (e: HTMLElement, y: number) => { e.style.transform = `rotate(${-wrap(y - yaw)}rad)`; }; this.radarT -= dt; const r = this.q('.rd'); r.classList.toggle('on', this.radarT > 0); if (this.radarYaw !== null && this.radarT > 0) spin(r, this.radarYaw);
    this.earT -= dt; const er = this.q('.er'); er.classList.toggle('on', this.earT > 0); if (this.earT > 0) { spin(er, this.earYaw); er.style.opacity = String(0.35 + this.earK * 0.65); } else er.style.opacity = '';
  }
}
