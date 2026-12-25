// Imported CAD: reading files, keeping their triangles in this browser, and working out collision shapes.
import * as THREE from 'three';
import { IN } from '../core/field.ts';
import type { CadPart } from '../core/robot.ts';

export const CAD_TYPES = '.step,.stp,.iges,.igs,.glb,.gltf,.stl,.obj';
const MAX_TRIANGLES = 160_000, MAX_BYTES = 150e6;
interface Stored { id: string; pos: Float32Array; col: Uint8Array } // three corners per triangle, metres, z up
const cache = new Map<string, Stored>();
const db = () => new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('override-sim-cad', 1); r.onupgradeneeded = () => r.result.createObjectStore('parts', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const ask = <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => db().then(d => new Promise<T>((ok, no) => { const t = d.transaction('parts', mode), r = f(t.objectStore('parts')); t.oncomplete = () => { d.close(); ok(r.result); }; t.onerror = t.onabort = () => { d.close(); no(t.error ?? r.error); }; }));
/** Loads the triangles of these parts so they can be drawn. Returns the names of parts whose file is not in this browser. */
export async function loadCad(parts: CadPart[]): Promise<string[]> {
  const lost: string[] = []; for (const p of parts) if (!cache.has(p.id)) { const s = await ask<Stored | undefined>('readonly', o => o.get(p.id)).catch(() => undefined); if (s) cache.set(p.id, s); else lost.push(p.name); } return lost;
}
/** Deletes stored triangles that no saved robot uses any more. */
export async function pruneCad(used: Set<string>) { const keys = await ask<IDBValidKey[]>('readonly', o => o.getAllKeys()).catch(() => []); for (const k of keys) if (!used.has(String(k))) { await ask('readwrite', o => o.delete(k)).catch(() => {}); cache.delete(String(k)); } }

export function cadObject(c: CadPart): THREE.Object3D {
  const s = cache.get(c.id), g = new THREE.Group(); g.position.set(c.pos[0] * IN, c.pos[1] * IN, c.pos[2] * IN); g.rotation.set(...(c.rot.map(d => (d * Math.PI) / 180) as [number, number, number]), 'ZYX'); g.scale.setScalar(c.scale);
  if (s) { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(s.pos, 3)); geo.computeVertexNormals(); const m = new THREE.MeshStandardMaterial({ color: c.color ?? '#ffffff', roughness: 0.55, metalness: 0.15, side: THREE.DoubleSide, vertexColors: !c.color }); if (!c.color) geo.setAttribute('color', new THREE.BufferAttribute(s.col, 3, true)); g.add(new THREE.Mesh(geo, m)); }
  else if (c.hull.length) { const b = new THREE.Box3().setFromPoints(c.hull.map(p => new THREE.Vector3(...(p as [number, number, number])))), d = b.getSize(new THREE.Vector3()), m = new THREE.Mesh(new THREE.BoxGeometry(d.x, d.y, d.z), new THREE.MeshStandardMaterial({ color: '#9aa2a7', wireframe: true })); b.getCenter(m.position); g.add(m); }
  return g;
}
/** Points on the outside of a shape, found by looking from many directions. Their convex hull is the collision shape. */
export function hullPoints(p: ArrayLike<number>, n = 64): number[][] {
  const out = new Map<string, number[]>(), dirs = [...[0, 1, 2].flatMap(k => [1, -1].map(s => [0, 1, 2].map(i => (i === k ? s : 0)))), ...Array.from({ length: n }, (_, i) => { const z = 1 - (2 * i + 1) / n, r = Math.sqrt(1 - z * z), a = i * 2.399963; return [r * Math.cos(a), r * Math.sin(a), z]; })];
  for (const [a, b, c] of dirs) { let best = -Infinity, k = 0; for (let i = 0; i < p.length; i += 3) { const d = p[i] * a + p[i + 1] * b + p[i + 2] * c; if (d > best) { best = d; k = i; } } const v = [p[k], p[k + 1], p[k + 2]].map(x => +x.toFixed(5)); out.set(v.join(), v); }
  return [...out.values()];
}
/** One shape of a file. Copies of the same shape share `pos` and `idx`, and are thinned once. */
interface Shape { pos: Float32Array; idx: Uint32Array; mat: THREE.Matrix4 | null; rgb: number[] }
/** Joins corners at the same place, so neighbouring triangles know about each other. */
function weld(pos: Float32Array, idx: Uint32Array) {
  const n = pos.length / 3, size = 1 << Math.ceil(Math.log2(n * 2 + 2)), table = new Int32Array(size).fill(-1), to = new Uint32Array(n);
  for (let i = 0; i < n; i++) { const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], f = new Int32Array(new Float32Array([x + 0, y + 0, z + 0]).buffer); let h = (Math.imul(f[0], 73856093) ^ Math.imul(f[1], 19349663) ^ Math.imul(f[2], 83492791)) >>> 0; h = (h ^ (h >>> 15)) & (size - 1);
    for (;;) { const k = table[h]; if (k < 0) { table[h] = i; to[i] = i; break; } if (pos[k * 3] === x && pos[k * 3 + 1] === y && pos[k * 3 + 2] === z) { to[i] = k; break; } h = (h + 1) & (size - 1); } }
  return idx.map(k => to[k]);
}
/** Thins shapes to about `limit` triangles in all and puts them in one list, three corners per triangle. */
async function flatten(shapes: Shape[], limit: number) {
  const total = shapes.reduce((a, s) => a + s.idx.length / 3, 0); let use = shapes.map(s => ({ ...s }));
  if (total > limit) {
    const { MeshoptSimplifier: M } = await import('meshoptimizer'); await M.ready; const keep = limit / total, done = new Map<Uint32Array, Uint32Array>();
    for (const s of use) { let r = done.get(s.idx); if (!r) { const full = weld(s.pos, s.idx), goal = Math.max(36, Math.floor((full.length * keep) / 3) * 3); r = full.length > 36 ? M.simplify(full, s.pos, 3, goal, 0.05, [])[0] : full; if (r.length > goal * 2) r = M.simplifySloppy(full, s.pos, 3, null, goal, 0.1)[0]; done.set(s.idx, r); } s.idx = r; }
    use = use.filter(s => s.idx.length); let n = use.reduce((a, s) => a + s.idx.length / 3, 0);
    if (n > limit * 2) { // thousands of screws: leave out the smallest shapes
      const span = new Map<Shape, number>(use.map(s => { const b = new THREE.Box3(), v = new THREE.Vector3(); for (const k of s.idx) b.expandByPoint(v.fromArray(s.pos, k * 3)); return [s, b.getSize(v).length() * (s.mat ? s.mat.getMaxScaleOnAxis() : 1)]; })); use.sort((a, b) => span.get(b)! - span.get(a)!); while (n > limit * 2) n -= use.pop()!.idx.length / 3;
    }
  }
  const count = use.reduce((a, s) => a + s.idx.length, 0), pos = new Float32Array(count * 3), col = new Uint8Array(count * 3), v = new THREE.Vector3(); let o = 0;
  for (const s of use) for (const k of s.idx) { v.fromArray(s.pos, k * 3); if (s.mat) v.applyMatrix4(s.mat); v.toArray(pos, o); col[o] = s.rgb[0]; col[o + 1] = s.rgb[1]; col[o + 2] = s.rgb[2]; o += 3; }
  return { pos, col, total };
}
async function read(file: File, stop: AbortSignal): Promise<{ shapes: Shape[]; unit: number }> {
  const ext = file.name.toLowerCase().split('.').pop()!, buf = await file.arrayBuffer(), shapes: Shape[] = [], rgb = (c?: ArrayLike<number>) => (c ? [0, 1, 2].map(i => Math.round(255 * Math.max(0, Math.min(1, c[i])))) : [176, 184, 189]);
  if (/^(step|stp|iges|igs)$/.test(ext)) { // the CAD kernel runs in its own thread so the page stays responsive
    const w = new Worker(new URL('../worker/step.worker.ts', import.meta.url), { type: 'module' });
    try { const r = await new Promise<{ meshes: { pos: Float32Array; idx: Uint32Array; color?: number[] }[]; error?: string }>((ok, no) => { stop.addEventListener('abort', () => no(new Error('Import cancelled.'))); w.onmessage = e => ok(e.data); w.onerror = e => no(new Error(e.message || 'The CAD reader stopped.')); w.postMessage({ kind: ext.startsWith('i') ? 'iges' : 'step', buf }, [buf]); }); if (r.error) throw new Error(r.error); if (!r.meshes.length) throw new Error(file.size > 30e6 ? `${file.name} is too big for the STEP reader in the browser. Export it as GLB or STL, or export fewer parts.` : `${file.name} contains no solid shapes.`);
      for (const m of r.meshes) shapes.push({ pos: m.pos, idx: m.idx, mat: null, rgb: rgb(m.color) }); } finally { w.terminate(); }
    return { shapes, unit: 0.001 };
  }
  const known = new Map<string, { pos: Float32Array; idx: Uint32Array }>(), stand = new THREE.Matrix4().makeRotationX(Math.PI / 2);
  const take = (o: THREE.Object3D, up: boolean) => { o.updateMatrixWorld(true); o.traverse(m => { if (!(m instanceof THREE.Mesh)) return; const g = m.geometry as THREE.BufferGeometry, p = g.attributes.position; let k = known.get(g.uuid);
    if (!k) { const pos = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { pos[i * 3] = p.getX(i); pos[i * 3 + 1] = p.getY(i); pos[i * 3 + 2] = p.getZ(i); } k = { pos, idx: g.index ? new Uint32Array(g.index.array) : Uint32Array.from({ length: p.count }, (_, i) => i) }; known.set(g.uuid, k); }
    const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial; shapes.push({ ...k, mat: up ? stand.clone().multiply(m.matrixWorld) : m.matrixWorld.clone(), rgb: rgb(mat?.color?.toArray()) }); }); };
  if (ext === 'stl') { const { STLLoader } = await import('three/addons/loaders/STLLoader.js'); take(new THREE.Mesh(new STLLoader().parse(buf), new THREE.MeshStandardMaterial({ color: '#b0b8bd' })), false); return { shapes, unit: 0.001 }; }
  if (ext === 'obj') { const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js'); take(new OBJLoader().parse(new TextDecoder().decode(buf)), false); return { shapes, unit: 0.001 }; }
  if (ext === 'glb' || ext === 'gltf') { const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js'); take((await new GLTFLoader().parseAsync(buf, '')).scene, true); return { shapes, unit: 1 }; }
  throw new Error('Use a STEP, IGES, GLB, STL or OBJ file. In Onshape, Fusion, Inventor or SolidWorks choose Export, then STEP or GLB.');
}
/** Reads a CAD file into a part centred on its mount, resting at height 0. */
export async function importCad(file: File, stop = new AbortController().signal): Promise<{ part: CadPart; size: [number, number, number]; triangles: number; reduced: boolean }> {
  if (file.size > MAX_BYTES) throw new Error(`${file.name} is ${(file.size / 1e6).toFixed(0)} MB. The limit is ${MAX_BYTES / 1e6} MB; export a simplified assembly.`);
  const f = await read(file, stop), r = { ...(await flatten(f.shapes, MAX_TRIANGLES)), unit: f.unit }; if (r.pos.length < 36) throw new Error(`${file.name} contains no solid shapes.`);
  let u = r.unit; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], measure = () => { lo.fill(Infinity); hi.fill(-Infinity); for (let i = 0; i < r.pos.length; i++) { const k = i % 3; if (r.pos[i] < lo[k]) lo[k] = r.pos[i]; if (r.pos[i] > hi[k]) hi[k] = r.pos[i]; } }; measure();
  const big = Math.max(...hi.map((v, i) => v - lo[i])); if (!Number.isFinite(big) || big <= 0) throw new Error(`${file.name} could not be read. Its shapes have no size.`);
  if (big * u > 20) u *= 0.001; else if (big * u < 0.004) u = u === 0.001 ? (big * 0.0254 < 3 ? 0.0254 : 1) : u; // files often lie about units
  const mid = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]]; for (let i = 0; i < r.pos.length; i++) r.pos[i] = (r.pos[i] - mid[i % 3]) * u;
  const hull = hullPoints(r.pos), id = crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join(''), kept: Stored = { id, pos: r.pos, col: r.col };
  cache.set(id, kept); await ask('readwrite', o => o.put(kept)).catch(() => { throw new Error('This browser has no room left to store the part. Remove another part, or export a simpler one.'); });
  return { part: { id, name: file.name.replace(/\.[^.]+$/, ''), on: 'base', pos: [0, 0, 0], rot: [0, 0, 0], scale: 1, collide: 'none', hull }, size: hi.map((v, i) => ((v - lo[i]) * u) / IN) as [number, number, number], triangles: r.total, reduced: r.total > r.pos.length / 9 };
}
/** Triangles of the given parts as text, so a backup file holds the whole robot. */
export async function packCad(ids: Set<string>) { const out: Record<string, { pos: string; col: string }> = {}, b64 = (a: ArrayBufferView) => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); }; for (const id of ids) { const s = cache.get(id) ?? (await ask<Stored | undefined>('readonly', o => o.get(id)).catch(() => undefined)); if (s) out[id] = { pos: b64(s.pos), col: b64(s.col) }; } return out; }
export async function unpackCad(p: Record<string, { pos: string; col: string }>) { const raw = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0)); for (const [id, v] of Object.entries(p)) { const s: Stored = { id, pos: new Float32Array(raw(v.pos).buffer), col: raw(v.col) }; if (s.pos.length % 9 || s.col.length !== s.pos.length) continue; cache.set(id, s); await ask('readwrite', o => o.put(s)); } }
