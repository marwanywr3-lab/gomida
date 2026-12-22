/** Every tunable number of the game rules. Lengths in metres, times in seconds. */
export const TICK = 1 / 60;
export const BODY = {
  /** total height for standing / crouching / lying */
  h: [0.25, 0.155, 0.068],
  r: [0.04, 0.04, 0.032],
  /** full body length when lying down */
  length: 0.25,
};
export const MOVE = {
  walk: 0.55, run: 0.98, crouch: 0.32, prone: 0.2, climb: 0.42, climbSide: 0.3,
  accel: 7, airAccel: 3, gravity: 7.5, jump: 1.82, step: 0.045, skin: 0.004,
  climbReach: 0.1, seekerBoost: 1.04,
};
export const REACH = { door: 0.2, spot: 0.27, catch: 0.23, search: 0.9 };
export interface Rules { hideTime: number; seekTime: number; rounds: number; hiders: number }
export const DEFAULT_RULES: Rules = { hideTime: 30, seekTime: 180, rounds: 3, hiders: 1 };
export const TOOLS = {
  flash: { drain: 1 / 25, charge: 1 / 60, range: 2.2, cone: 0.42 },
  radar: { cd: 30, noise: 0.35 },
  steth: { cd: 20, dur: 5, range: 1.5 },
  powder: { uses: 2, memory: 10, show: 12, range: 2.5, cd: 1 },
  bell: { uses: 2, range: 0.3, rearm: 6, cd: 1 },
  dash: { cd: 15, dur: 2, mult: 1.65 },
  breath: { dur: 4, cd: 9 },
  throw: { uses: 2, cd: 1.5, speed: 2.3, noise: 3 },
};
/** how far (m) each sound carries for a normal listener */
export const NOISE = { walk: 0.8, run: 1.7, crouch: 0.28, prone: 0.12, climb: 0.55, land: 1.1, door: 1.9, roomdoor: 6, hide: 0.5, search: 1.2, bell: 6, throw: 3 };
