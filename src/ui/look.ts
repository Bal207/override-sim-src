// What surfaces are made of and what lights them, the same for all three games. Everything here is made in code: no picture files.
// The models have no texture coordinates, so the fine grain is laid on from the side each surface faces, in the part's own frame.
import * as THREE from 'three';

// ---------- picture quality ----------
export type Quality = 'auto' | 'high' | 'low';
/** What each step costs: sharpness (pixels per point at most), shadow map size, contact shade under things, surface grain. Best first. Shadows are drawn in every picture on all of them: drawn less often, they trail behind whatever moves. */
export const STEPS = [{ sharp: 2, shadow: 4096, shade: true, grain: true }, { sharp: 1.5, shadow: 2048, shade: true, grain: true }, { sharp: 1, shadow: 1536, shade: false, grain: false }, { sharp: 0.75, shadow: 1024, shade: false, grain: false }] as const;
/** The step to begin with, from the name of the graphics card: a weak one should not have to stutter first. */
export const firstStep = (card: string) => /swiftshader|llvmpipe|software|basic render/i.test(card) ? STEPS.length - 1 : /mali|adreno|powervr|intel(?!.*\barc\b)/i.test(card) ? 1 : 0;
const KEY = 'override-sim-quality', heard: (() => void)[] = [], store = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };
let choice: Quality = (() => { try { const v = store()?.getItem(KEY); return v === 'low' || v === 'high' ? v : 'auto'; } catch { return 'auto'; } })();
export const quality = () => choice;
export function setQuality(q: Quality) { choice = q; try { if (q === 'auto') store()?.removeItem(KEY); else store()?.setItem(KEY, q); } catch { /* storage blocked: lasts until the page closes */ } heard.forEach(f => f()); }
export const onQuality = (f: () => void) => { heard.push(f); };
/** Picks the step by itself: one down whenever most of 45 pictures come late. When even the last step does not help, something else is slow
 *  (or the screen only shows 30 pictures a second), so the better picture comes back and stays. */
export class Pace {
  step = 0; private late = 21; private times: number[] = []; private skip = 45; private top = 0; private first = 0; private done = false;
  reset(step = 0) { this.step = this.top = step; this.times = []; this.skip = 45; this.first = 0; this.done = false; }
  /** Takes the time since the last picture, in ms. True when the step has changed. */
  tick(ms: number): boolean {
    if (this.done || ms >= 250) return false; if (this.skip > 0) { this.skip--; return false; } // a hidden page or a match being set up says nothing
    this.times.push(ms); if (this.times.length < 45) return false; const mid = this.times.sort((a, b) => a - b)[22]; this.times = [];
    if (mid <= this.late) return false;
    if (this.step < STEPS.length - 1) { this.first ||= mid; this.step++; this.skip = 15; return true; }
    this.done = true; if (!this.first || mid <= this.first * 0.9) return false; this.step = this.top; return true;
  }
}

