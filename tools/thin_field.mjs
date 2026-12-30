// Third step after export_cad.py and export_parts.py: thins the Override field and its pieces (field.glb, parts.glb) without moving
// any surface by more than the error given here, in metres. VEX's CAD has up to 17 000 triangles in one cup, far more than can be seen.
// Usage: node tools/thin_field.mjs [folder with the exported files]   (writes to public/models)
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { MeshoptSimplifier as M } from 'meshoptimizer';
const OUT = path.join(import.meta.dirname, '../public/models'), FROM = process.argv[2] ?? OUT, FINE = 0.0001, PLAIN = 0.00025; await M.ready;
const T = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }, W = { SCALAR: 1, VEC3: 3 };
for (const file of ['parts.glb', 'field.glb']) {
  const buf = readFileSync(path.join(FROM, file)), jl = buf.readUInt32LE(12), j = JSON.parse(buf.subarray(20, 20 + jl)), bin = buf.subarray(20 + jl + 8), views = [], accessors = [], blobs = [], list = {}; let at = 0, before = 0, after = 0;
  const read = i => { const a = j.accessors[i], v = j.bufferViews[a.bufferView], C = T[a.componentType], n = a.count * W[a.type], o = (v.byteOffset ?? 0) + (a.byteOffset ?? 0); return new C(bin.buffer.slice(bin.byteOffset + o, bin.byteOffset + o + n * C.BYTES_PER_ELEMENT)); };
  const put = (a, type, ct, extra = {}) => { const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); views.push({ buffer: 0, byteOffset: at, byteLength: b.length }); accessors.push({ bufferView: views.length - 1, componentType: ct, count: a.length / W[type], type, ...extra }); blobs.push(b); at += b.length; const pad = (4 - (at % 4)) % 4; if (pad) { blobs.push(Buffer.alloc(pad)); at += pad; } return accessors.length - 1; };
  for (const n of j.nodes) if (n.mesh !== undefined) for (const p of j.meshes[n.mesh].primitives) {
    const raw = read(p.attributes.POSITION), src = p.indices === undefined ? Uint32Array.from({ length: raw.length / 3 }, (_, i) => i) : read(p.indices), ids = new Map(), pos = []; before += src.length / 3;
    const same = i => { const k = [0, 1, 2].map(q => Math.round(raw[i * 3 + q] * 1e5)).join(); let v = ids.get(k); if (v === undefined) { v = ids.size; ids.set(k, v); pos.push(raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]); } return v; };
    let idx = []; for (let t = 0; t < src.length; t += 3) { const [a, b, c] = [same(src[t]), same(src[t + 1]), same(src[t + 2])]; if (a !== b && b !== c && a !== c) idx.push(a, b, c); }
    const P = Float32Array.from(pos); if (!n.name.startsWith('tape')) idx = M.simplify(Uint32Array.from(idx), P, 3, 3, file === 'parts.glb' || /^(goal|tags|toggle)/.test(n.name) ? FINE : PLAIN, ['ErrorAbsolute', 'Permissive', 'Prune'])[0];
    const map = new Map(), np = [], ni = Array.from(idx, v => { let k = map.get(v); if (k === undefined) { k = map.size; map.set(v, k); np.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); } return k; }), lim = f => [0, 1, 2].map(q => Math.fround(np.reduce((a, v, i) => (i % 3 === q ? f(a, v) : a), f === Math.min ? Infinity : -Infinity)));
    p.attributes = { POSITION: put(Float32Array.from(np), 'VEC3', 5126, { min: lim(Math.min), max: lim(Math.max) }) }; p.indices = map.size < 65536 ? put(Uint16Array.from(ni), 'SCALAR', 5123) : put(Uint32Array.from(ni), 'SCALAR', 5125); after += ni.length / 3; list[n.name] = `${src.length / 3} to ${ni.length / 3}`;
  }
  for (const m of j.meshes) delete m.extras; // the exporter leaves long lists of point numbers here
  Object.assign(j, { accessors, bufferViews: views, buffers: [{ byteLength: at }] }); let js = Buffer.from(JSON.stringify(j)); js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 32)]);
  const head = Buffer.alloc(20), bh = Buffer.alloc(8); [0x46546c67, 2, 28 + js.length + at, js.length, 0x4e4f534a].forEach((v, i) => head.writeUInt32LE(v, i * 4)); bh.writeUInt32LE(at, 0); bh.writeUInt32LE(0x004e4942, 4);
  const all = Buffer.concat([head, js, bh, ...blobs]); writeFileSync(path.join(OUT, file), all); console.log(file, before, 'to', after, 'triangles,', (buf.length / 1e6).toFixed(2), 'to', (all.length / 1e6).toFixed(2), 'MB', JSON.stringify(list));
}
