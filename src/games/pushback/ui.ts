// How Push Back looks: goals, loaders, barriers and blocks from the official field CAD (tools/export_pushback.py), loaded when
// the game is first chosen. The physics (shape.ts) has the same dimensions.
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { h, svg } from '../../ui/dom.ts';
import type { GameUi } from '../../ui/games.ts';
import { BLOCK_POINTS, GOALS, LOADERS, ZONE, type BlockColor } from './facts.ts';
import type { PushBoard } from './match.ts';
import { barrier, loaderHulls, plastic, posts, type Hull } from './shape.ts';

const RED = '#d0122c', BLUE = '#0086cf', hue = (c: BlockColor) => (c === 'R' ? RED : BLUE);
const look = (color: string, o: THREE.MeshPhysicalMaterialParameters = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.52, clearcoat: 0.2, clearcoatRoughness: 0.35, ...o }), hull = (l: number[][]) => new ConvexGeometry(l.map(p => new THREE.Vector3(p[0], p[1], p[2])));
const CLEAR = new THREE.MeshPhysicalMaterial({ color: '#dfeaf0', transparent: true, opacity: 0.26, roughness: 0.08, metalness: 0, side: THREE.DoubleSide, depthWrite: false }), EDGE = new THREE.LineBasicMaterial({ color: '#8fa3ad', transparent: true, opacity: 0.7 });
/** The block of the CAD, once it is there, and the blocks of the match that was set up before. */ let block: THREE.BufferGeometry | null = null, waiting: THREE.InstancedMesh | null = null;
/** Clear plastic with thin lines along its edges, or it would hardly be seen. */
const glass = (geo: THREE.BufferGeometry) => { const m = new THREE.Mesh(geo, CLEAR), l = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), EDGE); m.renderOrder = 2; l.renderOrder = 3; m.add(l); return m; };
function field() {
  const g = new THREE.Group();
  new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/pushback.glb`).then(({ scene }) => {
    const all: THREE.Mesh[] = []; scene.traverse(o => { if (o instanceof THREE.Mesh) all.push(o); });
    for (const m of all) {
      const s = m.material as THREE.MeshStandardMaterial; if (s.name === 'block') { block = m.geometry; continue; }
      const o = s.name === 'clear' ? glass(m.geometry) : new THREE.Mesh(m.geometry, s), flat = /^(line|tiles)/.test(m.name); o.name = m.name; m.matrixWorld.decompose(o.position, o.quaternion, o.scale); o.castShadow = s.name !== 'clear' && !flat; o.receiveShadow = true; if (flat) { s.polygonOffset = true; s.polygonOffsetFactor = -2; s.roughness = 0.85; } g.add(o);
    }
    if (block && waiting) { waiting.geometry.dispose(); waiting.geometry = block.clone(); }
  }).catch(e => { // the plain shapes of the physics, so that the game can be played all the same
    console.warn('No field model, so plain shapes are drawn:', e); const orange = look('#e88a00'), put = (l: Hull[], m: THREE.Material | null, x = 0, y = 0, a = 0) => { const o = new THREE.Group(); o.position.set(x, y, 0); o.rotation.z = a; for (const q of l) o.add(m ? new THREE.Mesh(hull(q), m) : glass(hull(q))); g.add(o); };
    for (const q of GOALS) { put(plastic(q), null, q.x, q.y, q.a); put(posts(q), orange, q.x, q.y, q.a); } for (const l of LOADERS) put(loaderHulls(), null, l.x, l.y, l.out < 0 ? Math.PI : 0); for (const red of [true, false]) put(barrier(red), look(red ? RED : BLUE));
  });
  return g;
}

// ---------- the strip under the field ----------
let last = '';
function strip(host: HTMLElement, s: { play?: { board: unknown } }) {
  const b = s.play?.board as PushBoard | undefined; if (!b) return; const sig = JSON.stringify([b.goals, b.loaders, b.parked]); if (sig === last && host.firstElementChild?.classList.contains('pushgoal')) return; last = sig; const word = (l: { c: BlockColor }[]) => (l.length ? l.map(k => (k.c === 'R' ? 'red' : 'blue')).join(', ') : 'empty');
  host.replaceChildren(...b.goals.map((q, i) => {
    const g = GOALS[i], W = g.long ? 150 : 72, d = 9.2, X = (at: number) => W / 2 + Math.max(-1, Math.min(1, at)) * (W / 2 - 1), kids: SVGElement[] = [svg('rect', { x: 1, y: 10, width: W - 2, height: 14, rx: 3, fill: 'none', class: 'base' })];
    if (g.long) { const z = (ZONE / g.half) * (W / 2); kids.push(svg('rect', { x: W / 2 - z, y: 7, width: z * 2, height: 20, fill: 'none', stroke: 'currentColor', 'stroke-width': 1, 'stroke-dasharray': '3 2' })); }
    q.row.forEach(k => kids.push(svg('rect', { x: X(k.at) - d / 2, y: 17 - d / 2, width: d, height: d, rx: 1.6, fill: hue(k.c), class: 'half', 'stroke-width': k.zone && g.long ? 1.5 : 0.6 })));
    const pts = (n: number, c: string) => (n ? h('i', { class: c }, n) : null), red = q.red * 3 + (q.by === 'red' ? g.bonus : 0), blue = q.blue * 3 + (q.by === 'blue' ? g.bonus : 0), sk = b.skills ? q.red + q.blue : 0;
    return h('div', { class: 'goal stake pushgoal', title: `${g.name}: ${q.red} red, ${q.blue} blue${q.by ? `, control bonus for ${q.by}` : ''}` }, svg('svg', { viewBox: `${(W - 150) / 2} 0 150 34`, preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': `${g.name}, ${word(q.row)}` }, kids),
      h('div', { class: 'pts' }, b.skills ? h('i', { class: sk ? 'r' : 'n' }, sk) : red || blue ? [pts(red, 'r'), pts(blue, 'b')] : h('i', { class: 'n' }, '0')), h('div', { class: 'name' }, h('span', {}, g.short)));
  }), h('div', { class: 'goal stake pushgoal', title: 'Blocks in the loaders, the lowest is the next one out' }, svg('svg', { viewBox: '0 0 92 72', preserveAspectRatio: 'xMidYMax meet', role: 'img', 'aria-label': `Loaders: ${LOADERS.map((l, i) => `${l.name} ${word(b.loaders[i].map(c => ({ c })))}`).join('; ')}` }, LOADERS.flatMap((l, i) => [svg('path', { d: `M${8 + i * 22} 4v64h12V4`, fill: 'none', stroke: hue(l.alliance === 'red' ? 'R' : 'B'), 'stroke-width': 1.4 }), ...b.loaders[i].slice(0, 7).map((c, n) => svg('rect', { x: 9.6 + i * 22, y: 57.5 - n * 9.2, width: 8.8, height: 8.6, rx: 1.6, fill: hue(c), class: 'half', 'stroke-width': 0.6 }))])), h('div', { class: 'pts' }, b.parked.red || b.parked.blue ? [b.parked.red ? h('i', { class: 'r' }, `${b.parked.red} parked`) : null, b.parked.blue ? h('i', { class: 'b' }, `${b.parked.blue} parked`) : null] : null), h('div', { class: 'name' }, h('span', {}, 'Loaders'))));
}
export const PUSH_BACK_UI: GameUi = {
  id: 'pushback', field, strip, stripName: 'Blocks in each goal and loader', clearFloor: 'Clear floor: no goals or blocks', steps: 'Click the field to add a point after the chosen step. Click a block to drive up to it.', noun: p => (p.color === 'R' ? 'red block' : 'blue block'),
  setup(t) { const l = t.pieces('block'); waiting = l.length ? t.many(block?.clone() ?? hull(BLOCK_POINTS), look('#ffffff', { roughness: 0.38, clearcoat: 0.34, clearcoatRoughness: 0.28 }), l.map(b => b.body), l.map(b => hue(b.color as BlockColor))) : null; },
  loads(side, s, ask) { if ((s?.play?.board as PushBoard | undefined)?.skills) return [h('p', {}, 'There are no match loads in skills (RSC3).')]; const n = s?.play?.stock[side]?.block ?? 0; return [h('p', {}, `Left for ${side}: ${n} block${n === 1 ? '' : 's'}. One fits when nothing is in the orange part of the loader.`), h('div', { class: 'btns two' }, ['far', 'near'].map((w, at) => h('button', { class: 'act', disabled: !n, onclick: () => ask({ at }) }, `Load ${w} loader`)))]; },
};
