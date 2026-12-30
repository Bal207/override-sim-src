// Real VEX parts for drawing robots. Shapes come from VEX's CAD (tools/export_vex.py); metal is cut to length here with VEX's half-inch hole pattern.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { dress } from './look.ts';
import { omniRollers, roundTread, smooth } from './shape.ts';
import type { SensorKind, WheelType } from '../core/robot.ts';
const std = (color: string, o: THREE.MeshStandardMaterialParameters = {}) => dress(new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0, ...o }));
const FINISH: Record<string, THREE.Material> = { plastic: std('#fff', { vertexColors: true, roughness: 0.46 }), rubber: std('#fff', { vertexColors: true, roughness: 0.78 }), metal: std('#fff', { vertexColors: true, metalness: 0.92, roughness: 0.3 }), screen: std('#fff', { vertexColors: true, roughness: 0.12 }) };
/** Gear cartridges are colour coded by output speed. The 5.5 W motor has none. */
const CARTRIDGE: Record<number, THREE.Material> = { 100: std('#c8202f'), 200: std('#1f9a46'), 600: std('#1c63b7') };
export const BLACK = std('#2f3133', { roughness: 0.46 }), ALU = std('#ccd0d3', { metalness: 0.92, roughness: 0.42 }), STEEL = std('#a3a7aa', { metalness: 0.95, roughness: 0.27 }), MAT = std('#3b3e41', { roughness: 0.95 }), FLEX = std('#55595c', { roughness: 0.8 }), LENS = std('#0b1016', { roughness: 0.08, metalness: 0.3 }), WHITE = std('#e6e8e9'), RED = std('#c8102e');
/** Moulded black plastic reflects about 3% of the light. The colours in the file are darker, which hides every edge. */
function lift(g: THREE.BufferGeometry) { const c = g.attributes.color; if (!c) return g; const out = new Float32Array(c.count * 3); for (let i = 0; i < c.count; i++) { const q = [c.getX(i), c.getY(i), c.getZ(i)], k = Math.max(...q); q.forEach((v, j) => { out[i * 3 + j] = k < 0.03 ? Math.max(v, [0.029, 0.031, 0.033][j]) : v; }); } return g.setAttribute('color', new THREE.BufferAttribute(out, 3)); }
const shapes = new Map<string, { geo: THREE.BufferGeometry; finish: string }[]>();
export async function loadVex() {
  const g = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/vex.glb`);
  g.scene.traverse(o => { if (!(o instanceof THREE.Mesh)) return; const m = /^([a-z]+\d*)\.?(plastic|rubber|metal|cartridge|screen)$/.exec(o.name); if (!m) return; const l = shapes.get(m[1]) ?? []; shapes.set(m[1], l); 
    const omni = m[1].startsWith('omni') && m[2] === 'rubber', geo = omni ? omniRollers(o.geometry) : smooth(o.geometry, m[2] === 'rubber' ? 0.75 : 0.55); l.push({ geo: lift(/^traction(4|325)$/.test(m[1]) && m[2] === 'rubber' ? roundTread(geo) : geo), finish: m[2] }); });
  if (!shapes.has('omni325') || !shapes.has('motor')) throw new Error('vex.glb has no VEX parts in it');
}
const box = (x: number, y: number, z: number, px: number, py: number, pz: number, m: THREE.Material) => { const s = Math.min(x, y, z), o = new THREE.Mesh(s > 0.004 && m === BLACK ? new RoundedBoxGeometry(x, y, z, 3, Math.min(0.0022, s * 0.18)) : new THREE.BoxGeometry(x, y, z), m); o.position.set(px, py, pz); return o; };
const rod = (r: number, len: number, m: THREE.Material, seg = 36) => new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), m); // along y
/** The 5.5 W motor. VEX publishes no open CAD for it, so its size is measured from VEX's picture. Shaft along y at the origin, as in the 11 W model. */
function halfMotor() {
  const g = new THREE.Group(); g.add(box(0.055, 0.044, 0.029, -0.0115, -0.022, 0, BLACK), box(0.053, 0.002, 0.027, -0.0115, 0.0002, 0, BLACK));
  for (const x of [-0.0127, -0.0254]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.006, 0.01, 20), BLACK), w = rod(0.0022, 0.0104, WHITE, 12); p.position.set(x, 0.005, 0); w.position.copy(p.position); g.add(p, w); }
  const s = rod(0.005, 0.0016, WHITE); s.position.y = 0.0012; g.add(s); for (const z of [-1, 1]) for (let i = 0; i < 8; i++) g.add(box(0.0016, 0.024, 0.0004, -0.03 + i * 0.0036, -0.024, z * 0.0146, LENS));
  return g;
}
/** The two button head screws and their nuts that hold a bearing flat, 1 in apart. */
let screwGeo: THREE.BufferGeometry | null = null;
function screws() {
  if (!screwGeo) { const head: THREE.BufferGeometry = new THREE.LatheGeometry([[0.0011, 0.0009], [0.0013, 0.0019], [0.0026, 0.0017], [0.0036, 0.0009], [0.0038, 0]].map(q => new THREE.Vector2(q[0], q[1])), 20), pit: THREE.BufferGeometry = new THREE.CircleGeometry(0.0013, 6).rotateX(-Math.PI / 2).translate(0, 0.0009, 0), nut: THREE.BufferGeometry = new THREE.CylinderGeometry(0.0045, 0.0045, 0.0024, 6).translate(0, -0.0012, 0);
    screwGeo = mergeGeometries([-0.0127, 0.0127].flatMap(x => [head, pit].map(q => q.clone().translate(x, 0.0035, 0)).concat(nut.clone().translate(x, -0.0035, 0))).map(q => q.index ? q.toNonIndexed() : q))!; }
  return screwGeo;
}
export function part(name: string, rpm = 0): THREE.Group {
  if (name === 'half') return halfMotor(); if (name === 'flex') return flexWheel(); const g = new THREE.Group(); if (name === 'bearing') g.add(new THREE.Mesh(screws(), STEEL));
  for (const s of shapes.get(name) ?? []) g.add(new THREE.Mesh(s.geo, s.finish === 'cartridge' ? (CARTRIDGE[rpm] ?? CARTRIDGE[200]) : FINISH[s.finish])); return g;
}
/** Nearest real wheel, scaled across when the size is not one VEX sells. Inches. Rolls about y. */
export function wheel(dia: number, type: WheelType, roller = 45): THREE.Group {
  const near = (l: number[]) => l.reduce((a, b) => (Math.abs(b - dia) < Math.abs(a - dia) ? b : a)), d = near(type === 'mecanum' ? [2, 4] : [2.75, 3.25, 4]), g = part(type + String(d).replace('.', '')), k = dia / d;
  const flip = type === 'mecanum' && (d === 4 ? roller < 0 : roller > 0); g.scale.set(k, flip ? -1 : 1, k); return new THREE.Group().add(g); // left and right mecanum wheels are mirror images
}
/** A 40A flex wheel: 1/2 in wide with curved spokes. */
let flexGeo: THREE.BufferGeometry | null = null;
function flexWheel() {
  if (!flexGeo) { const R = 0.028, s = new THREE.Shape().absarc(0, 0, R, 0, Math.PI * 2), n = 10, hex = new THREE.Path(); for (let i = 0; i <= 6; i++) hex[i ? 'lineTo' : 'moveTo'](Math.cos((i * Math.PI) / 3) * 0.0073, Math.sin((i * Math.PI) / 3) * 0.0073); s.holes.push(hex);
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, w = 0.42, h = new THREE.Path(); for (let k = 0; k <= 6; k++) { const r = 0.0115 + k * 0.0021, t = a + k * 0.09; h[k ? 'lineTo' : 'moveTo'](Math.cos(t) * r, Math.sin(t) * r); } for (let k = 6; k >= 0; k--) { const r = 0.0115 + k * 0.0021, t = a + k * 0.09 + w; h.lineTo(Math.cos(t) * r, Math.sin(t) * r); } h.closePath(); s.holes.push(h); }
    flexGeo = new THREE.ExtrudeGeometry(s, { depth: 0.0127, bevelEnabled: true, bevelThickness: 0.0006, bevelSize: 0.0006, bevelOffset: -0.0006, bevelSegments: 2, curveSegments: 64 }).translate(0, 0, -0.00635).rotateX(Math.PI / 2); }
  return new THREE.Group().add(new THREE.Mesh(flexGeo, FLEX));
}
// ---------- metal ----------
const PITCH = 0.0127, HOLE = 0.00462, THICK = 0.0016, BEND = 0.0026, cut = new Map<string, THREE.BufferGeometry>();
/** A sheet in the x-y plane from y = `lo` to `hi`, with rows of square holes on the half-inch grid at the heights `rows`. */
function sheet(len: number, lo: number, hi: number, rows: number[]) {
  const v = (x: number, y: number) => new THREE.Vector2(x, y), s = new THREE.Shape([v(-len / 2, lo), v(len / 2, lo), v(len / 2, hi), v(-len / 2, hi)]), n = Math.floor((len + 0.001) / PITCH), h = HOLE / 2, c = 0.0005;
  for (let i = 0; i < n; i++) for (const y of rows) { const x = (i - (n - 1) / 2) * PITCH; s.holes.push(new THREE.Path([v(x - h, y - h + c), v(x - h, y + h - c), v(x - h + c, y + h), v(x + h - c, y + h), v(x + h, y + h - c), v(x + h, y - h + c), v(x + h - c, y - h), v(x - h + c, y - h), v(x - h, y - h + c)])); }
  return new THREE.ExtrudeGeometry(s, { depth: THICK, bevelEnabled: false }).translate(0, 0, -THICK / 2);
}
/** The rounded corner where a flange is folded up, from the web's edge (+y end) into +z. Outer corner at the origin. */
function fold(len: number) {
  const s = new THREE.Shape(); s.absarc(0, 0, BEND, -Math.PI / 2, 0, false); s.absarc(0, 0, BEND - THICK, 0, -Math.PI / 2, true);
  const g = smooth(new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false, curveSegments: 6 }), 0.5); // shape x-y becomes y-z, its depth becomes x
  return g.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)).setPosition(-len / 2, -BEND, BEND));
}
/** Aluminium that fills a box of these lengths: 1x2x1 C-channel, 1x1 angle, or flat plate. `open` is the side the flanges point to. */
export function metal(d: readonly [number, number, number], open: 1 | -1 = 1): THREE.Mesh {
  const key = d.map(v => v.toFixed(4)).join() + open; let g = cut.get(key);
  if (!g) {
    const [L, W, T] = [0, 1, 2].sort((a, b) => d[b] - d[a]), len = d[L], wide = d[W], deep = d[T], n = Math.max(1, Math.round(wide / PITCH)), rows = Array.from({ length: n }, (_, j) => (j - (n - 1) / 2) * PITCH), bent = deep > 0.009, two = bent && wide > 0.018;
    const l: THREE.BufferGeometry[] = [sheet(len, -wide / 2 + (bent ? BEND : 0), wide / 2 - (two ? BEND : 0), rows)]; if (bent) l[0].translate(0, 0, -deep / 2 + THICK / 2);
    if (bent) for (const s of two ? [-1, 1] : [-1]) { l.push(sheet(len, -deep / 2 + BEND, deep / 2, [0]).rotateX(Math.PI / 2).translate(0, s * (wide / 2 - THICK / 2), 0)); const f = fold(len).translate(0, wide / 2, -deep / 2); if (s < 0) f.rotateZ(Math.PI); l.push(f); }
    g = mergeGeometries(l.map(q => { q.deleteAttribute('uv'); return q; })); if (open < 0) g.rotateX(Math.PI);
    const ax = [0, 1, 2].map(() => new THREE.Vector3()); ax[0].setComponent(L, 1); ax[1].setComponent(W, 1); ax[2].crossVectors(ax[0], ax[1]); const t = ax[2].getComponent(T); if (t < 0) { ax[1].negate(); ax[2].negate(); } g.applyMatrix4(new THREE.Matrix4().makeBasis(ax[0], ax[1], ax[2])); cut.set(key, g);
  }
  return new THREE.Mesh(g, ALU);
}
// ---------- sensors ----------
/** Housing of a sensor. Its lens or button is at the origin and looks along +x; the others stand on z = 0. */
export function sensorBody(kind: SensorKind): THREE.Group {
  const g = new THREE.Group(), lens = (y: number, z: number, w: number, t: number, m: THREE.Material = LENS) => g.add(box(0.0008, w, t, 0.0001, y, z, m));
  if (kind === 'distance' || kind === 'optical') { g.add(box(0.022, 0.022, 0.022, -0.011, 0, 0, BLACK)); for (const y of [-1, 1]) for (const z of [-1, 1]) g.add(box(0.0045, 0.0155, 0.0085, -0.0243, y * 0.0185, z * 0.0068, BLACK)); g.add(box(0.0045, 0.022, 0.022, -0.0243, 0, 0, BLACK), box(0.0045, 0.0035, 0.022, -0.0243, 0.0245, 0, BLACK), box(0.0045, 0.0035, 0.022, -0.0243, -0.0245, 0, BLACK)); if (kind === 'optical') lens(0, -0.005, 0.011, 0.004, WHITE); else lens(0, -0.005, 0.005, 0.0025, WHITE); lens(0, 0.005, 0.012, 0.003, RED); return g; }
  if (kind === 'vision' || kind === 'aivision' || kind === 'gps') { const [y, z] = kind === 'gps' ? [0.057, 0.046] : [0.0634, 0.054]; g.add(box(0.0226, y - 0.006, z, -0.0113, 0, 0, BLACK), box(0.0226, y, z - 0.006, -0.0113, 0, 0, BLACK), box(0.006, 0.016, 0.0025, -0.011, y * 0.18, z / 2, RED)); const l = rod(0.0055, 0.0016, LENS); l.rotation.z = Math.PI / 2; g.add(l); lens(0, -z * 0.28, 0.022, 0.006, RED); return g; }
  const NAME: Partial<Record<SensorKind, string>> = { imu: 'imu', rotation: 'rotation', encoder: 'encoder', pot: 'pot', switch: 'bumper', line: 'line', ultrasonic: 'sonar', gyro: 'accel', accel: 'accel' }, m = part(NAME[kind]!);
  if (kind === 'imu') m.position.z = -0.011; g.add(m); return g;
}
