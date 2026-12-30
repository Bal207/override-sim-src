// Three.js view of the field. World space matches the simulator: metres, +x right, +y away from the audience, +z up.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HALF, IN, LOADERS, QUADS, quadAlliance, type Color } from '../core/field.ts';
import { wheels, type RobotConfig } from '../core/robot.ts';
import { mountOrigin, robotTree, type Geom } from '../core/parts.ts';
import { MAT, STEEL, loadVex, metal, part, sensorBody, wheel } from './vex.ts';
import { STEPS, Pace, firstStep, Shade, dress, dressAll, hall, onQuality, quality, shades, showGrain } from './look.ts';
import { smooth } from './shape.ts';
import { cadObject } from './cad.ts';
import { Playback, type Stamp } from './playback.ts';
import type { FromWorker } from '../worker/protocol.ts';
import { Effects, effectsOn } from './effects.ts';
import type { Cheer } from './cheer.ts';
import { UIS, uiOf, type GameUi, type Piece } from './games.ts';

export type { View }; import type { View } from './controls.ts';
export const PIN_COLORS: Record<Color, string> = { R: '#d0122c', B: '#0086cf', Y: '#f6d200' };
export const PLAN_HALF = 2.02; // metres from centre to the edge of the plan view
type Beams = [number[], number[]][];
/** Pieces below this height are not on show: they wait beside the field (HIDDEN in worker/picture.ts). */
const GONE = -1;
type Ready = Extract<FromWorker, { t: 'ready' }>;
const V = THREE.Vector3;
const std = (color: string, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0, ...o });

