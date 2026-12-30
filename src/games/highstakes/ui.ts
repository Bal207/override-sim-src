// How High Stakes looks: the parts of VEX's field CAD (public/models/highstakes.glb, made by tools/export_highstakes.py), and the
// stickers, which the CAD does not have, drawn like the pictures on manual pages 14 and A-4. The model is fetched when the game is
// first chosen; until it is there, and if it cannot be had, plain shapes from the numbers in field.ts stand in.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HALF, IN, WALL_H } from '../../core/field.ts';
import { h, svg } from '../../ui/dom.ts';
import { dress } from '../../ui/look.ts';
import type { GameUi } from '../../ui/games.ts';
import { AUTON_HALF, CAP, CORNER, CORNERS, FIXED, FOOT, GOAL, LADDER_TOP, PIPE, POST, POSTS, POST_R, RING, RUNGS, RUNGS_LOW, RUNG_L, RUNG_T, START_LINE } from './field.ts';
import type { HighBoard } from './match.ts';

const LIME = '#cedc00', RED = '#d22631', BLUE = '#0077c8', BLACK = '#262628', GREY = '#6e7275';
const look = (color: string, o: THREE.MeshPhysicalMaterialParameters = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.48, clearcoat: 0.22, clearcoatRoughness: 0.34, ...o }), up = (g: THREE.BufferGeometry, z = 0) => g.rotateX(Math.PI / 2).translate(0, 0, z);
const pipe = (r: number, from: number, to: number, below = r) => up(new THREE.CylinderGeometry(r, below, to - from, 20, 1), (from + to) / 2);

