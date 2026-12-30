// Shapes that robots from earlier versions carry. New ones can no longer be added, but saved robots, backups and replays keep theirs.
import * as THREE from 'three';
import { IN } from '../core/field.ts';
import type { CadPart } from '../core/robot.ts';

interface Stored { id: string; pos: Float32Array; col: Uint8Array } // three corners per triangle, metres, z up
const cache = new Map<string, Stored>();
const db = () => new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('override-sim-cad', 1); r.onupgradeneeded = () => r.result.createObjectStore('parts', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const ask = <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => db().then(d => new Promise<T>((ok, no) => { const t = d.transaction('parts', mode), r = f(t.objectStore('parts')); t.oncomplete = () => { d.close(); ok(r.result); }; t.onerror = t.onabort = () => { d.close(); no(t.error ?? r.error); }; }));
/** Loads the triangles of these parts so they can be drawn. Returns the names of parts whose file is not in this browser. */
export async function loadCad(parts: CadPart[]): Promise<string[]> {
  const lost: string[] = []; for (const p of parts) if (!cache.has(p.id)) { const s = await ask<Stored | undefined>('readonly', o => o.get(p.id)).catch(() => undefined); if (s) cache.set(p.id, s); else lost.push(p.name); } return lost;
}
/** Triangles of these parts, for a replay file. */
export async function cadOf(parts: CadPart[]): Promise<Stored[]> { await loadCad(parts); return [...new Set(parts.map(p => p.id))].flatMap(id => cache.get(id) ?? []); }
/** Shows parts that came with a replay. They are not stored, and `drop` forgets them. */
export function lendCad(l: Stored[]) { for (const s of l) cache.set(s.id, s); return () => { for (const s of l) cache.delete(s.id); }; }
/** Deletes stored triangles that no saved robot uses any more. */
export async function pruneCad(used: Set<string>) { const keys = await ask<IDBValidKey[]>('readonly', o => o.getAllKeys()).catch(() => []); for (const k of keys) if (!used.has(String(k))) { await ask('readwrite', o => o.delete(k)).catch(() => {}); cache.delete(String(k)); } }

export function cadObject(c: CadPart): THREE.Object3D {
  const s = cache.get(c.id), g = new THREE.Group(); g.position.set(c.pos[0] * IN, c.pos[1] * IN, c.pos[2] * IN); g.rotation.set(...(c.rot.map(d => (d * Math.PI) / 180) as [number, number, number]), 'ZYX'); g.scale.setScalar(c.scale);
  if (s) { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(s.pos, 3)); geo.computeVertexNormals(); const m = new THREE.MeshStandardMaterial({ color: c.color ?? '#ffffff', roughness: 0.55, metalness: 0.15, side: THREE.DoubleSide, vertexColors: !c.color }); if (!c.color) geo.setAttribute('color', new THREE.BufferAttribute(s.col, 3, true)); g.add(new THREE.Mesh(geo, m)); }
  else if (c.hull.length) { const b = new THREE.Box3().setFromPoints(c.hull.map(p => new THREE.Vector3(...(p as [number, number, number])))), d = b.getSize(new THREE.Vector3()), m = new THREE.Mesh(new THREE.BoxGeometry(d.x, d.y, d.z), new THREE.MeshStandardMaterial({ color: '#9aa2a7', wireframe: true })); b.getCenter(m.position); g.add(m); }
  return g;
}
/** Triangles of the given parts as text, so a backup file holds the whole robot. */
export async function packCad(ids: Set<string>) { const out: Record<string, { pos: string; col: string }> = {}, b64 = (a: ArrayBufferView) => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); }; for (const id of ids) { const s = cache.get(id) ?? (await ask<Stored | undefined>('readonly', o => o.get(id)).catch(() => undefined)); if (s) out[id] = { pos: b64(s.pos), col: b64(s.col) }; } return out; }
export async function unpackCad(p: Record<string, { pos: string; col: string }>) { const raw = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0)); const kept: Stored[] = []; for (const [id, v] of Object.entries(p)) { if (typeof v.pos !== 'string' || typeof v.col !== 'string') continue; let b: Uint8Array; try { b = raw(v.pos); } catch { continue; } if (b.byteLength % 4) continue; let col: Uint8Array; try { col = raw(v.col); } catch { continue; } const s: Stored = { id, pos: new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4), col }; if (s.pos.length % 9 || s.col.length !== s.pos.length) continue; kept.push(s); } for (const s of kept) { cache.set(s.id, s); await ask('readwrite', o => o.put(s)); } }