/** The wall is square, but in the CAD export the faces around its holes are a few degrees off, which shows as stars in the light. */
function square(g: THREE.BufferGeometry) { const n = g.attributes.normal; for (let i = 0; i < n.count; i++) { const v = [n.getX(i), n.getY(i), n.getZ(i)], k = v.findIndex(x => Math.abs(x) > 0.88); if (k >= 0) n.setXYZ(i, ...([0, 1, 2].map(j => (j === k ? Math.sign(v[k]) : 0)) as [number, number, number])); } }
// ---------- foam floor mats ----------
/** Each texture holds two by two mats, so the four mats of the field are not copies of one picture. */
const TILE_N = 1024, TILE_S = TILE_N / 2;
const hash2 = (x: number, y: number, c: number) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(c, 1442695041); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function valueNoise(x: number, y: number, cells: number, seed: number) { const u = (x * cells) / TILE_N, v = (y * cells) / TILE_N, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, s = (t: number) => t * t * (3 - 2 * t), A = s(a), B = s(b), at = (p: number, q: number) => hash2(((p % cells) + cells) % cells, ((q % cells) + cells) % cells, seed); return (at(i, j) * (1 - A) + at(i + 1, j) * A) * (1 - B) + (at(i, j + 1) * (1 - A) + at(i + 1, j + 1) * A) * B; }
const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
interface TilePictures { color: HTMLCanvasElement; height: HTMLCanvasElement; rough: HTMLCanvasElement }
let tileCache: TilePictures | null = null;
/** Albedo, height and roughness pictures of worn EVA foam mats: colour speckle, moulded teeth, soft scuffs and dirt in the seams. */
function tileMaps(): TilePictures {
  if (tileCache) return tileCache; const canvas = () => { const c = document.createElement('canvas'); c.width = c.height = TILE_N; return c; }, color = canvas(), height = canvas(), rough = canvas(), gc = color.getContext('2d')!, hc = height.getContext('2d')!, rc = rough.getContext('2d')!;
  const ic = gc.createImageData(TILE_N, TILE_N), ih = hc.createImageData(TILE_N, TILE_N), ir = rc.createImageData(TILE_N, TILE_N);
  for (let y = 0; y < TILE_N; y++) for (let x = 0; x < TILE_N; x++) {
    const i = (y * TILE_N + x) * 4, tx = (x / TILE_S) | 0, ty = (y / TILE_S) | 0, fine = hash2(x, y, 1) * 2 - 1, grain = valueNoise(x, y, 96, 2) * 2 - 1, mott = valueNoise(x, y, 16, 3) * 2 - 1, broad = valueNoise(x, y, 4, 4) * 2 - 1, tile = hash2(tx, ty, 5) * 2 - 1;
    const tone = 1 + tile * 0.03 + mott * 0.018 + broad * 0.012 + fine * 0.022 + grain * 0.012;
    ic.data[i] = byte(148 * tone); ic.data[i + 1] = byte(153 * tone); ic.data[i + 2] = byte(156 * tone + broad * 1.2); ic.data[i + 3] = 255;
    const hv = byte(205 + fine * 7 + grain * 8 + mott * 5 + broad * 3 + tile * 2); ih.data[i] = ih.data[i + 1] = ih.data[i + 2] = hv; ih.data[i + 3] = 255;
    const rv = byte(229 - tile * 4 - mott * 6 - broad * 5 + fine * 4 + grain * 3); ir.data[i] = ir.data[i + 1] = ir.data[i + 2] = rv; ir.data[i + 3] = 255;
  }
  gc.putImageData(ic, 0, 0); hc.putImageData(ih, 0, 0); rc.putImageData(ir, 0, 0);
  const seam = (ctx: CanvasRenderingContext2D, horizontal: boolean, s: number) => { const n = 16, w = TILE_S / n, h = w * 0.32; ctx.beginPath(); for (let x0 = 0; x0 < TILE_N; x0 += TILE_S) for (let i = 0; i < n; i++) { const a = x0 + i * w, d = i % 2 ? h : -h; if (horizontal) { ctx.moveTo(a, s - h); ctx.lineTo(a, s + h); ctx.moveTo(a, s + d); ctx.lineTo(a + w, s + d); } else { ctx.moveTo(s - h, a); ctx.lineTo(s + h, a); ctx.moveTo(s + d, a); ctx.lineTo(s + d, a + w); } } ctx.stroke(); };
  const pass = (ctx: CanvasRenderingContext2D, horizontal: boolean, stroke: string, width: number, dx = 0, dy = 0, blur = 0, shadow = 'transparent') => { for (const s of [0, TILE_S, TILE_N]) { ctx.save(); ctx.translate(dx, dy); ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.lineJoin = 'miter'; if (blur) { ctx.shadowColor = shadow; ctx.shadowBlur = blur; } seam(ctx, horizontal, s); ctx.restore(); } };
  for (const horizontal of [true, false]) {
    pass(gc, horizontal, 'rgba(255,255,255,.13)', 1.5, -1.1, -1.1); pass(gc, horizontal, 'rgba(52,60,64,.78)', 3.1, 0, 0, 4, 'rgba(10,14,16,.32)'); pass(gc, horizontal, 'rgba(34,40,43,.45)', 1.1, 0, 0);
    pass(hc, horizontal, 'rgba(248,248,248,.7)', 1.3, -1.2, -1.2); pass(hc, horizontal, 'rgba(52,52,52,.65)', 5.2, 0, 0, 2, 'rgba(0,0,0,.25)'); pass(hc, horizontal, 'rgba(18,18,18,.8)', 2.1, 0, 0);
    pass(rc, horizontal, 'rgba(248,248,248,.45)', 6.5, 0, 0, 2, 'rgba(0,0,0,.12)'); pass(rc, horizontal, 'rgba(232,232,232,.4)', 2.4, 0, 0);
  }
  let seed = 91; const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 7; i++) { const x = rnd() * TILE_N, y = rnd() * TILE_N, r = 35 + rnd() * 80, g = gc.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(38,44,46,.07)'); g.addColorStop(1, 'rgba(38,44,46,0)'); gc.fillStyle = g; gc.beginPath(); gc.arc(x, y, r, 0, Math.PI * 2); gc.fill(); }
  const marks = Array.from({ length: 18 }, () => ({ x: rnd() * TILE_N, y: rnd() * TILE_N, a: rnd() * Math.PI * 2, len: 22 + rnd() * 95, bend: (rnd() - 0.5) * 36, width: 0.8 + rnd() * 2.2, dark: rnd() < 0.35, light: rnd() < 0.22 }));
  const scuff = (ctx: CanvasRenderingContext2D, style: string, k: number) => { ctx.save(); ctx.lineCap = 'round'; for (const m of marks) { ctx.strokeStyle = style === 'color' ? (m.light ? 'rgba(235,240,242,.085)' : m.dark ? 'rgba(30,36,38,.055)' : 'rgba(88,96,100,.05)') : style === 'height' ? 'rgba(150,150,150,.22)' : 'rgba(180,180,180,.28)'; ctx.lineWidth = m.width * k; ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.quadraticCurveTo(m.x + Math.cos(m.a) * m.len * 0.5 - Math.sin(m.a) * m.bend, m.y + Math.sin(m.a) * m.len * 0.5 + Math.cos(m.a) * m.bend, m.x + Math.cos(m.a) * m.len, m.y + Math.sin(m.a) * m.len); ctx.stroke(); } ctx.restore(); };
  scuff(gc, 'color', 1); scuff(hc, 'height', 1.3); scuff(rc, 'rough', 1.3);
  return (tileCache = { color, height, rough });
}
function canvasTexture(c: HTMLCanvasElement, repeat: number, srgb: boolean) { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; }
/** The colour of the mats, for callers that only want a flat map. */
export function tileTexture(repeat = 1) { return canvasTexture(tileMaps().color, repeat, true); }
/** Foam mats with a bump and roughness map, so light catches the interlocking seams and the worn spots. */
export function tileMaterial(ground?: Parameters<typeof dress>[2], repeat = 1) {
  const m = tileMaps();
  return dress(new THREE.MeshStandardMaterial({ map: canvasTexture(m.color, repeat, true), bumpMap: canvasTexture(m.height, repeat, false), bumpScale: 0.011, roughnessMap: canvasTexture(m.rough, repeat, false), roughness: 1, metalness: 0, envMapIntensity: 0.55 }), 'foam', ground);
}
// ---------- the hall floor ----------
let hallCache: { color: HTMLCanvasElement; height: HTMLCanvasElement } | null = null;
function hallMaps() {
  if (hallCache) return hallCache; const N = 512, color = document.createElement('canvas'), height = document.createElement('canvas'); color.width = color.height = height.width = height.height = N; const gc = color.getContext('2d')!, hc = height.getContext('2d')!, ic = gc.createImageData(N, N), ih = hc.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4, fx = x / N, fy = y / N, at = (cx: number, cy: number, s: number) => { const u = fx * cx, v = fy * cy, a = Math.floor(u), b = Math.floor(v), s1 = (t: number) => t * t * (3 - 2 * t), A = s1(u - a), B = s1(v - b), h = (p: number, q: number) => hash2(((p % cx) + cx) % cx, ((q % cy) + cy) % cy, s); return (h(a, b) * (1 - A) + h(a + 1, b) * A) * (1 - B) + (h(a, b + 1) * (1 - A) + h(a + 1, b + 1) * A) * B; };
    const fine = hash2(x, y, 21) * 2 - 1, grain = at(64, 64, 22) * 2 - 1, mott = at(12, 12, 23) * 2 - 1, broad = at(3, 3, 24) * 2 - 1, tone = 1 + mott * 0.035 + broad * 0.03 + grain * 0.03 + fine * 0.025;
    ic.data[i] = byte(185 * tone); ic.data[i + 1] = byte(187 * tone); ic.data[i + 2] = byte(188 * tone); ic.data[i + 3] = 255;
    const hv = byte(200 + fine * 8 + grain * 8 + mott * 4); ih.data[i] = ih.data[i + 1] = ih.data[i + 2] = hv; ih.data[i + 3] = 255;
  }
  gc.putImageData(ic, 0, 0); hc.putImageData(ih, 0, 0);
  for (const [ctx, stroke, width] of [[gc, 'rgba(78,84,87,.35)', 3], [hc, 'rgba(55,55,55,.7)', 5]] as const) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.beginPath(); for (const s of [0, N]) { ctx.moveTo(s, 0); ctx.lineTo(s, N); ctx.moveTo(0, s); ctx.lineTo(N, s); } ctx.stroke(); }
  return (hallCache = { color, height });
}
/** The sports hall floor around the field: worn polished concrete with expansion joints. */
export function hallMaterial() {
  const m = hallMaps();
  return dress(new THREE.MeshStandardMaterial({ map: canvasTexture(m.color, 15, true), bumpMap: canvasTexture(m.height, 15, false), bumpScale: 0.007, roughness: 0.82, metalness: 0, envMapIntensity: 0.5 }), 'plastic');
}
const at = <T extends THREE.Object3D>(o: T, x: number, y: number, z: number) => { o.position.set(x, y, z); return o; };

