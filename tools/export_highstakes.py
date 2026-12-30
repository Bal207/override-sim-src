"""Turns VEX's official High Stakes field CAD (276-8868-000) into one light model for the simulator, public/models/highstakes.glb.
Usage: python tools/export_highstakes.py "<path to .STEP, or a .glb made from it>" [output.glb]
       (pip install cascadio trimesh numpy scipy networkx; thins with node and the project's meshoptimizer)
Output axes: metres, z up, origin at field centre on the tile surface, red alliance at -x, audience at -y. "ring" and "goal_*" are
about their own origin; everything else stands where it belongs. Parts that repeat share one mesh. The field wall is left out: it
is the same Portable Perimeter (276-7596) that field.glb has. Prints the measurements that src/games/highstakes/field.ts uses."""
import sys, os, re, subprocess, tempfile, trimesh, numpy as np
from scipy.spatial import cKDTree
IN = 0.0254; src = sys.argv[1]; out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), '..', 'public', 'models', 'highstakes.glb')
if src.endswith('.glb'): glb = src
else:
    import cascadio
    glb = os.path.join(tempfile.mkdtemp(), 'highstakes.glb'); cascadio.step_to_glb(src, glb, 0.15, 0.4)
s = trimesh.load(glb); base = lambda g: re.sub(r'_\d+$', '', g)
nodes = {}
for n in s.graph.nodes_geometry:
    T, g = s.graph[n]; nodes.setdefault(base(g), []).append((g, T))
def span(k):
    v = np.concatenate([trimesh.transform_points(s.geometry[g].vertices, T) for g, T in nodes[k]]); return v.min(0), v.max(0)
lo, hi = span('276-6904-001')  # the 36 tiles give the middle of the field and the floor
R = np.array([[0, 0, -1, (lo[2] + hi[2]) / 2], [-1, 0, 0, (lo[0] + hi[0]) / 2], [0, 1, 0, -hi[1]], [0, 0, 0, 1.]])

srgb = lambda h: [((c / 12.92) if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4) for c in (int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))]
# The colours of the CAD file (which names some parts wrongly: a blue ring has a red skin there), checked against manual pages 15 and A-4.
LOOK = {'lime': ('#cedc00', 0, .5), 'red': ('#d22631', 0, .5), 'blue': ('#0077c8', 0, .5), 'black': ('#262628', 0, .55), 'grey': ('#6e7275', 0, .55), 'steel': ('#8b9093', .75, .42), 'bolt': ('#bfbfbf', .7, .4), 'white': ('#ffffff', 0, .42), 'tape': ('#f2f4f4', 0, .8)}
mats = {k: trimesh.visual.material.PBRMaterial(name=k, baseColorFactor=[round(255 * x) for x in srgb(c)] + [255], metallicFactor=m, roughnessFactor=r) for k, (c, m, r) in LOOK.items()}
THIN = '''const { MeshoptSimplifier: M } = await import(process.argv[1]); await M.ready; const l = []; for await (const c of process.stdin) l.push(c); const b = Buffer.concat(l), u = b.buffer.slice(b.byteOffset, b.byteOffset + b.length), [nv, nf, err] = new Float64Array(u, 0, 3);
const p = new Float32Array(u, 24, nv * 3), i = new Uint32Array(u, 24 + nv * 12, nf * 3); process.stdout.write(Buffer.from(M.simplify(i, p, 3, 3, err, ['ErrorAbsolute', 'Prune'])[0].buffer));'''
def thin(m, error):
    """Takes out triangles as long as no surface moves by more than `error` metres."""
    data = np.array([len(m.vertices), len(m.faces), error], np.float64).tobytes() + m.vertices.astype(np.float32).tobytes() + m.faces.astype(np.uint32).tobytes()
    lib = 'file://' + os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'node_modules', 'meshoptimizer', 'index.js'))
    f = np.frombuffer(subprocess.run(['node', '--input-type=module', '-e', THIN, lib], input=data, stdout=subprocess.PIPE, check=True).stdout, np.uint32).reshape(-1, 3); a = trimesh.Trimesh(m.vertices, f, process=False); a.remove_unreferenced_vertices(); return a