// ---------- surfaces ----------
export type Kind = 'plastic' | 'rubber' | 'metal' | 'foam' | 'wall' | 'tape' | 'clear';
/** size of the grain pattern in metres, how much it tilts the surface, how much it changes the shine */
const GRAIN: Record<Kind, [number, number, number]> = { plastic: [0.03, 0.042, 0.1], rubber: [0.022, 0.19, 0.1], metal: [0.03, 0.065, 0.07], foam: [0.045, 0.55, 0.08], wall: [0.04, 0.05, 0.1], tape: [0.03, 0.07, 0.1], clear: [0, 0, 0] };
/** How much the broad grain changes colour, adds dust and smudges the shine: colour mottle, broad colour drift, dust, roughness patches. */
const WEATHER: Record<Kind, [number, number, number, number]> = { plastic: [0.05, 0.08, 0.03, 0.08], rubber: [0.06, 0.07, 0.02, 0.1], metal: [0.06, 0.09, 0.02, 0.08], foam: [0.04, 0.06, 0, 0.05], wall: [0.05, 0.09, 0.04, 0.1], tape: [0.02, 0.02, 0, 0.02], clear: [0, 0, 0, 0] };
let grainMap: THREE.DataTexture | null = null;
/** Red and green: slope of a fine bumpy surface. Blue: patches of more and less shine. Repeats without a seam. */
function grain() {
  if (grainMap) return grainMap; const N = 256, M = N - 1; let seed = 7; const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const noise = (cells: number) => { const g = Float32Array.from({ length: cells * cells }, rnd), at = (x: number, y: number) => g[(y % cells) * cells + (x % cells)]; return (x: number, y: number) => { const u = (x * cells) / N, v = (y * cells) / N, i = Math.floor(u), j = Math.floor(v), s = (t: number) => t * t * (3 - 2 * t), a = s(u - i), b = s(v - j); return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b; }; };
  const n = [[128, 0.5], [64, 0.35], [32, 0.15]].map(([c, w]) => [noise(c), w] as const), p = [[8, 0.6], [24, 0.4]].map(([c, w]) => [noise(c), w] as const), H = new Float32Array(N * N), d = new Uint8Array(N * N * 4), sum = (l: typeof n, x: number, y: number) => l.reduce((s, [f, w]) => s + f(x, y) * w, 0);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) H[y * N + x] = sum(n, x, y);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = (y * N + x) * 4, h = (a: number, b: number) => H[(b & M) * N + (a & M)], c = (v: number) => Math.max(0, Math.min(255, Math.round(127.5 + v * 255))); d[i] = c(h(x + 1, y) - h(x - 1, y)); d[i + 1] = c(h(x, y + 1) - h(x, y - 1)); d[i + 2] = c(sum(p, x, y) - 0.5); d[i + 3] = 255; }
  const t = (grainMap = new THREE.DataTexture(d, N, N)); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}