function plate(text: string, color: string) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 96; const g = c.getContext('2d')!; g.fillStyle = color; g.fillRect(0, 0, 256, 96); g.fillStyle = '#fff'; g.font = '700 58px "Archivo Variable", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 128, 52);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return new THREE.MeshStandardMaterial({ map: t, roughness: 0.5 });
}
const deg = Math.PI / 180;
/** Rubber bands. */ const BAND = std('#d8a45c', { roughness: 0.85 });
/** Clear polycarbonate. */ const CLEAR = std('#cfe3ea', { transparent: true, opacity: 0.38, roughness: 0.12, side: THREE.DoubleSide, depthWrite: false });
/** Visual robot. Every shape comes from the same list the physics uses; parts follow the simulated bodies of the same name. */
export function robotVisual(cfg: RobotConfig, alliance: 'red' | 'blue', index: number) {
  const tint = alliance === 'red' ? PIN_COLORS.R : PIN_COLORS.B, tree = robotTree(cfg), ws = wheels(cfg), spin: THREE.Object3D[] = [], sensors: (THREE.Object3D | null)[] = [], cad: THREE.Object3D[] = [], bodies = new Map<string, THREE.Group>(), ghosts: { like: string; shift: THREE.Vector3; hang: THREE.Vector3 | null; g: THREE.Group }[] = [];
  const mates: { o: THREE.Object3D; by: number; k: number }[] = [], all = cfg.drive.groups.flatMap(g => g.wheels);
  const draw = (q: Geom): THREE.Object3D | null => {
    if (!q.look) return null; let o: THREE.Object3D;
    if (q.wheel !== undefined) { const w = all[q.wheel]; o = new THREE.Group(); const m = wheel(w.dia, w.type, w.roller); if (q.gear) m.add(at(part(`gear${q.gear.teeth}`), 0, q.gear.y, 0)); o.add(m); spin[q.wheel] = m; }
    else if (q.look === 'part') { o = new THREE.Group(); const m = part(q.part!, q.rpm); if (q.scale) m.scale.set(...q.scale); o.add(m); if (q.spin) mates.push({ o: m, ...q.spin }); }
    else if (q.look === 'flex' && q.wheels) { const n = q.wheels, step = q.d[1] / n, k = q.d[0] / 0.028; o = new THREE.Group(); for (let i = 0; i < n; i++) { const w = at(part('flex'), 0, (i - (n - 1) / 2) * step, 0); w.scale.set(k, Math.min(1, (step * 0.96) / 0.0127), k); o.add(w); } }
    else if (q.look === 'flex') o = new THREE.Group().add(...[-0.036, -0.012, 0.012, 0.036].map(y => at(part('flex'), 0, y, 0)));
    else if (q.s === 'cyl') o = new THREE.Mesh(new THREE.CylinderGeometry(q.d[0], q.d[0], q.d[1], 36), STEEL);
    else if (q.look === 'beam') { const across = [0, 1, 2].sort((a, b) => q.d[b] - q.d[a])[2]; o = metal(q.d, q.open ?? (q.p[across] > 0 ? -1 : 1)); }
    else o = new THREE.Mesh(new THREE.BoxGeometry(...q.d), q.look === 'pad' ? MAT : q.look === 'clear' ? CLEAR : q.look === 'band' ? BAND : STEEL);
    o.position.set(...q.p); if (q.r) o.rotation.set(q.r[0] * deg, q.r[1] * deg, q.r[2] * deg, 'ZYX'); return o;
  };
  const show = !cfg.hideBuiltin;
  for (const b of tree.bodies) { const g = new THREE.Group(); if (show) for (const q of b.geoms) { const o = draw(q); if (o) g.add(o); } bodies.set(b.name, g); }
  if (show) for (const h of tree.ghosts) { const g = new THREE.Group(); for (const q of h.geoms) { const o = draw(q); if (o) g.add(o); } ghosts.push({ like: h.like, shift: new V(...h.shift), hang: h.hang ? new V(...h.hang) : null, g }); }
  if (show) { const face = plate(`${alliance === 'red' ? 'R' : 'B'}${index + 1}`, tint), y = (cfg.frame.widthIn * IN) / 2 + 0.001; for (const s of [-1, 1]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.115, 0.043), face); m.position.set(-0.05, s * y, 0.096); m.rotation.set(Math.PI / 2, s > 0 ? Math.PI : 0, 0); bodies.get('base')!.add(m); }
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.115, 0.043), face); m.position.set(-(cfg.frame.lengthIn * IN) / 2 - 0.002, 0, 0.055); m.rotation.set(Math.PI / 2, -Math.PI / 2, 0, 'YXZ'); m.rotation.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new V(0, -1, 0), new V(0, 0, 1), new V(-1, 0, 0))); bodies.get('base')!.add(m); }
  for (const s of cfg.sensors) { // small housings where each sensor is mounted
    const o = mountOrigin(cfg, s.on), g = new THREE.Group(); g.position.set(o[0] + s.x * IN, o[1] + s.y * IN, o[2] + s.z * IN); g.rotation.set(0, -s.pitch * deg, s.yaw * deg, 'ZYX');
    if (s.reads === 'wheel') { const dia = (s.dia ?? 2) * IN, w = wheel(s.dia ?? 2, 'omni'), body = sensorBody(s.kind); g.position.z = dia / 2; g.rotation.set(0, 0, s.yaw * deg); body.position.y = -0.0135; g.add(w, body); }
    else if (s.reads === 'lift' || s.reads === 'wrist' || s.reads === 'bottom' || s.reads === 'top') { sensors.push(null); continue; }
    else g.add(sensorBody(s.kind));
    bodies.get(s.on)!.add(g); sensors.push(g);
  }
  const field = new THREE.Group(); for (const c of cfg.cad) { const o = cadObject(c), m = c.on === 'field' ? field : bodies.get(c.on)!; cad.push(o); if (c.on !== 'field') { const p = mountOrigin(cfg, c.on); const g = new THREE.Group(); g.position.set(...p); g.add(o); m.add(g); } else if (!index) m.add(o); }
  for (const g of [...bodies.values(), ...ghosts.map(x => x.g), field]) g.traverse(o => { o.castShadow = o.receiveShadow = true; });
  return { bodies, ghosts, spin, mates, field, tree, wheels: ws, sensors, cad };
}
/** Frees the graphics memory of everything under `o`. Shared shapes are uploaded again when next drawn. */
export const release = (o: THREE.Object3D) => o.traverse(x => { if (x instanceof THREE.Mesh || x instanceof THREE.LineSegments) { x.geometry.dispose(); for (const m of [x.material].flat() as THREE.MeshStandardMaterial[]) { m.map?.dispose(); m.dispose(); } } if (x instanceof THREE.InstancedMesh) x.dispose(); });
/** Places a robot's parts at rest, for the builder view. */
export function poseAtRest(v: ReturnType<typeof robotVisual>, lift = 0, wrist = 0, /** other joints by name */ joints: Record<string, number> = {}) {
  const at = new Map<string, THREE.Matrix4>(), one = new V(1, 1, 1);
  for (const b of v.tree.bodies) {
    const m = new THREE.Matrix4(), j = b.joint, link = v.tree.links.find(l => l.a === j?.name), q = !j ? 0 : j.name === 'lift1' ? lift : link?.b === 'lift1' ? lift * link.k : j.name === 'wrist' ? wrist : j.name === 'fL' || j.name === 'fR' ? 0.012 : joints[j.name] ?? (link ? (joints[link.b] ?? 0) * link.k : 0);
    const rot = b.quat ? new THREE.Quaternion(b.quat[1], b.quat[2], b.quat[3], b.quat[0]) : new THREE.Quaternion().setFromAxisAngle(new V(0, 1, 0), b.tilt ?? 0), p = new V(...b.p); if (j?.type === 'hinge') rot.multiply(new THREE.Quaternion().setFromAxisAngle(new V(...j.axis), q)); if (j?.type === 'slide') p.add(new V(...j.axis).multiplyScalar(q));
    m.compose(p, rot, one); if (b.parent) m.premultiply(at.get(b.parent)!); at.set(b.name, m); const g = v.bodies.get(b.name)!; m.decompose(g.position, g.quaternion, g.scale);
  }
  for (const h of v.ghosts) { const g = v.bodies.get(h.like)!; h.g.position.copy(g.position).add(h.shift); if (h.hang) h.g.position.add(h.hang.clone().applyQuaternion(g.quaternion)); else h.g.quaternion.copy(g.quaternion); }
}