// ---------- the model ----------
/** The ladder turns to glass while the chase camera is in or next to it, so that it never hides the robot from its driver. */
function glass(ladder: THREE.Mesh[]) {
  const made = new Map<THREE.Material, THREE.Material>(); for (const o of ladder) {
    const was = o.material as THREE.Material, m = made.get(was) ?? dress(was.clone(), 'plastic'); made.set(was, m); m.transparent = true; o.material = m;
    o.onBeforeRender = (_r, _s, cam) => { const near = (cam as THREE.PerspectiveCamera).fov === CHASE ? Math.hypot(cam.position.x, cam.position.y) : 9; m.opacity = 0.16 + 0.84 * THREE.MathUtils.smoothstep(near, 1.15, 1.6); };
  }
}
/** The angle of the chase camera, see src/ui/scene.ts. */ const CHASE = 52;
interface Cad { still: THREE.Object3D; ring: THREE.BufferGeometry; goal: THREE.Mesh[] }
let wanted: Promise<Cad> | null = null;
/** The parts, loaded once; asked for again only after a failure. */
const cad = () => (wanted ??= new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/highstakes.glb`).then(({ scene }): Cad => {
  const all: THREE.Mesh[] = []; scene.updateMatrixWorld(true); scene.traverse(o => { if (o instanceof THREE.Mesh) all.push(o); });
  const own = (o: THREE.Mesh) => /^(ring|goal_\d+)$/.test(o.name), ring = all.find(o => o.name === 'ring'), goal = all.filter(o => o.name.startsWith('goal_')); if (!ring || !goal.length) throw new Error('highstakes.glb has no ring or no goal in it'); all.filter(own).forEach(o => o.removeFromParent());
  for (const o of all) if (!own(o)) { const lines = (o.material as THREE.Material).name === 'tape'; o.castShadow = !lines; o.receiveShadow = true; if (lines) { const m = o.material as THREE.MeshStandardMaterial; m.polygonOffset = true; m.polygonOffsetFactor = -2; } } glass(all.filter(o => /^(post|foot|sleeve|plug|rung|joint|high_pole)_/.test(o.name))); return { still: scene, ring: ring.geometry, goal };
}).catch(e => { wanted = null; throw e; }));
const sorry = (e: unknown) => console.warn('The High Stakes model could not be loaded; plain shapes stand in.', e);

// ---------- plain shapes ----------
/** A hexagon with corners towards +x and -x. */
const goalPlain = () => mergeGeometries([new THREE.CylinderGeometry(GOAL.corner, 2 * IN, GOAL.rim, 6).rotateY(Math.PI / 2).rotateX(Math.PI / 2).translate(0, 0, GOAL.rim / 2), pipe(PIPE, GOAL.rim, GOAL.cap), pipe(CAP * 0.35, GOAL.cap, GOAL.h, CAP)])!;
function plain() {
  const g = new THREE.Group(), add = (s: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, turn = 0) => { const o = new THREE.Mesh(s, m); o.position.set(x, y, 0); o.rotation.z = turn; o.castShadow = o.receiveShadow = true; g.add(o); }, dark = look(BLACK), lime = look(LIME), of = [dark, look(GREY), lime], white = look('#f2f4f4', { roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const [x, y] of POSTS) { add(pipe(POST_R, 0, RUNGS_LOW[2]), dark, x, y); add(pipe(FOOT.top, 0, FOOT.h, FOOT.r), dark, x, y); }
  RUNGS.forEach((t, k) => { for (const x of [-1, 1]) for (const y of [-1, 1]) add(new THREE.BoxGeometry(2 * RUNG_L, 2 * RUNG_T, t - RUNGS_LOW[k]).translate(0, 0, (t + RUNGS_LOW[k]) / 2), of[k], (x * POST) / 2, (y * POST) / 2, (-x * y * Math.PI) / 4); });
  for (const s of FIXED) { const tint = s.own ? look(s.own === 'red' ? RED : BLUE) : lime; add(pipe(PIPE, s.kind === 'high' ? LADDER_TOP : 0, s.cap), s.kind === 'neutral' ? dark : tint, s.x, s.y); add(pipe(CAP * 0.35, s.cap, s.top, CAP), tint, s.x, s.y); }
  const line = (x: number, y: number, long: number, turn: number) => add(new THREE.PlaneGeometry(long, IN).translate(0, 0, 0.0006), white, x, y, turn), e = HALF - (CORNER - IN * Math.SQRT1_2) / 2;
  for (const s of [-1, 1]) for (const x of [AUTON_HALF - IN / 2, START_LINE + IN / 2]) line(s * x, 0, 2 * HALF, Math.PI / 2); for (const c of CORNERS) line(c.x * e, c.y * e, CORNER * Math.SQRT2 - IN, (-c.x * c.y * Math.PI) / 4); return g;
}

// ---------- stickers ----------
function print(w: number, high: number, draw: (g: CanvasRenderingContext2D) => void) { const c = document.createElement('canvas'); c.width = w; c.height = high; draw(c.getContext('2d')!); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, transparent: true, polygonOffset: true, polygonOffsetFactor: -1 }); }
/** The sign on top of the wall: a plus on lime between black ends, or a minus on black between lime ones (figures C-2 and C-3). */
const sign = (plus: boolean) => print(256, 56, g => { g.fillStyle = plus ? BLACK : LIME; g.fillRect(0, 0, 256, 56); g.fillStyle = plus ? LIME : BLACK; g.fillRect(64, 0, 128, 56); g.fillStyle = plus ? BLACK : LIME; g.fillRect(112, 24, 32, 8); if (plus) g.fillRect(124, 12, 8, 32); });
/** The strip for the GPS sensor along the inside of the wall: two rows of black and white. The real pattern is a code; this one only looks like it. */
const strip2 = (from: number) => print(2048, 28, g => { let k = from; g.fillStyle = '#f4f4f2'; g.fillRect(0, 0, 2048, 28); g.fillStyle = '#17191a'; for (let i = 0; i < 148; i++) { k = (k * 1103515245 + 12345) % 2147483648; const a = (k >> 16) & 1; g.fillRect(i * 13.84, a * 14, 14.6, 14); if ((k >> 20) % 5 === 0) g.fillRect(i * 13.84, 0, 14.6, 28); } });
function stickers() {
  const g = new THREE.Group(), add = (w: number, high: number, m: THREE.Material, x: number, y: number, z: number, turn: (o: THREE.Object3D) => void) => { const o = new THREE.Mesh(new THREE.PlaneGeometry(w, high), m); o.position.set(x, y, z); turn(o); o.receiveShadow = true; g.add(o); }, L = 8.3 * IN, W = 1.9 * IN, signs = [sign(false), sign(true)];
  for (const c of CORNERS) { const m = signs[+c.positive], off = HALF + IN, to = HALF - L / 2; add(L, W, m, c.x * to, c.y * off, WALL_H + 0.0008, () => {}); add(L, W, m, c.x * off, c.y * to, WALL_H + 0.0008, o => { o.rotation.z = Math.PI / 2; }); }
  for (let k = 0; k < 4; k++) { const a = (k * Math.PI) / 2; add(2 * HALF, 2 * IN, strip2(7 + 13 * k), Math.sin(a) * (HALF - 0.0006), -Math.cos(a) * (HALF - 0.0006), WALL_H - 1.25 * IN, o => o.rotation.set(-Math.PI / 2, 0, a, 'ZYX')); }
  const y = -70.42 * IN, z = 5.7 * IN, face = (o: THREE.Object3D) => { o.rotation.x = Math.PI / 2; }; // towards the audience, on the panels of the wall (picture on A-4)
  const plus = print(256, 224, c => { c.fillStyle = '#8d9194'; c.fillRect(0, 0, 226, 224); c.fillStyle = LIME; c.fillRect(226, 0, 30, 224); c.fillStyle = '#fff'; c.fillRect(56, 94, 112, 36); c.fillRect(94, 56, 36, 112); }), name = print(1024, 112, c => { c.fillStyle = '#8d9194'; c.beginPath(); c.roundRect(0, 0, 1024, 112, 56); c.fill(); c.fillStyle = '#fff'; c.font = '800 78px "Archivo Variable", Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('HIGH STAKES', 512, 60); });
  for (const s of [-1, 1]) add(8.4 * IN, 7.3 * IN, plus, s * 65.6 * IN, y, z, o => { o.rotation.set(Math.PI / 2, 0, 0); if (s > 0) (o as THREE.Mesh).geometry.attributes.uv.array.forEach((_, i, u) => { if (i % 2 === 0) u[i] = 1 - u[i]; }); }); add(32 * IN, 3.5 * IN, name, 0, y, z, face); return g;
}
function field() { const g = new THREE.Group(), low = plain(); g.add(stickers(), low); cad().then(c => { g.remove(low); g.add(c.still); }).catch(sorry); return g; }

// ---------- the strip under the field ----------
let last = '';
const SHORT = (n: string, i: number) => (/^Goal/.test(n) ? `Goal ${i + 1}` : n.replace(' Wall Stake', ' wall').replace('High Stake', 'High'));
function strip(host: HTMLElement, s: { play?: { board: unknown } }) {
  const b = s.play?.board as HighBoard | undefined; if (!b) return; const sig = JSON.stringify([b.stakes, b.climbs]); if (sig === last && host.firstElementChild?.classList.contains('stake')) return; last = sig;
  const climbs = [...b.climbs.red.map(l => ['red', l] as const), ...b.climbs.blue.map(l => ['blue', l] as const)].filter(c => c[1] > 0);
  host.replaceChildren(...b.stakes.map((k, i) => {
    const most = { goal: 6, neutral: 6, alliance: 2, high: 1 }[k.kind] ?? 6, base = k.kind === 'goal' ? 88 : 92, kids: SVGElement[] = [svg('rect', { x: 48, y: base - 10 * most - 8, width: 4, height: 10 * most + 8, fill: k.kind === 'goal' || k.kind === 'high' ? LIME : BLACK, class: 'base' }), svg('polygon', { points: `45,${base - 10 * most - 8} 55,${base - 10 * most - 8} 52,${base - 10 * most - 14} 48,${base - 10 * most - 14}`, fill: k.own === 'red' ? RED : k.own === 'blue' ? BLUE : LIME, class: 'base' }), k.kind === 'goal' ? svg('polygon', { points: '30,88 70,88 74,98 26,98', fill: LIME, class: 'base' }) : svg('rect', { x: 38, y: 92, width: 24, height: 6, fill: k.kind === 'high' ? LIME : BLACK, class: 'base' })];
    k.rings.forEach((c, n) => kids.push(svg('rect', { x: 36, y: base - 10 * (n + 1) + 0.5, width: 28, height: 9, rx: 4.5, fill: c === 'R' ? RED : BLUE, class: 'half', 'stroke-width': 0.8 })));
    if (k.corner) kids.push(svg('text', { x: 84, y: 98, 'text-anchor': 'middle', 'font-size': b.skills ? 15 : 20, 'font-weight': 800, fill: 'currentColor' }, b.skills ? '+5' : k.corner === 'positive' ? '+' : '−'));
    const name = SHORT(k.name, i), pts = (v: number, c: string) => (v ? h('i', { class: c }, v) : null);
    return h('div', { class: 'goal stake', title: `${k.name}: red ${k.red}, blue ${k.blue}${k.corner ? (b.skills ? ', in a corner, 5 points more' : `, in a ${k.corner === 'positive' ? 'Positive' : 'Negative'} Corner`) : ''}` }, svg('svg', { viewBox: '10 10 84 92', preserveAspectRatio: 'xMidYMax meet', role: 'img', 'aria-label': `${k.name}, ${k.rings.length ? k.rings.map(c => (c === 'R' ? 'red' : 'blue')).join(', ') : 'empty'}` }, kids),
      h('div', { class: 'pts' }, k.red || k.blue ? [pts(k.red, 'r'), pts(k.blue, 'b')] : h('i', { class: 'n' }, '0')), h('div', { class: 'name' }, h('span', {}, name)));
  }), h('div', { class: 'goal stake climbs', title: 'How high each robot has climbed' }, h('div', { class: 'levels-now' }, climbs.length ? climbs.map(([a, l]) => h('i', { class: a === 'red' ? 'r' : 'b' }, `Level ${l}`)) : h('i', { class: 'n' }, 'None')), h('div', { class: 'pts' }), h('div', { class: 'name' }, h('span', {}, 'Climbs'))));
}

export const HIGH_STAKES_UI: GameUi = {
  id: 'highstakes', field, strip, stripName: 'Rings on each stake', clearFloor: 'Clear floor: no goals or rings', steps: 'Click the field to add a point after the chosen step. Click a ring or goal to drive up to it.',
  noun: p => (p.kind === 'ring' ? (p.color === 'R' ? 'red ring' : 'blue ring') : 'mobile goal'),
  setup(t) {
    const rings = t.pieces('ring').map(r => r.body), goals = t.pieces('goal').map(g => g.body), tint = t.pieces('ring').map(r => (r.color === 'R' ? RED : BLUE));
    const ring = rings.length ? t.many(new THREE.TorusGeometry(RING.R, RING.r, 20, 48), look('#ffffff', { roughness: 0.38, clearcoat: 0.42, clearcoatRoughness: 0.26 }), rings, tint) : null, goal = goals.length ? t.many(goalPlain(), look(LIME, { roughness: 0.42, clearcoat: 0.34 }), goals) : null, was = (ring ?? goal)?.parent;
    cad().then(c => {
      if (!was || (ring ?? goal)!.parent !== was) return; if (ring) { ring.geometry.dispose(); ring.geometry = c.ring.clone(); }
      if (goal) c.goal.forEach((o, i) => { const m = (o.material as THREE.Material).clone(); if (m instanceof THREE.MeshStandardMaterial) { m.roughness = Math.min(m.roughness, 0.48); m.envMapIntensity = 1.1; } if (i) t.many(o.geometry.clone(), m, goals).instanceMatrix.copy(goal.instanceMatrix); else { goal.geometry.dispose(); (goal.material as THREE.Material).dispose(); goal.geometry = o.geometry.clone(); goal.material = m; } });
    }).catch(sorry);
  },
};
