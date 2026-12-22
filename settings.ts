export type Quality = 'auto' | 'low' | 'medium' | 'high';
export interface Settings { lang: 'ar' | 'en'; sens: number; volume: number; quality: Quality; btn: number; haptics: boolean; invertY: boolean; hideTime: number; seekTime: number; rounds: number; seenHelp: boolean }
const D: Settings = { lang: 'ar', sens: 1, volume: 0.8, quality: 'auto', btn: 1, haptics: true, invertY: false, hideTime: 30, seekTime: 180, rounds: 3, seenHelp: false };
const KEY = 'ghummaidha.settings';
export const settings: Settings = { ...D };
try { const s = JSON.parse(localStorage.getItem(KEY) ?? '{}'); for (const k of Object.keys(D) as (keyof Settings)[]) if (typeof s[k] === typeof D[k]) (settings as unknown as Record<string, unknown>)[k] = s[k]; } catch { /* private mode or no storage: defaults are fine */ }
export const saveSettings = () => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* same */ } };