/** Critically damped spring: moves `x` to `to` in about `time` seconds, never overshooting, the same at any frame rate. */
export function ease(x: number, v: number, to: number, time: number, dt: number): [number, number] { const w = 2 / time, e = Math.exp(-w * dt), d = x - to, q = (v + w * d) * dt; return [to + (d + q) * e, (v - w * q) * e]; }
/** Seconds between two places of the camera behind the menu. */ const CUT = 9;
export class FieldScene {
  view: View = 'driver'; readonly dom: HTMLCanvasElement; alliance: 'red' | 'blue' = 'red';
  private r: THREE.WebGLRenderer; private scene = new THREE.Scene(); private persp = new THREE.PerspectiveCamera(50, 1, 0.02, 60); private ortho = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 20); private orbit: OrbitControls;
  private geo: Record<string, THREE.BufferGeometry> = {}; private live = new THREE.Group(); private ready: Ready | null = null;
  private pinMesh: THREE.InstancedMesh | null = null; private cupDark: THREE.InstancedMesh | null = null; private cupClear: THREE.InstancedMesh | null = null;
  private follow: [number, THREE.Object3D][] = []; private spin: { spin: THREE.Object3D[]; mates: { o: THREE.Object3D; by: number; k: number }[] }[] = []; private ghosts: { b: number; root: number; shift: THREE.Vector3; hang: THREE.Vector3 | null; g: THREE.Object3D }[] = []; private beams = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#0a6bd8', transparent: true, opacity: 0.85 })); private base: THREE.Object3D | null = null; private eye = new V(-3, 0, 1.65); private aim = new V();
  loaded: Promise<void>;
  constructor(host: HTMLElement) {
    const r = (this.r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })); this.dom = r.domElement; host.append(this.dom);
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = 1.04;
    this.persp.up.set(0, 0, 1); this.ortho.up.set(0, 1, 0); this.ortho.position.set(0, 0, 8); this.ortho.lookAt(0, 0, 0);
    const s = this.scene; s.background = new THREE.Color('#d3d8da'); s.fog = this.fog;
    s.environment = hall(r); r.shadowMap.autoUpdate = false;
    const sun = this.sun; sun.position.set(-1.7, -1.3, 5.2); sun.castShadow = true; sun.shadow.bias = -0.0003; sun.shadow.radius = 4;
    Object.assign(sun.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 1, far: 9 });
    const fill = new THREE.DirectionalLight('#b9d7ff', 0.34); fill.position.set(3.8, -2.4, 2.8); const rim = new THREE.DirectionalLight('#ffefd2', 0.42); rim.position.set(0.8, 4.2, 3.4);
    s.add(sun, fill, rim, new THREE.HemisphereLight('#f5f9ff', '#737c80', 0.34));
    const hallway = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), this.hall); hallway.position.z = -0.017; hallway.receiveShadow = true;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2 + 0.03, HALF * 2 + 0.03), tileMaterial(this.shade.ground, 2)); floor.receiveShadow = true; s.add(hallway, floor, this.live, this.effects.group); this.live.addEventListener('childadded', e => this.fresh(e.child));
    this.orbit = new OrbitControls(this.persp, this.dom); Object.assign(this.orbit, { enableDamping: true, maxPolarAngle: 1.52, minDistance: 0.3, maxDistance: 9, enabled: false });
    onQuality(() => this.restep()); this.restep(); this.loaded = this.load(); addEventListener('resize', () => this.resize()); new ResizeObserver(() => this.resize()).observe(host); this.resize();
  }
  // ---------- picture quality ----------
  private sun = new THREE.DirectionalLight('#fff', 2.0); private shade = new Shade(HALF + 0.02); private pace = new Pace(); private moved = true; private drawn = 0;
  /** Something new in the scene: gives it its surface and its shade. */
  private fresh(o: THREE.Object3D) { dressAll(o, this.shade.ground); shades(o); this.moved = true; }
  private restep() { this.pace.reset(quality() === 'low' ? STEPS.length - 1 : quality() === 'high' ? 0 : this.start); this.step(); }
  private get start() { const g = this.r.getContext(), x = g.getExtension('WEBGL_debug_renderer_info'); return firstStep(String(g.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : g.RENDERER))); }
  private step() {
    const q = STEPS[this.pace.step], m = this.sun.shadow; if (!this.filmed) this.r.setPixelRatio(Math.min(q.sharp, devicePixelRatio)); if (m.mapSize.x !== q.shadow) { m.mapSize.set(q.shadow, q.shadow); m.normalBias = 0.005 * (4096 / q.shadow); /* coarser shadows need more room, or they draw lines on slopes */ m.map?.dispose(); m.map = null; }
    this.shade.ground.on.value = q.shade ? 1 : 0; showGrain(q.grain); this.moved = true;
  }
  /** Shadows are drawn again only when something has moved, and now and then in case a model has arrived. */
  private shadows() {
    if (!this.moved && ++this.drawn % 30) return; this.r.shadowMap.needsUpdate = true; this.moved = false; if (STEPS[this.pace.step].shade) this.shade.draw(this.r, this.scene);
  }
  private effects = new Effects();
  /** Points were made here. */
  cheer(l: Cheer[]) { if (effectsOn() && !this.calm && this.view !== 'plan') for (const c of l) this.effects.fire(c); }
  /** Where a body of the match is drawn now, by its name in the model. */
  placeOf(name: string) { const i = this.ready?.kinds.indexOf(name) ?? -1, b = this.shown; return i < 0 || !b ? null : { x: b[i * 7], y: b[i * 7 + 1], z: b[i * 7 + 2] }; }
  private fixed: THREE.Object3D | null = null; /** what the games bring along that never moves, built when first needed */ private yards = new Map<string, THREE.Object3D>(); private many: { mesh: THREE.InstancedMesh; bodies: number[] }[] = []; private loose: Piece[] = []; private nouns: GameUi['noun'] | null = null;
  /** The bare field of another game than Override: only the wall is shared. */
  private yard(ui: GameUi | null) {
    if (ui && !this.yards.has(ui.id)) { const g = ui.field(); this.yards.set(ui.id, g); this.scene.add(g); this.fresh(g); g.addEventListener('childadded', e => this.fresh(e.child)); /* a model that comes later */ } for (const u of UIS) { const g = this.yards.get(u.id); if (g) g.visible = u === ui; }
    this.fixed?.traverse(o => { if (o instanceof THREE.Mesh) o.visible = !ui || o.name.startsWith('perimeter'); });
  }
  private async load() {
    const L = new GLTFLoader(), [parts, field] = await Promise.all([L.loadAsync(`${import.meta.env.BASE_URL}models/parts.glb`), L.loadAsync(`${import.meta.env.BASE_URL}models/field.glb`), loadVex()]);
    parts.scene.traverse(o => { if (o instanceof THREE.Mesh) this.geo[o.name] = smooth(o.geometry, 0.6); });
    field.scene.traverse(o => { if (o instanceof THREE.Mesh) { o.geometry = smooth(o.geometry, /^(perimeter|tags)/.test(o.name) ? 0.15 : 0.6); /* flat sheet: rounding it off leaves streaks at every hole */ if (o.name === 'perimeter') square(o.geometry); o.castShadow = !o.name.startsWith('tape') && o.name !== 'tags'; o.receiveShadow = true; (o.material as THREE.MeshStandardMaterial).color.convertSRGBToLinear(); // the export stores display colours
      (o.material as THREE.MeshStandardMaterial).flatShading = false; // the loader turns this on for models without normals; they are made here
      if (o.name.startsWith('tape')) { const m = o.material as THREE.MeshStandardMaterial; m.polygonOffset = true; m.polygonOffsetFactor = -2; } } });
    const wall = (field.scene.getObjectByName('perimeter') as THREE.Mesh).material as THREE.MeshStandardMaterial; wall.color.multiplyScalar(0.92); // white plastic is not as bright as paper
    for (const n of ['goalBlack', 'loaderFrame', 'toggleMount']) { const m = (field.scene.getObjectByName(n) as THREE.Mesh | undefined)?.material as THREE.MeshStandardMaterial | undefined; if (m) { m.color.setRGB(0.028, 0.03, 0.032); m.roughness = 0.5; } } // black plastic reflects about 3% of the light; darker, its edges cannot be seen
    dress(wall, 'wall'); this.fresh(field.scene); this.scene.add(this.fixed = field.scene);
    for (const n of ['pinHalf', 'cupHalf', 'toggle', 'loader']) if (!this.geo[n]) throw new Error(`parts.glb has no "${n}"`);
  }
  /** Builds the moving objects for a new match. Call after `loaded`. */
  setup(m: Ready, robots: { config: RobotConfig; alliance: 'red' | 'blue' }[], bare = false, /** the robot the cameras follow */ me = 0) {
    const ui = uiOf(m.game); this.yard(ui); if (!ui) this.fixed?.traverse(o => { if (/^goal|^tags/.test(o.name)) o.visible = !bare; }); this.many = []; this.loose = m.pieces ?? []; this.nouns = ui?.noun ?? null;
    release(this.live); this.live.clear(); this.follow = []; this.spin = []; this.ghosts = []; this.ready = m; this.play.clear(); this.effects.clear(); this.cam.fresh = true; this.live.add(this.beams); this.showBeams([]);
    const of = new Map(m.kinds.map((k, i) => [k, i])), g = this.geo, inst = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number) => { const x = new THREE.InstancedMesh(geo, mat, n); x.frustumCulled = false; x.castShadow = x.receiveShadow = true; this.live.add(x); return x; };
    if (ui) { this.pinMesh = this.cupDark = this.cupClear = null;
      ui.setup({ ready: m, bare, pieces: k => (m.pieces ?? []).filter(p => !k || p.kind === k), body: n => of.get(n) ?? -1, follow: (b, o) => { o.traverse(x => { x.castShadow = x.receiveShadow = true; }); this.track(b, o); }, many: (geo, mat, bodies, colors) => { const x = inst(geo, mat, bodies.length); colors?.forEach((c, i) => x.setColorAt(i, new THREE.Color(c))); this.many.push({ mesh: x, bodies }); return x; } });
    } else {
    const pins = (this.pinMesh = inst(g.pinHalf, std('#fff', { roughness: 0.34 }), m.pins.length * 2)); m.pins.forEach((p, i) => { pins.setColorAt(i * 2, new THREE.Color(PIN_COLORS[p.top])); pins.setColorAt(i * 2 + 1, new THREE.Color(PIN_COLORS[p.bottom])); });
    this.cupDark = inst(g.cupHalf, std('#3b4044', { roughness: 0.4, side: THREE.DoubleSide }), m.cups.length);
    this.cupClear = inst(g.cupHalf, std('#dfe9ee', { transparent: true, opacity: 0.34, roughness: 0.12, side: THREE.DoubleSide, depthWrite: false }), m.cups.length); this.cupClear.castShadow = false; this.cupClear.renderOrder = 2;
    for (const q of QUADS) this.track(of.get('toggle' + q)!, new THREE.Mesh(this.toggleGeo(quadAlliance(q)), std('#fff', { vertexColors: true, roughness: 0.45 })));
    LOADERS.forEach((l, i) => { const x = new THREE.Mesh(g.loader, std(l.alliance === 'red' ? '#e4a3aa' : '#9fcdE6'.toLowerCase(), { transparent: true, opacity: 0.45, roughness: 0.15, side: THREE.DoubleSide, depthWrite: false })); x.renderOrder = 3; this.track(of.get('sleeve' + i)!, x); }); }
    this.base = null; robots.forEach((r, i) => { const v = robotVisual(r.config, r.alliance, i), id = (n: string) => of.get(`r${i}_${n}`)!; for (const [n, g] of v.bodies) this.track(id(n), g); for (const h of v.ghosts) { if (id(h.like) === undefined || id('base') === undefined) continue; this.ghosts.push({ b: id(h.like), root: id('base'), shift: h.shift, hang: h.hang, g: h.g }); this.live.add(h.g); } this.live.add(v.field); this.spin.push(v); if (i === me) this.base = v.bodies.get('base')!; });
  }
  private track(b: number, o: THREE.Object3D) { if (!(b >= 0)) return; /* a replay from another version may not know this part */ this.follow.push([b, o]); this.live.add(o); }
  /** Colours each long face as on manual page 142: yellow up and in, alliance colour out, the other colour down and in. */
  private toggleGeo(a: 'red' | 'blue') {
    const g = this.geo.toggle.clone(), n = g.attributes.normal, p = g.attributes.position, col = new Float32Array(n.count * 3), c = new THREE.Color(), own = a === 'red' ? 'R' : 'B', other = a === 'red' ? 'B' : 'R';
    for (let i = 0; i < n.count; i += 3) {
      let x = 0, z = 0, y = 0; for (let k = 0; k < 3; k++) { x += p.getX(i + k) / 3; y += p.getY(i + k) / 3; z += p.getZ(i + k) / 3; }
      const t = [[Math.cos(1), Math.sin(1), 0], [-1, 0, 1], [Math.cos(1.08), -Math.sin(1.08), 2]].reduce((b, f) => { const d = f[0] * x + f[1] * z; return d > b[0] ? [d, f[2]] : b; }, [-1, 0]);
      c.set(Math.abs(y) > 0.329 ? '#1d2022' : PIN_COLORS[(['Y', own, other] as const)[t[1]]]); for (let k = 0; k < 3; k++) c.toArray(col, (i + k) * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
  }
  private m = new THREE.Matrix4(); private flip = new THREE.Matrix4().makeRotationY(Math.PI); private q = new THREE.Quaternion(); private v = new V(); private one = new V(1, 1, 1); private m2 = new THREE.Matrix4();
  // ---------- smooth motion ----------
  private mix = new Float32Array(0);
  private play = new Playback<Stamp & { buf: Float32Array; beams: Beams }>();
  /** Adds a live frame. */
  push(f: Stamp, buf: Float32Array, beams: Beams) { if (this.play.queue.at(-1)?.buf.length !== buf.length) this.play.clear(); this.play.push({ ...f, buf, beams }); }
  private advance(dt: number, now: number) { const p = this.play.advance(dt, performance.timeOrigin + now); if (!p) return; this.following = true; this.stepped = dt; this.show(p.a.buf, p.b.buf, p.k); this.following = false; this.showBeams(p.k > 0.5 ? p.b.beams : p.a.beams); }
  /** Changes a live picture before it is drawn. Online it puts your own robot ahead of the delay. */ bend: ((b: Float32Array, time: number, dt: number) => Float32Array) | null = null; private following = false; private stepped = 0;
  /** Numbers in one frame of the current match, 0 before there is one. */
  get frameSize() { return this.shown?.length ?? 0; }
  /** Stops following the live match, for example during a replay. */
  forget() { this.play.clear(); }
  /** Draws the moment `k` of the way from frame `a` to frame `b`. */
  show(a: Float32Array, b: Float32Array, k: number) {
    if (k >= 1 || a === b || a.length !== b.length) return this.apply(b); if (k <= 0) return this.apply(a); if (this.mix.length !== a.length) this.mix = new Float32Array(a.length); const o = this.mix, n = (this.ready?.nbody ?? 0) * 7;
    for (let i = 0; i < o.length; i++) o[i] = a[i] + (b[i] - a[i]) * k;
    for (let i = 3; i < n; i += 7) { const s = a[i] * b[i] + a[i + 1] * b[i + 1] + a[i + 2] * b[i + 2] + a[i + 3] * b[i + 3] < 0 ? -1 : 1; let m = 0; for (let j = i; j < i + 4; j++) { o[j] = a[j] * (1 - k) + b[j] * k * s; m += o[j] * o[j]; } m = Math.sqrt(m) || 1; for (let j = i; j < i + 4; j++) o[j] /= m; }
    for (let i = 2; i < n; i += 7) if (a[i] < GONE || b[i] < GONE) for (let j = i - 2; j < i + 5; j++) o[j] = a[j]; // a load that comes in does not fly there
    this.apply(o);
  }
  private shown: Float32Array | null = null;
  /** Pins and cups as drawn now, in metres. */
  pieces(frame?: Float32Array) { const m = this.ready, b = frame ?? this.shown; if (!m || !b) return []; const at = (i: number, name: string) => ({ x: b[i * 7], y: b[i * 7 + 1], z: b[i * 7 + 2], name }); if (this.nouns) return this.loose.map(p => at(p.body, this.nouns!(p))).filter(p => p.z > GONE); return [...m.cups.map(i => at(i, 'cup')), ...m.pins.map(p => at(p.body, p.top === 'Y' && p.bottom === 'Y' ? 'yellow pin' : p.top === 'R' || p.bottom === 'R' ? 'red pin' : 'blue pin'))].filter(p => p.z > GONE); }
  private apply(b: Float32Array) {
    const m = this.ready; if (!m || b.length < m.nbody * 7) return; if (this.bend && this.following) b = this.bend(b, this.play.time, this.stepped); this.shown = b; this.moved = true;
    const mat = (i: number) => b[i * 7 + 2] < GONE ? this.m.makeScale(0, 0, 0) : this.m.compose(this.v.set(b[i * 7], b[i * 7 + 1], b[i * 7 + 2]), this.q.set(b[i * 7 + 4], b[i * 7 + 5], b[i * 7 + 6], b[i * 7 + 3]), this.one);
    for (const { mesh, bodies } of this.many) { bodies.forEach((k, i) => mesh.setMatrixAt(i, mat(k))); mesh.instanceMatrix.needsUpdate = true; }
    m.pins.forEach((p, i) => { this.pinMesh!.setMatrixAt(i * 2, mat(p.body)); this.pinMesh!.setMatrixAt(i * 2 + 1, this.m2.multiplyMatrices(this.m, this.flip)); });
    m.cups.forEach((c, i) => { this.cupDark!.setMatrixAt(i, mat(c)); this.cupClear!.setMatrixAt(i, this.m2.multiplyMatrices(this.m, this.flip)); });
    for (const x of [this.pinMesh, this.cupDark, this.cupClear]) if (x) x.instanceMatrix.needsUpdate = true;
    for (const [i, o] of this.follow) { o.visible = b[i * 7 + 2] >= GONE; o.position.set(b[i * 7], b[i * 7 + 1], b[i * 7 + 2]); o.quaternion.set(b[i * 7 + 4], b[i * 7 + 5], b[i * 7 + 6], b[i * 7 + 3]); }
    for (const h of this.ghosts) { const r = h.root * 7, i = h.b * 7; this.q.set(b[r + 4], b[r + 5], b[r + 6], b[r + 3]); h.g.position.copy(h.shift).applyQuaternion(this.q); h.g.position.x += b[i]; h.g.position.y += b[i + 1]; h.g.position.z += b[i + 2]; if (h.hang) h.g.quaternion.copy(this.q); this.q.set(b[i + 4], b[i + 5], b[i + 6], b[i + 3]); if (h.hang) h.g.position.add(this.v.copy(h.hang).applyQuaternion(this.q)); else h.g.quaternion.copy(this.q); }
    let k = m.nbody * 7; for (const w of this.spin) { for (const m of w.mates) m.o.rotation.y = (b[k + m.by] ?? 0) * m.k; for (const o of w.spin) o.rotation.y = b[k++] ?? 0; }
  }
  /** Lines from each aimed sensor to what it sees. */
  showBeams(l: Beams) { this.beams.visible = l.length > 0; if (!l.length) return; this.beams.frustumCulled = false; this.beams.geometry.dispose(); this.beams.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(l.flatMap(([a, b]) => [...a, ...b]), 3)); }
  /** Pauses drawing while another view covers this one. */
  hidden = false;
  setView(v: View) {
    if (v !== this.view) this.cam.fresh = true; this.view = v; this.orbit.enabled = v === 'free'; const a = this.alliance === 'red' ? -1 : 1;
    if (v === 'driver') { this.eye.set(a * 3.35, 0, 1.75); this.aim.set(a * 0.75, 0, 0); this.persp.fov = 56; }
    if (v === 'chase') this.persp.fov = 52; if (v === 'onboard') this.persp.fov = 78;
    if (v === 'free') { this.persp.fov = 45; this.persp.position.set(-2.3, -3.1, 2.1); this.orbit.target.set(0, 0, 0.05); this.orbit.update(); }
    this.persp.updateProjectionMatrix();
  }

  /** Where the camera is and what is to its right, for the sound. From above, the middle of the field sounds near. */
  get ears() { if (this.view === 'plan') return { x: 0, y: 0, z: 2.2, rx: 1, ry: 0 }; const p = this.persp.position, e = this.persp.matrixWorld.elements; return { x: p.x, y: p.y, z: p.z, rx: e[0], ry: e[1] }; }
  /** Compass heading the free camera looks along. */
  get heading() { this.persp.getWorldDirection(this.f); return ((Math.atan2(this.f.x, this.f.y) * 180) / Math.PI + 360) % 360; }
  private hall = hallMaterial();
  /** The room around the field. The field itself is lit the same in both. */
  theme(dark: boolean) { const c = dark ? '#15191c' : '#d3d8da'; (this.scene.background as THREE.Color).set(c); this.fog.color.set(c); this.hall.color.set(dark ? '#3d4448' : '#e1e5e7'); this.scene.environmentIntensity = dark ? 0.78 : 0.86; }
  resize() { const h = this.dom.parentElement!; const w = h.clientWidth, y = h.clientHeight; if (!w || !y || this.filmed) return; this.size(w, y); }
  private size(w: number, y: number, css = true) { this.r.setSize(w, y, css); this.persp.aspect = w / y; this.persp.updateProjectionMatrix(); const s = Math.max(1, y / w) * PLAN_HALF, k = w / y; this.ortho.left = -s * k; this.ortho.right = s * k; this.ortho.top = s; this.ortho.bottom = -s; this.ortho.updateProjectionMatrix(); }
  /** Pixels per metre in the plan view. */
  get planScale() { return this.dom.clientHeight / (this.ortho.top * 2); }
  /** The camera follows this point and heading, which trail the robot like a weight on a damped spring. */
  private cam = { fresh: true, x: 0, y: 0, a: 0, vx: 0, vy: 0, va: 0 };
  private chase(b: THREE.Object3D, dt: number, pos: number, turn: number) {
    const c = this.cam; this.f.set(1, 0, 0).applyQuaternion(b.quaternion); if (Math.hypot(this.f.x, this.f.y) < 0.2) this.f.set(Math.cos(c.a), Math.sin(c.a), 0); const a = Math.atan2(this.f.y, this.f.x), to = c.a + Math.atan2(Math.sin(a - c.a), Math.cos(a - c.a));
    if (c.fresh || Math.hypot(b.position.x - c.x, b.position.y - c.y) > 0.6) Object.assign(c, { fresh: false, x: b.position.x, y: b.position.y, a, vx: 0, vy: 0, va: 0 });
    else { [c.x, c.vx] = ease(c.x, c.vx, b.position.x, pos, dt); [c.y, c.vy] = ease(c.y, c.vy, b.position.y, pos, dt); [c.a, c.va] = ease(c.a, c.va, to, turn, dt); }
    this.f.set(Math.cos(c.a), Math.sin(c.a), 0); this.want.set(c.x, c.y, 0); return this.want;
  }
  private f = new V(); private want = new V(); private look = new V();
  private filmed = false;
  /** Lends the drawing to a video of this size. The live picture rests until `end`. */
  film(w: number, y: number, v: View) {
    const old = { view: this.view, ratio: this.r.getPixelRatio(), pos: this.persp.position.clone(), aim: this.orbit.target.clone() }; let first = true; if (v !== this.view) this.setView(v); this.orbit.enabled = false; this.filmed = true; this.r.setPixelRatio(1); this.size(w, y, false); this.cam.fresh = true;
    return {
      /** Draws the moment `k` of the way from `a` to `b`, `dt` seconds after the one before. Copy the canvas at once: it does not keep the picture. */
      shot: (a: Float32Array, b: Float32Array, k: number, dt: number) => { this.show(a, b, k); this.draw(first ? 10 : dt); first = false; return this.dom; },
      end: () => { this.filmed = false; this.r.setPixelRatio(old.ratio); this.setView(old.view); if (old.view === 'free') { this.persp.position.copy(old.pos); this.orbit.target.copy(old.aim); this.orbit.update(); } this.resize(); },
    };
  }
  render(dt: number, now = performance.now()) { if (this.filmed) return; this.advance(dt, now); if (this.hidden) return; if (quality() === 'auto' && this.pace.tick(dt * 1000)) this.step(); this.draw(dt); }
  private draw(dt: number) {
    this.effects.tick(dt);
    const k = 1 - Math.exp(-dt * 6), b = this.base;
    if (this.attract) { const s = performance.now() / 1000, t = s * (this.calm ? 0 : 0.045) - 2, n = this.staged ? Math.floor(s / CUT) % 4 : 0, k = (s % CUT) / CUT; // circles, low along the wall, beside a robot, high over a corner
      if (n === 1) { this.persp.fov = 44; this.persp.position.set(-1.5 + k * 1.1, -2.5, 0.75); this.persp.lookAt(0, 0, 0.12); } else if (n === 2 && b) { if (this.cutAt !== n) this.look.copy(b.position); this.look.lerp(b.position, 1 - Math.exp(-dt * 2.5)); this.persp.fov = 38; this.persp.position.set(this.look.x * 0.45 + Math.cos(t * 4) * 1.75, this.look.y * 0.45 + Math.sin(t * 4) * 1.75, 0.95); this.persp.lookAt(this.look.x, this.look.y, 0.15); } else if (n === 3) { this.persp.fov = 42; this.persp.position.set(2.5, -2.3 + k * 0.7, 2.3); this.persp.lookAt(0, 0, 0.05); } else { this.persp.fov = 40; this.persp.position.set(Math.cos(t) * 3.9, Math.sin(t) * 3.9, 1.75); this.persp.lookAt(0, 0, 0.1); } this.cutAt = n; const w = this.dom.clientWidth, ht = this.dom.clientHeight; if (w > 900) this.persp.setViewOffset(w, ht, -w * 0.17, 0, w, ht); this.persp.updateProjectionMatrix(); }
    else if (this.view === 'driver') { this.persp.position.copy(this.eye); this.want.copy(this.aim); if (b) this.want.lerp(b.position, 0.15); this.look.lerp(this.want, k); this.persp.lookAt(this.look); }
    else if ((this.view === 'chase' || this.view === 'onboard') && b) {
      const on = this.view === 'onboard', p = this.chase(b, dt, on ? 0.025 : 0.1, on ? 0.035 : 0.2); this.persp.position.copy(p).addScaledVector(this.f, on ? -0.2 : -1.05); const out = Math.max(0, Math.abs(this.persp.position.x) - HALF, Math.abs(this.persp.position.y) - HALF), up = Math.min(1, out / 0.6); this.persp.position.setZ(on ? 0.52 : 0.85 + 0.45 * up * up * (3 - 2 * up)); this.look.copy(p).addScaledVector(this.f, on ? 0.75 : 0.35).setZ(on ? 0.05 : 0.12); this.persp.lookAt(this.look);
    } else this.orbit.update();
    const plan = this.view === 'plan' && !this.attract; this.scene.fog = plan ? null : this.fog; this.shadows(); this.r.render(this.scene, plan ? this.ortho : this.persp);
  }
  readonly calm = matchMedia('(prefers-reduced-motion: reduce)').matches; private circling = false; private cutAt = 0; /** a match plays behind the menu, so the camera changes its place now and then */ staged = false;
  /** The picture is as plain as it gets, or was asked to be. */ get weak() { return this.pace.step >= STEPS.length - 1; }
  /** The camera walks slowly around the field, behind the start screen. */
  get attract() { return this.circling; } set attract(on: boolean) { if (on === this.circling) return; this.circling = on; if (!on) { this.persp.clearViewOffset(); this.setView(this.view); this.resize(); } }
  private fog = new THREE.Fog('#d3d8da', 9, 24);
}
