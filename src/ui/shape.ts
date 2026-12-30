// Turns the light CAD meshes into smooth-looking ones.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Gives every point a number, the same one for points within about 0.01 mm. */
function weld(p: ArrayLike<number>, n: number) {
  const size = 2 ** Math.ceil(Math.log2(n * 2 + 1)), table = new Int32Array(size).fill(-1), q = new Int32Array(n * 3), id = new Int32Array(n); for (let i = 0; i < n * 3; i++) q[i] = Math.round(p[i] * 1e5);
  for (let i = 0; i < n; i++) { let h = (Math.imul(q[i * 3], 73856093) ^ Math.imul(q[i * 3 + 1], 19349663) ^ Math.imul(q[i * 3 + 2], 83492791)) & (size - 1);
    for (;;) { const o = table[h]; if (o < 0) { table[h] = i; id[i] = i; break; } if (q[o * 3] === q[i * 3] && q[o * 3 + 1] === q[i * 3 + 1] && q[o * 3 + 2] === q[i * 3 + 2]) { id[i] = o; break; } h = (h + 1) & (size - 1); } }
  return id;
}
/** Smooth shading that keeps edges sharper than `crease` radians. Faces count by their size and corner angle, so the long thin triangles of thinned CAD leave no streaks. */
export function smooth(src: THREE.BufferGeometry, crease: number): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone(), p = g.attributes.position.array, n = g.attributes.position.count, id = weld(p, n), F = n / 3, fn = new Float32Array(n), w = new Float32Array(n), out = new Float32Array(n * 3), lim = Math.cos(crease), count = new Int32Array(n + 1);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3(), P = [a, b, c];
  for (let f = 0; f < F; f++) {
    P.forEach((o, k) => o.fromArray(p, (f * 3 + k) * 3)); u.subVectors(b, a); v.subVectors(c, a); u.cross(v); const area = u.length(); if (area > 0) u.divideScalar(area); u.toArray(fn, f * 3);
    for (let k = 0; k < 3; k++) { const o = P[k]; u.subVectors(P[(k + 1) % 3], o); v.subVectors(P[(k + 2) % 3], o); w[f * 3 + k] = area * u.angleTo(v) || 0; }
  }
  for (let i = 0; i < n; i++) count[id[i] + 1]++; for (let i = 0; i < n; i++) count[i + 1] += count[i]; const at = count.slice(), list = new Int32Array(n); for (let i = 0; i < n; i++) list[at[id[i]]++] = i;
  for (let i = 0; i < n; i++) {
    const f = Math.floor(i / 3) * 3, x = fn[f], y = fn[f + 1], z = fn[f + 2]; let X = 0, Y = 0, Z = 0;
    for (let k = count[id[i]]; k < count[id[i] + 1]; k++) { const j = list[k], o = Math.floor(j / 3) * 3; if (fn[o] * x + fn[o + 1] * y + fn[o + 2] * z >= lim) { X += fn[o] * w[j]; Y += fn[o + 1] * w[j]; Z += fn[o + 2] * w[j]; } }
    const l = Math.hypot(X, Y, Z); out.set(l > 0 ? [X / l, Y / l, Z / l] : [x, y, z], i * 3);
  }
  return g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
}
/** The separate solids in a mesh, as lists of point numbers. */
function pieces(g: THREE.BufferGeometry) {
  const p = g.attributes.position, n = p.count, id = weld(p.array, n), up = Int32Array.from(id), idx = g.index?.array, m = idx?.length ?? n, find = (x: number) => { while (up[x] !== x) x = up[x] = up[up[x]]; return x; };
  for (let t = 0; t < m; t += 3) { const [a, b, c] = [0, 1, 2].map(k => find(idx ? idx[t + k] : t + k)); up[b] = a; up[find(c)] = a; }
  const out = new Map<number, number[]>(); for (let i = 0; i < n; i++) { const r = find(i); (out.get(r) ?? out.set(r, []).get(r)!).push(i); } return [...out.values()];
}
/** Redraws the rollers of an omni wheel (axle along y) as true barrels. In VEX's CAD a roller's outline is exactly the arc of the wheel's rim, so
 *  its place, length and bore come from the thinned mesh and the curve from that arc. */
export function omniRollers(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = src.attributes.position, box = new THREE.Box3(), v = new THREE.Vector3(), col = src.attributes.color, R = 0.0053;
  const parts = pieces(src).map(l => { box.makeEmpty(); for (const i of l) box.expandByPoint(v.fromBufferAttribute(p, i)); const c = box.getCenter(new THREE.Vector3()), a = Math.atan2(c.z, c.x); let len = 0, bore = 1; const t = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    for (const i of l) { v.fromBufferAttribute(p, i).sub(c); const s = v.dot(t); len = Math.max(len, Math.abs(s)); bore = Math.min(bore, Math.sqrt(Math.max(0, v.lengthSq() - s * s))); } return { a, y: c.y, r: Math.hypot(c.x, c.z), len, bore, n: l.length }; }).filter(q => q.len > 0.004);
  const mean = (k: 'r' | 'len' | 'bore') => { const s = parts.map(q => q[k]).sort((x, y) => x - y); return s[s.length >> 1]; }, C = mean('r'), L = mean('len'), bore = Math.max(0.0008, mean('bore')), edge = 0.00035, rim = (s: number) => Math.sqrt((C + R) ** 2 - s * s) - C;
  const pts = [[bore, -L + 0.0012], [bore, -L], [rim(L) - edge, -L], [rim(L) - edge * 0.3, -L + edge * 0.3]]; for (let i = 0; i <= 12; i++) { const s = (-1 + i / 6) * (L - edge); pts.push([rim(s), s]); } pts.push([rim(L) - edge * 0.3, L - edge * 0.3], [rim(L) - edge, L], [bore, L], [bore, L - 0.0012]);
  const one = smooth(new THREE.LatheGeometry(pts.map(q => new THREE.Vector2(q[0], q[1])), 28).deleteAttribute('uv'), 0.5), g = mergeGeometries(parts.map(q => one.clone().applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(Math.cos(q.a), 0, Math.sin(q.a)), new THREE.Vector3(-Math.sin(q.a), 0, Math.cos(q.a)), new THREE.Vector3(0, -1, 0)).setPosition(Math.cos(q.a) * C, q.y, Math.sin(q.a) * C))));
  if (!g) return src;
  const c = new Float32Array(g.attributes.position.count * 3), k = [col.getX(0), col.getY(0), col.getZ(0)]; for (let i = 0; i < c.length; i++) c[i] = k[i % 3]; return g.setAttribute('color', new THREE.BufferAttribute(c, 3));
}
/** Shades the parts of a tyre that run around the wheel (axle along y), rib tops and groove floors alike, as the cylinders they are, so their flat facets do not show. */
export function roundTread(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = g.attributes.position, n = g.attributes.normal, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < p.count; t += 3) {
    a.fromBufferAttribute(p, t); b.fromBufferAttribute(p, t + 1); c.fromBufferAttribute(p, t + 2); const r = [a, b, c].map(v => Math.hypot(v.x, v.z)); if (Math.max(...r) - Math.min(...r) > 0.0007) continue;
    const x = a.x + b.x + c.x, z = a.z + b.z + c.z, l = Math.hypot(x, z), f = b.clone().sub(a).cross(c.clone().sub(a)).normalize(), side = (f.x * x + f.z * z) / l; if (Math.abs(side) < 0.9) continue;
    [a, b, c].forEach((v, k) => n.setXYZ(t + k, (Math.sign(side) * v.x) / r[k], 0, (Math.sign(side) * v.z) / r[k]));
  }
  return g;
}