def weld(m): m = trimesh.Trimesh(m.vertices, m.faces, process=True); m.merge_vertices(digits_vertex=5); m.update_faces(m.nondegenerate_faces()); return m
def simp(m, error, look, angle=30):
    """Fewer triangles, but lit like the full part: every corner takes its normal from the nearest place on the original that faces the same way."""
    full = weld(m); few = thin(full, error)
    fine = trimesh.graph.smooth_shade(full, angle=np.radians(angle)); p, f = trimesh.sample.sample_surface(fine, 400000, seed=1)
    w = trimesh.triangles.points_to_barycentric(fine.triangles[f], p); n = (fine.vertex_normals[fine.faces[f]] * w[:, :, None]).sum(1); tree = cKDTree(p)
    few.update_faces(few.area_faces > 1e-10); tri = few.triangles; at = tri * 0.93 + tri.mean(1, keepdims=True) * 0.07; own = np.repeat(few.face_normals, 3, axis=0); _, near = tree.query(at.reshape(-1, 3), k=12)
    c = n[near]; fit = np.einsum('ijk,ik->ij', c, own); best = np.argmax(fit > 0.72, axis=1); r = np.arange(len(own)); got = c[r, best]; bad = fit[r, best] <= 0.72; got[bad] = own[bad]; got /= np.linalg.norm(got, axis=1, keepdims=True)
    key, first, back = np.unique(np.round(np.hstack([tri.reshape(-1, 3) * 2e4, got * 40])).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    a = trimesh.Trimesh(tri.reshape(-1, 3)[first], back.reshape(-1, 3), vertex_normals=got[first], process=False); a.visual = trimesh.visual.TextureVisuals(material=mats[look]); return a
def move(a, M):
    """A copy elsewhere, with its normals."""
    b = trimesh.Trimesh(trimesh.transform_points(a.vertices, M), a.faces, vertex_normals=a.vertex_normals @ M[:3, :3].T, process=False); b.visual = a.visual; return b
scene = trimesh.Scene()
def add(part, look, error, name=None, only=None):
    """Every placement of a part, all drawn from one mesh."""
    first = None; name = name or part
    for i, (g, T) in enumerate(sorted(nodes[part])):
        if only and not only((R @ T @ np.append(s.geometry[g].bounds.mean(0), 1))[:3] / IN): continue
        if first is None:
            first = T; m = move(simp(s.geometry[g], error, look), R @ T); scene.add_geometry(m, geom_name=name, node_name=name + '_0')
            print(f'{name:14}{len(m.faces):6} faces  size {np.round(m.extents / IN, 2)} in, z {np.round(m.bounds[:, 2] / IN, 2)} in, middle {np.round(m.bounds.mean(0)[:2] / IN, 2)}')
        else: scene.graph.update(frame_to=f'{name}_{i}', matrix=(R @ T) @ np.linalg.inv(R @ first), geometry=name)

# ---------- a ring: only the skin that shows. Its normals are those of a torus, but for the lettering ----------
g, T = nodes['276-8868-001_Red'][0]; m = trimesh.Trimesh(s.geometry[g].vertices, s.geometry[g].faces, process=True); m.merge_vertices(); print(f'ring: {abs(m.volume) * 1e6:.1f} cm3 of plastic')
m.apply_transform(R @ T); m.apply_translation(-m.bounds.mean(0)); q = m.triangles_center; k = np.hypot(np.hypot(q[:, 0], q[:, 1]) - 2.5 * IN, q[:, 2]); m.update_faces(k > 0.945 * IN); m.remove_unreferenced_vertices(); a = simp(m, 3e-4, 'white'); v = a.vertices; r = np.hypot(v[:, 0], v[:, 1]); away = np.stack([v[:, 0] * (1 - 2.5 * IN / r), v[:, 1] * (1 - 2.5 * IN / r), v[:, 2]], 1); d = np.linalg.norm(away, axis=1); n = a.vertex_normals.copy(); on = d > 0.985 * IN; n[on] = away[on] / d[on, None]
a = trimesh.Trimesh(v, a.faces, vertex_normals=n, process=False); a.visual = trimesh.visual.TextureVisuals(material=mats['white']); scene.add_geometry(a, geom_name='ring', node_name='ring'); print('ring', len(a.faces), 'faces')

# ---------- the mobile goal on the Autonomous Line, about its own origin ----------
mid = None
for part, look, error in (('276-8868-201', 'lime', 2e-4), ('276-8868-202', 'lime', 5e-5), ('276-8868-204', 'lime', 2e-4), ('276-8868-205_VOLT', 'lime', 2e-4), ('276-8868-203', 'steel', 5e-5), ('SBT0832_276-4995-001', 'bolt', 1.5e-4), ('276-8868-206_95893A815', 'bolt', 1.5e-4)):
    l = []
    for g, T in nodes[part]:
        c = (R @ T @ np.append(s.geometry[g].bounds.mean(0), 1))[:3] / IN
        if abs(c[0]) < 7 and abs(c[1] + 47.13) < 7: l.append(move(simp(s.geometry[g], error, look), R @ T))
    m = l[0] if len(l) == 1 else trimesh.util.concatenate(l); mid = m.bounds.mean(0) * [1, 1, 0] if mid is None else mid; m = move(m, trimesh.transformations.translation_matrix(-mid)); name = 'goal_' + re.sub(r'^.*(20[1-6]|4995).*$', r'\1', part)
    scene.add_geometry(m, geom_name=name, node_name=name); print(f'{name:14}{len(m.faces):6} faces  size {np.round(m.extents / IN, 2)} in, z {np.round(m.bounds[:, 2] / IN, 2)} in')
print('goals stand at', [np.round((R @ T @ np.append(s.geometry[g].bounds.mean(0), 1))[:2] / IN, 2).tolist() for g, T in nodes['276-8868-201']])

# ---------- what stands still ----------
add('276-8868-052', 'black', 1e-4, 'post'); add('276-5369-010', 'black', 2e-4, 'foot'); add('276-8868-056', 'lime', 4e-4, 'sleeve'); add('276-8868-057', 'lime', 3e-4, 'plug')
for tail, look in (('_BLACK', 'black'), ('_GREY', 'grey'), ('', 'lime')): add('276-8868-053' + tail, look, 1e-4, 'rung' + tail.lower()); add('276-8868-051' + tail, look, 2.5e-4, 'joint' + tail.lower())
add('276-8868-058', 'lime', 5e-5, 'high_pole'); add('276-8868-304', 'black', 5e-5, 'pole')
for a, c in (('Red', 'red'), ('Blue', 'blue')): add('276-8868-302_' + a, c, 5e-5, 'pole_' + c); add('276-8868-205_' + a.upper(), c, 2e-4, 'cap_' + c)
add('276-8868-205_VOLT', 'lime', 2e-4, 'cap', lambda c: c[2] > 20)
add('field_tape', 'tape', 0, 'tape')
scene.export(out); print(out, os.path.getsize(out) // 1024, 'KB')
