// Second step after export_vex.py: thins public/models/vex.glb without moving any surface by more than MAX_ERROR.
// Usage: node tools/thin_vex.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { MeshoptSimplifier as M } from 'meshoptimizer';
const file = new URL('../public/models/vex.glb', import.meta.url), MAX_ERROR = 0.00025, buf = readFileSync(file); await M.ready;
const jl = buf.readUInt32LE(12), j = JSON.parse(buf.subarray(20, 20 + jl)), bin = buf.subarray(20 + jl + 8);
const T = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }, W = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const read = i => { const a = j.accessors[i], v = j.bufferViews[a.bufferView], C = T[a.componentType], n = a.count * W[a.type], o = (v.byteOffset ?? 0) + (a.byteOffset ?? 0); return new C(bin.buffer.slice(bin.byteOffset + o, bin.byteOffset + o + n * C.BYTES_PER_ELEMENT)); };
const names = new Map(j.nodes.filter(n => n.mesh !== undefined).map(n => [n.mesh, n.name])), out = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [], buffers: [] }, blobs = []; let at = 0, before = 0, after = 0; const list = {};
const put = (a, type, ct, extra = {}) => { const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); out.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: b.length }); out.accessors.push({ bufferView: out.bufferViews.length - 1, componentType: ct, count: a.length / W[type], type, ...extra }); blobs.push(b); at += b.length; const pad = (4 - (at % 4)) % 4; if (pad) { blobs.push(Buffer.alloc(pad)); at += pad; } return out.accessors.length - 1; };
j.meshes.forEach((mesh, mi) => {
  const p = mesh.primitives[0], pos = read(p.attributes.POSITION), col = read(p.attributes.COLOR_0), k = col.length / (pos.length / 3); let idx = Uint32Array.from(read(p.indices)); before += idx.length / 3;
  const c3 = new Float32Array(pos.length); for (let i = 0; i < pos.length / 3; i++) for (let q = 0; q < 3; q++) c3[i * 3 + q] = col[i * k + q] / 255; // colour borders stay where they are
  idx = M.simplifyWithAttributes(idx, pos, 3, c3, 3, [1, 1, 1], null, 3, MAX_ERROR, ['ErrorAbsolute', 'Permissive', 'Prune'])[0];
  const map = new Map(), np = [], nc = [], ni = idx.map(v => { let n = map.get(v); if (n === undefined) { n = map.size; map.set(v, n); np.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); nc.push(...[0, 1, 2].map(q => col[v * k + q]), 255); } return n; });
  const lo = [0, 1, 2].map(q => np.reduce((a, v, i) => (i % 3 === q ? Math.min(a, v) : a), Infinity)), hi = [0, 1, 2].map(q => np.reduce((a, v, i) => (i % 3 === q ? Math.max(a, v) : a), -Infinity));
  out.meshes.push({ name: names.get(mi), primitives: [{ attributes: { POSITION: put(Float32Array.from(np), 'VEC3', 5126, { min: lo.map(Math.fround), max: hi.map(Math.fround) }), COLOR_0: put(Uint8Array.from(nc), 'VEC4', 5121, { normalized: true }) }, indices: map.size < 65536 ? put(Uint16Array.from(ni), 'SCALAR', 5123) : put(ni, 'SCALAR', 5125) }] });
  out.nodes.push({ mesh: mi, name: names.get(mi) }); out.scenes[0].nodes.push(mi); after += ni.length / 3; const part = names.get(mi).split('.')[0]; list[part] = (list[part] ?? 0) + ni.length / 3;
});
out.buffers.push({ byteLength: at }); let js = Buffer.from(JSON.stringify(out)); js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 32)]);
const head = Buffer.alloc(20); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + js.length + at, 8); head.writeUInt32LE(js.length, 12); head.writeUInt32LE(0x4e4f534a, 16); const bh = Buffer.alloc(8); bh.writeUInt32LE(at, 0); bh.writeUInt32LE(0x004e4942, 4);
writeFileSync(file, Buffer.concat([head, js, bh, ...blobs])); console.log(before, '->', after, 'triangles', JSON.stringify(list), ((28 + js.length + at) / 1e6).toFixed(2), 'MB');
