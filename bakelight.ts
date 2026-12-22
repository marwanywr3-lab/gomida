/** Bakes soft bounced light into a small 3D grid (one bounce from the three lamps plus a dim night sky at the window). */
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { writeFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { newRoom } from '../tests/env.ts';
import { toWorld, v3 } from '../src/sim/math.ts';
const MIN = [-3.25, 0, -3.25], CELL = 0.09, DIM = [60, 33, 58], RAYS = 72;

function run(z0: number, z1: number) {
  const room = newRoom(); room.pose('room_door_open', 1);
  const pos: number[] = [], col: number[] = [], emi: number[] = [];
  room.nodes.forEach((n, i) => { // moving parts are left out, except that they would be dark boxes when shut
    if (n.mesh < 0 || (/_mesh$/.test(n.name) && !/window|chair|leaf/.test(n.name)) || n.name === 'pendant_lamp' || n.name === 'table_lamp' || n.name === 'wall_sconce') return;
    for (const p of room.meshes[n.mesh]) { const m = room.mats[p.mat]; if (m.blend || /glass/.test(m.name)) continue; for (let k = 0; k < p.idx.length; k++) { const j = p.idx[k] * 3, w = toWorld(room.world[i], v3(p.pos[j], p.pos[j + 1], p.pos[j + 2])); pos.push(w.x, w.y, w.z); if (k % 3 === 0) { col.push(m.color[0], m.color[1], m.color[2]); const e = m.emissive ?? [0, 0, 0]; emi.push(e[0], e[1], e[2]); } } }
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); const nt = pos.length / 9; const order = new Uint32Array(nt * 3).map((_, i) => i); g.setIndex(new THREE.BufferAttribute(order, 1));
  const bvh = new MeshBVH(g, { maxLeafSize: 6 } as never); const idx = g.index!.array;
  const lights = room.meta.lights.map((l) => { const c = new THREE.Color(l.color); return { p: new THREE.Vector3(...(l.position as [number, number, number])), c: [c.r, c.g, c.b].map((x) => x * l.suggested_intensity_candela) }; });
  const ray = new THREE.Ray(), sh = new THREE.Ray(), n = new THREE.Vector3(), hp = new THREE.Vector3();
  const dirs = Array.from({ length: RAYS }, (_, i) => { const y = 1 - (2 * (i + 0.5)) / RAYS, r = Math.sqrt(1 - y * y), a = i * 2.399963; return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r); });
  const out = new Float32Array(DIM[0] * DIM[1] * (z1 - z0) * 4); let o = 0;
  for (let z = z0; z < z1; z++) for (let y = 0; y < DIM[1]; y++) for (let x = 0; x < DIM[0]; x++, o += 4) {
    ray.origin.set(MIN[0] + (x + 0.5) * CELL, MIN[1] + (y + 0.5) * CELL, MIN[2] + (z + 0.5) * CELL); let r = 0, gg = 0, b = 0, back = 0;
    for (const d of dirs) {
      ray.direction.copy(d); const h = bvh.raycastFirst(ray, THREE.DoubleSide); if (!h) { r += 0.02; gg += 0.028; b += 0.05; continue; }
      const f = Math.floor(idx[h.faceIndex! * 3] / 3); n.copy(h.face!.normal); if (n.dot(d) > 0) { back++; n.negate(); }
      hp.copy(h.point).addScaledVector(n, 0.004); let lr = 0.05, lg = 0.05, lb = 0.06;
      for (const l of lights) { sh.origin.copy(hp); sh.direction.copy(l.p).sub(hp); const D = sh.direction.length(); sh.direction.divideScalar(D); const c = n.dot(sh.direction); if (c <= 0) continue; const s = bvh.raycastFirst(sh, THREE.DoubleSide, 0, D - 0.12); if (s) continue; const k = c / (D * D + 0.05) / Math.PI; lr += l.c[0] * k; lg += l.c[1] * k; lb += l.c[2] * k; }
      r += col[f * 3] * lr + emi[f * 3] * 0.55; gg += col[f * 3 + 1] * lg + emi[f * 3 + 1] * 0.55; b += col[f * 3 + 2] * lb + emi[f * 3 + 2] * 0.55;
    }
    out[o] = r / RAYS; out[o + 1] = gg / RAYS; out[o + 2] = b / RAYS; out[o + 3] = back / RAYS < 0.3 ? 1 : 0;
  }
  return out;
}
if (!isMainThread) { const { a, b } = workerData as { a: number; b: number }; parentPort!.postMessage(run(a, b)); }
else {
  const t = Date.now(); const mid = 27;
  const parts = await Promise.all([[0, mid], [mid, DIM[2]]].map(([a, b]) => new Promise<Float32Array>((ok, no) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: { a, b }, execArgv: ['--import', 'tsx'] }); w.on('message', ok); w.on('error', no); })));
  const F = new Float32Array(parts[0].length + parts[1].length); F.set(parts[0]); F.set(parts[1], parts[0].length);
  const N = DIM[0] * DIM[1] * DIM[2], at = (x: number, y: number, z: number) => (z * DIM[1] + y) * DIM[0] + x;
  for (let it = 0; it < 4; it++) { const G = F.slice(); for (let z = 0; z < DIM[2]; z++) for (let y = 0; y < DIM[1]; y++) for (let x = 0; x < DIM[0]; x++) { const i = at(x, y, z) * 4; if (F[i + 3]) continue; let c = 0; const s = [0, 0, 0]; for (const [a, b, d] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const X = x + a, Y = y + b, Z = z + d; if (X < 0 || Y < 0 || Z < 0 || X >= DIM[0] || Y >= DIM[1] || Z >= DIM[2]) continue; const j = at(X, Y, Z) * 4; if (F[j + 3]) { c++; for (let q = 0; q < 3; q++) s[q] += F[j + q]; } } if (c) { for (let q = 0; q < 3; q++) G[i + q] = s[q] / c; G[i + 3] = 1; } } F.set(G); }
  let max = 0; const B = Buffer.alloc(N * 4); const lum: number[] = []; for (let i = 0; i < N; i++) { lum.push(F[i * 4 + 1]); } lum.sort((a, b) => a - b); max = lum[Math.floor(N * 0.997)];
  for (let i = 0; i < N; i++) { for (let q = 0; q < 3; q++) B[i * 4 + q] = Math.round(255 * Math.sqrt(Math.min(1, F[i * 4 + q] / max))); B[i * 4 + 3] = 255; }
  const rgb = Buffer.alloc(N * 3); for (let i = 0; i < N; i++) B.copy(rgb, i * 3, i * 4, i * 4 + 3);
  writeFileSync(new URL('../assets/light.bin', import.meta.url), rgb); writeFileSync(new URL('../src/client/light.json', import.meta.url), JSON.stringify({ min: MIN, cell: CELL, dim: DIM, max }));
  console.log('light grid', DIM.join('x'), 'max', max.toFixed(3), 'median', lum[N >> 1].toFixed(4), Date.now() - t, 'ms');
}
