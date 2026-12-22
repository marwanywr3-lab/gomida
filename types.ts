import type { V3 } from './math.ts';
export type Role = 'hider' | 'seeker';
export type Difficulty = 'easy' | 'normal' | 'hard';
export type SeekerTool = 'flash' | 'radar' | 'steth' | 'powder' | 'bell' | 'dash';
export type HiderTool = 'breath' | 'throw';
export type ToolId = SeekerTool | HiderTool;
export const SEEKER_TOOLS: SeekerTool[] = ['flash', 'radar', 'steth', 'powder', 'bell', 'dash'];
export const HIDER_TOOLS: HiderTool[] = ['breath', 'throw'];

/** The only thing a player, human or computer, can send. The sim decides what comes of it. */
export interface Command {
  seq: number;
  /** stick: right / forward, -1..1, relative to yaw */
  mx: number; mz: number;
  yaw: number; pitch: number;
  run: boolean; jump: boolean;
  posture: 0 | 1 | 2;
  /** one-shot requests; `target` is a stable id ("door:desk_drawer", "hide:hide_under_desk", "catch:p2", "exit") */
  act?: string;
  tool?: ToolId;
}
export const idle = (yaw = 0): Command => ({ seq: 0, mx: 0, mz: 0, yaw, pitch: 0, run: false, jump: false, posture: 0 });

export type Mode = 'ground' | 'air' | 'climb' | 'tween' | 'hidden' | 'caught';
export interface Tween { kind: 'mantle' | 'enter' | 'exit' | 'hang'; a: V3; b: V3; c: V3; t: number; dur: number; spot?: string; posture: 0 | 1 | 2 }
export interface ToolState { cd: number; uses: number; active: number; charge: number }
export interface PlayerState {
  id: string; name: string; color: number; role: Role; ai: boolean;
  pos: V3; vel: V3; yaw: number; pitch: number; face: number;
  posture: 0 | 1 | 2; mode: Mode; wall: V3; ride: string | null; airT: number; climbCd: number;
  tween: Tween | null; spot: string | null; entry: V3 | null; searching: { spot: string; t: number } | null;
  /** seconds since the last open/close, for the reach animation */
  handT: number; catchT: number; stride: number; safe: V3; speed: number;
  tools: Record<string, ToolState>;
}
export interface OpenState { id: string; p: number; target: 0 | 1; blocked: number }
export interface Footprint { by: string; pos: V3; yaw: number; t: number }
export interface Bell { id: string; pos: V3; ready: number }
export interface Thrown { id: string; by: string; pos: V3; vel: V3; live: boolean; t: number }
export type Phase = 'hide' | 'seek' | 'roundEnd' | 'matchEnd';

export type GameEvent =
  | { k: 'noise'; pos: V3; r: number; kind: string; by: string }
  | { k: 'door'; id: string; open: boolean; pos: V3; by: string }
  | { k: 'phase'; phase: Phase }
  | { k: 'caught'; id: string; by: string; pos: V3 }
  | { k: 'hide'; id: string; spot: string } | { k: 'exit'; id: string; spot: string }
  | { k: 'searched'; by: string; spot: string; found: boolean }
  | { k: 'tool'; by: string; tool: ToolId; ok: boolean }
  | { k: 'radar'; by: string; dir: number | null }
  | { k: 'steth'; by: string; pos: V3 | null; strength: number }
  | { k: 'powder'; by: string; prints: Footprint[] }
  | { k: 'bell'; id: string; pos: V3 }
  | { k: 'jump' | 'land'; id: string; pos: V3 };

/** Whole match as plain JSON: this is what a server would store or send. */
export interface GameState {
  tick: number; phase: Phase; time: number; round: number; rng: number;
  players: PlayerState[]; doors: OpenState[]; prints: Footprint[]; bells: Bell[]; thrown: Thrown[];
  wins: { hider: number; seeker: number }; results: RoundResult[]; nextId: number;
}
export interface RoundResult { winner: Role; caught: string[]; time: number }
