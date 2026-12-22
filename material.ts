import * as THREE from 'three';
import lightMeta from '../light.json';

/** Tileable greyscale patterns: r = wood grain, g = woven cloth, b = plaster/felt grain. Drawn in code, nothing downloaded. */
function patternTexture(): THREE.DataTexture {
  const N = 256, d = new Uint8Array(N * N * 4); const H = (x: number, y: number) => { let h = Math.imul(x & 255, 374761393) + Math.imul(y & 255, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const noise = (x: number, y: number, p: number) => { const m = (v: number) => ((v % p) + p) % p, xi = Math.floor(x), yi = Math.floor(y), f = (t: number) => t * t * (3 - 2 * t), u = f(x - xi), v = f(y - yi); return (H(m(xi), m(yi)) * (1 - u) + H(m(xi + 1), m(yi)) * u) * (1 - v) + (H(m(xi), m(yi + 1)) * (1 - u) + H(m(xi + 1), m(yi + 1)) * u) * v; };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4, u = x / N, v = y / N;
    const warp = noise(u * 4, v * 4, 4) * 0.9, rings = 0.5 + 0.5 * Math.sin((v * 14 + warp * 1.6 + noise(u * 2, v * 32, 32) * 0.7) * Math.PI * 2 * 0.5), fib = noise(u * 8, v * 128, 128);
    d[i] = 255 * (0.35 * rings + 0.4 * fib + 0.25 * noise(u * 4, v * 32, 32));
    const wx = Math.abs(Math.sin(u * Math.PI * 32)), wy = Math.abs(Math.sin(v * Math.PI * 32)), over = (Math.floor(u * 32) + Math.floor(v * 32)) % 2; d[i + 1] = 255 * (0.25 + 0.55 * (over ? wx : wy) + 0.2 * H(x, y));
    d[i + 2] = 255 * (0.5 * noise(u * 32, v * 32, 32) + 0.3 * noise(u * 64, v * 64, 64) + 0.2 * H(x + 7, y + 3)); d[i + 3] = 255;
  }
  const t = new THREE.DataTexture(d, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}
export interface Shared { gi: { value: THREE.Data3DTexture }; pat: { value: THREE.Texture }; giK: { value: number }; }
export function makeShared(bytes: Uint8Array): Shared {
  const [w, h, dd] = lightMeta.dim, n = w * h * dd, a = new Uint8Array(n * 4); for (let i = 0; i < n; i++) { a[i * 4] = bytes[i * 3]; a[i * 4 + 1] = bytes[i * 3 + 1]; a[i * 4 + 2] = bytes[i * 3 + 2]; a[i * 4 + 3] = 255; }
  const t = new THREE.Data3DTexture(a, w, h, dd); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true;
  return { gi: { value: t }, pat: { value: patternTexture() }, giK: { value: 1 } };
}
export type Surface = 'wood' | 'fabric' | 'smooth' | 'plaster' | 'metal' | 'glow' | 'clear' | 'knit';
const LOOK: Record<Surface, { rough: number; metal: number; ch: string; scale: number; amt: number }> = {
  wood: { rough: 0.6, metal: 0, ch: 'r', scale: 2.2, amt: 0.4 }, fabric: { rough: 0.95, metal: 0, ch: 'g', scale: 7, amt: 0.34 }, smooth: { rough: 0.45, metal: 0, ch: 'b', scale: 5, amt: 0.05 },
  plaster: { rough: 0.92, metal: 0, ch: 'b', scale: 1.6, amt: 0.09 }, metal: { rough: 0.32, metal: 0.75, ch: 'b', scale: 6, amt: 0.06 }, glow: { rough: 0.5, metal: 0, ch: 'b', scale: 1, amt: 0 }, clear: { rough: 0.2, metal: 0, ch: 'b', scale: 1, amt: 0 }, knit: { rough: 0.9, metal: 0, ch: 'g', scale: 26, amt: 0.4 },
};
/** One physically based material per kind of surface. Colour sits in the vertices, so everything of a kind can be a single draw. */
export function surfaceMaterial(s: Surface, sh: Shared, local = false, giBias = 0.07): THREE.MeshStandardMaterial {
  const L = LOOK[s], m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: L.rough, metalness: L.metal, side: s === 'knit' ? THREE.FrontSide : THREE.DoubleSide, shadowSide: THREE.DoubleSide });
  if (s === 'clear') { m.transparent = true; m.opacity = 0.45; m.depthWrite = false; }
  m.onBeforeCompile = (p) => {
    p.uniforms.uGi = sh.gi; p.uniforms.uPat = sh.pat; p.uniforms.uGiK = sh.giK;
    p.vertexShader = p.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying vec3 vWn; varying vec3 vPp; varying vec3 vPn;')
      .replace('#include <project_vertex>', `#include <project_vertex>\n vWp=(modelMatrix*vec4(transformed,1.0)).xyz; vWn=normalize(mat3(modelMatrix)*objectNormal); vPp=${local ? 'position' : 'vWp'}; vPn=${local ? 'normal' : 'vWn'};`);
    p.fragmentShader = p.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying vec3 vWn; varying vec3 vPp; varying vec3 vPn; uniform highp sampler3D uGi; uniform sampler2D uPat; uniform float uGiK;')
      .replace('#include <color_fragment>', `#include <color_fragment>\n #if ${L.amt > 0 ? 1 : 0}\n { vec3 w=pow(abs(normalize(vPn)),vec3(6.0)); w/=(w.x+w.y+w.z); float t=texture2D(uPat,vPp.zy*${L.scale.toFixed(2)}).${L.ch}*w.x+texture2D(uPat,vPp.xz*${L.scale.toFixed(2)}).${L.ch}*w.y+texture2D(uPat,vPp.xy*${L.scale.toFixed(2)}).${L.ch}*w.z; diffuseColor.rgb*=1.0+(t-0.5)*${L.amt.toFixed(2)}; }\n #endif`)
      .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>\n { vec3 gn=normalize(vWn)*(gl_FrontFacing?1.0:-1.0); vec3 q=(vWp+gn*${giBias.toFixed(3)}-vec3(${lightMeta.min.map((x) => x.toFixed(3)).join(',')}))/vec3(${lightMeta.dim.map((x) => (x * lightMeta.cell).toFixed(4)).join(',')}); vec3 g=texture(uGi,q).rgb; irradiance+=g*g*${(lightMeta.max * Math.PI).toFixed(4)}*uGiK+vec3(0.05,0.055,0.075); }`);
    if (s === 'glow') p.fragmentShader = p.fragmentShader.replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=diffuseColor.rgb*0.9; diffuseColor.rgb*=0.15;');
  };
  m.customProgramCacheKey = () => `${s}|${local}|${giBias}`; return m;
}
export function surfaceOf(mat: string): Surface {
  const k = mat.split('_')[0]; if (/^(wood|lacquer)/.test(k)) return k === 'wood' ? 'wood' : 'smooth'; if (k === 'fabric') return 'fabric'; if (k === 'metal' || k === 'chrome') return 'metal'; if (k === 'glow' || k === 'screen') return 'glow'; if (k === 'frosted') return 'clear'; if (k === 'wall' || k === 'paper' || k === 'tile') return 'plaster'; return 'smooth';
}
