import RAPIER from '@dimforge/rapier3d-compat';
import { readFileSync } from 'node:fs';
import { Room } from '../src/sim/room.ts';
await RAPIER.init();
const root = new URL('../assets/', import.meta.url);
const b = readFileSync(new URL('hide_and_seek_room.glb', root));
export const glb = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
export const meta = JSON.parse(readFileSync(new URL('hide_and_seek_room.json', root), 'utf8'));
export const newRoom = () => new Room(glb, meta);