/** Shared by every surface: 1 with grain, 0 without. */ const grainOn = { value: 1 };
export const showGrain = (on: boolean) => { grainOn.value = on ? 1 : 0; };
export interface Ground { map: { value: THREE.Texture | null }; on: { value: number }; half: { value: number } }
/** Gives a material its fine surface. Safe to call twice. `ground` lets things lying flat take the shade under what stands on them. */
export function dress<M extends THREE.Material>(m: M, kind?: Kind, ground?: Ground): M {
  if (!(m instanceof THREE.MeshStandardMaterial) || m.userData.kind) return m;
  const k: Kind = kind ?? (m.transparent && !m.map ? 'clear' : m.polygonOffset ? 'tape' : m.metalness > 0.5 ? 'metal' : m.roughness > 0.74 ? 'rubber' : 'plastic'); m.userData.kind = k; const [size, tilt, shine] = GRAIN[k], [mottle, broad, dust, smudge] = WEATHER[k], flat = !!ground && (k === 'foam' || k === 'tape');
  if (k === 'clear') { m.envMapIntensity = 1.6; m.roughness = Math.min(m.roughness, 0.1); return m; }
  m.customProgramCacheKey = () => `look${flat ? '-flat' : ''}${k === 'foam' ? '-foam' : ''}`;
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, { uGrain: { value: grain() }, uGrainOn: grainOn, uFine: { value: new THREE.Vector3(1 / size, tilt, shine) } }); if (flat) Object.assign(s.uniforms, { uShade: ground.map, uShadeOn: ground.on, uHalf: ground.half });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLookP, vLookN, vLookX, vLookY, vLookW;').replace('#include <project_vertex>', `#include <project_vertex>
      vLookP = position; vLookN = normal; mat3 lookM = mat3( modelMatrix );
      vec4 lookW = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        lookM = lookM * mat3( instanceMatrix ); lookW = instanceMatrix * lookW;
      #endif
      vLookW = ( modelMatrix * lookW ).xyz; vLookX = mat3( viewMatrix ) * lookM[ 0 ]; vLookY = mat3( viewMatrix ) * lookM[ 1 ];`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vLookP, vLookN, vLookX, vLookY, vLookW; uniform sampler2D uGrain; uniform float uGrainOn; uniform vec3 uFine;
      ${flat ? 'uniform sampler2D uShade; uniform float uShadeOn, uHalf;' : ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      {
        vec3 dpx = dFdx( vLookP ) * uFine.x, dpy = dFdy( vLookP ) * uFine.x;
        if ( uGrainOn > 0.5 ) {
          vec3 a = abs( vLookN ), q = vLookP * uFine.x, X = normalize( vLookX ), Y = normalize( vLookY ), Z = cross( X, Y ), T = X, B = Y; vec2 uv = q.xy, gx = dpx.xy, gy = dpy.xy;
          if ( a.x > a.y && a.x > a.z ) { uv = q.yz; gx = dpx.yz; gy = dpy.yz; T = Y; B = Z; } else if ( a.y > a.z ) { uv = q.xz; gx = dpx.xz; gy = dpy.xz; B = Z; }
          vec3 g = textureGrad( uGrain, uv, gx, gy ).xyz - 0.5;
          vec3 b = textureGrad( uGrain, uv * 0.37 + vec2( 0.13, 0.41 ), gx * 0.37, gy * 0.37 ).xyz - 0.5;
          normal = normalize( normal - ( T * g.x + B * g.y ) * uFine.y * 2.0 );
          roughnessFactor = clamp( roughnessFactor + g.z * uFine.z * 2.0 + b.z * ${smudge.toFixed(2)}, 0.05, 1.0 );
          diffuseColor.rgb *= 1.0 + g.z * ${mottle.toFixed(2)} + b.z * ${broad.toFixed(2)} + b.x * ${dust.toFixed(2)};
          ${k === 'wall' ? 'diffuseColor.rgb *= 1.0 - ( 1.0 - smoothstep( 0.0, 0.5, vLookW.z ) ) * ( 0.07 + max( 0.0, b.y ) * 0.10 );' : ''}
          ${k === 'foam' ? 'vec2 tile = floor( vLookW.xy / 0.6096 ); diffuseColor.rgb *= 1.0 + ( g.x + g.y ) * 0.22 + ( fract( sin( dot( tile, vec2( 12.99, 78.23 ) ) ) * 43758.5 ) - 0.5 ) * 0.05;' : ''}
        }
      }`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
      {
        ${flat ? `float open = 1.0;
        if ( uShadeOn > 0.5 ) {
          vec2 uv = vec2( - vLookW.x, vLookW.y ) / ( uHalf * 2.0 ) + 0.5; /* seen from below, x runs the other way */ float s = 0.0;
          s += textureLod( uShade, uv, 2.0 ).r * 0.3 + textureLod( uShade, uv, 3.3 ).r * 0.4 + textureLod( uShade, uv, 4.6 ).r * 0.5; s *= 1.15;
          vec2 e = uHalf - abs( vLookW.xy ); float w = 0.32 * ( exp( - max( e.x, 0.0 ) / 0.07 ) + exp( - max( e.y, 0.0 ) / 0.07 ) );
          open = mix( ( 1.0 - min( 0.9, s ) ) * ( 1.0 - min( 0.55, w ) ), 1.0, smoothstep( 0.004, 0.02, vLookW.z ) ); /* not for stickers up on the wall */
        }
        reflectedLight.indirectDiffuse *= open; reflectedLight.indirectSpecular *= open; reflectedLight.directDiffuse *= mix( 1.0, open, 0.55 );` : `float open = 1.0 - 0.45 * exp( - max( vLookW.z, 0.0 ) / 0.026 );
        reflectedLight.indirectDiffuse *= open; reflectedLight.indirectSpecular *= open;`}
      }`);
  };
  return m;
}
/** Dresses everything in a group by what its materials say they are. */
export const dressAll = (o: THREE.Object3D, ground?: Ground) => o.traverse(x => { if (x instanceof THREE.Mesh) for (const m of [x.material].flat()) dress(m, undefined, ground); });

// ---------- light ----------
/** A sports hall for reflections: grey walls, rows of warm and cool lamps, windows on one side and dark stands on the other. z is up. Neutral, so colours stay true. */
export function hall(r: THREE.WebGLRenderer): THREE.Texture {
  const s = new THREE.Scene(), all: THREE.Mesh[] = [], put = (w: number, d: number, h: number, x: number, y: number, z: number, v: number | number[], side: THREE.Side = THREE.FrontSide) => { const l = [v].flat(), c = l.length === 3 ? new THREE.Color(l[0], l[1], l[2]) : new THREE.Color(l[0], l[0], l[0]), o = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), new THREE.MeshBasicMaterial({ color: c, side })); o.position.set(x, y, z); s.add(o); all.push(o); };
  put(24, 24, 10, 0, 0, 3.6, 0.72, THREE.BackSide); put(24, 24, 0.1, 0, 0, -1.3, 0.16); put(24, 24, 0.1, 0, 0, 8.7, 0.28);
  for (const y of [-7.2, -3.6, 0, 3.6, 7.2]) put(15, 0.26, 0.06, 0, y, 8.35, [7.5, 7.2, 6.8]); // long ceiling strips
  for (const x of [-7.5, -2.5, 2.5, 7.5]) for (const y of [-5, 0, 5]) put(1.4, 0.5, 0.08, x, y, 8.3, [9.5, 9.1, 8.4]); // high-bay panels, a little warm
  for (const y of [-6, -2, 2, 6]) put(0.08, 3.1, 2.6, -11.8, y, 4.3, [3.2, 3.5, 3.9]); // tall cool windows
  put(0.08, 14, 2.1, 11.8, 0, 5.1, [1.6, 1.45, 1.25]); // warm wall on the other side
  for (let i = 0; i < 5; i++) put(18, 0.45, 0.35 + i * 0.22, 0, 9.6 + i * 0.55, 0.2 + i * 0.22, [0.055 + i * 0.012, 0.06 + i * 0.012, 0.065 + i * 0.012]); // dark stands
  for (let i = 0; i < 4; i++) put(18, 0.45, 0.3 + i * 0.18, 0, -9.8 - i * 0.5, 0.2 + i * 0.18, [0.08 + i * 0.01, 0.082 + i * 0.01, 0.085 + i * 0.01]);
  for (const x of [-5, 0, 5]) put(0.12, 5.5, 2.2, x, 11.7, 4.6, [0.32, 0.35, 0.38]); // far wall panels
  put(16, 0.1, 1.1, 0, 11.7, 1.8, 0.42); put(16, 0.1, 0.07, 0, 11.7, 3.2, 1.6); // wall bands catch metal edges
  const pm = new THREE.PMREMGenerator(r), t = pm.fromScene(s, 0.02, 0.1, 40).texture; pm.dispose(); for (const o of all) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } return t;
}
/** Draws how close everything stands to the floor, seen from below. The floor reads it, softened, as the shade in the gap under things. */
export class Shade {
  readonly ground: Ground; private to = new THREE.WebGLRenderTarget(1024, 1024, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter }); private cam: THREE.OrthographicCamera; private black = new THREE.Color(0); private old = new THREE.Color();
  private mat = new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader: 'varying float vZ; void main() { vec4 p = vec4( position, 1.0 );\n#ifdef USE_INSTANCING\n p = instanceMatrix * p;\n#endif\n p = modelMatrix * p; vZ = p.z; gl_Position = projectionMatrix * viewMatrix * p; }', fragmentShader: 'varying float vZ; void main() { float k = clamp( 1.0 - vZ / 0.16, 0.0, 1.0 ); k = k * k * ( 3.0 - 2.0 * k ); gl_FragColor = vec4( vec3( k ), 1.0 ); }' });
  constructor(half: number) { this.ground = { map: { value: this.to.texture }, on: { value: 1 }, half: { value: half } }; const c = (this.cam = new THREE.OrthographicCamera(-half, half, half, -half, 0, 0.2)); c.position.z = -0.01; c.up.set(0, 1, 0); c.lookAt(0, 0, 1); c.layers.set(SHADE_LAYER); c.updateMatrixWorld(); }
  draw(r: THREE.WebGLRenderer, s: THREE.Scene) {
    const bg = s.background, fog = s.fog, a = r.getClearAlpha(), over = s.overrideMaterial, auto = r.shadowMap.autoUpdate, due = r.shadowMap.needsUpdate, tone = r.toneMapping; r.getClearColor(this.old); s.background = null; s.fog = null; s.overrideMaterial = this.mat; r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = false; r.toneMapping = THREE.NoToneMapping; r.setClearColor(this.black, 1); r.setRenderTarget(this.to); r.clear(); r.render(s, this.cam);
    r.setRenderTarget(null); r.setClearColor(this.old, a); s.background = bg; s.fog = fog; s.overrideMaterial = over; r.shadowMap.autoUpdate = auto; r.shadowMap.needsUpdate = due; r.toneMapping = tone;
  }
}
/** Only what throws a shadow is drawn from below. */
export const SHADE_LAYER = 1;
export const shades = (o: THREE.Object3D) => o.traverse(x => { if (x instanceof THREE.Mesh && x.castShadow) x.layers.enable(SHADE_LAYER); });
