"""Turns VEX's official Push Back field CAD into public/models/pushback.glb, and prints the dimensions the physics uses.
Usage: python tools/export_pushback.py "<path to 276-9142 V5RC Push Back.STEP, or a .glb made from it>" [output.glb]
       (pip install cascadio trimesh numpy scipy; npm install in the project)
Output axes: metres, x to the blue wall, y away from the audience, z up, origin at the field's centre on the tiles.
Every shape is stored once; the goals, loaders and barriers that repeat are nodes that share it. Materials are named, and
their colours are linear as glTF asks. `block` is one block around its own middle, for the page to repeat."""
import os, re, subprocess, sys, tempfile, numpy as np, trimesh
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
src = sys.argv[1]; out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'public', 'models', 'pushback.glb')
if src.endswith('.glb'): glb = src
else:
    import cascadio
    glb = os.path.join(tempfile.mkdtemp(), 'field.glb'); cascadio.step_to_glb(src, glb, 0.15, 0.4)
s = trimesh.load(glb); FLOOR = -0.2946  # top of the tiles in the CAD
W = np.array([[0,0,-1,0],[-1,0,0,0],[0,1,0,-FLOOR],[0,0,0,1.]])  # the CAD has y up and the red wall at +z
where = {s.graph[n][1]: s.graph[n][0] for n in s.graph.nodes_geometry}
def turn(k):  # half turns about z
    c = -1 if k else 1; return np.diag([c, c, 1, 1.]).astype(float)
def move(x, y): m = np.eye(4); m[:2, 3] = x, y; return m
def tidy(m):
    m = trimesh.Trimesh(m.vertices, m.faces, process=True); m.merge_vertices(digits_vertex=6); m.update_faces(m.nondegenerate_faces()); m.remove_unreferenced_vertices(); return m
JS = """import { MeshoptSimplifier as M } from 'meshoptimizer'; await M.ready; const b = Buffer.concat(await Array.fromAsync(process.stdin)), n = b.readUInt32LE(0), a = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
process.stdout.write(Buffer.from(M.simplify(new Uint32Array(a, 4 + n * 12), new Float32Array(a, 4, n * 3), 3, 3, +process.argv[1], ['ErrorAbsolute', 'Prune'])[0].buffer));"""
done = {}
def thin(m, err, key=None):
    """Fewer triangles, with no surface moved by more than about `err` metres. Same simplifier as thin_vex.mjs."""
    if key in done: v, f = done[key]; return trimesh.Trimesh(v, f, process=False)
    r = subprocess.run(['node', '--input-type=module', '-e', JS, str(err)], input=np.uint32(len(m.vertices)).tobytes() + m.vertices.astype('<f4').tobytes() + m.faces.astype('<u4').tobytes(), stdout=subprocess.PIPE, check=True, cwd=ROOT)
    q = tidy(trimesh.Trimesh(m.vertices, np.frombuffer(r.stdout, '<u4').reshape(-1, 3)))
    if key: done[key] = q.vertices, q.faces
    return q
def pick(rx, near=None, err=1e-4):
    """All parts whose name fits, in field coordinates; `near(centre)` chooses among repeated ones."""
    l = []
    for g, T in where.items():
        if not re.match(rx + r'(_\d+)?$', g): continue
        c = trimesh.transform_points([s.geometry[g].bounds.mean(0)], W @ T)[0]
        if near is None or near(c): m = thin(tidy(s.geometry[g]), err, (re.sub(r'_\d+$', '', g), len(s.geometry[g].faces), err)); m.apply_transform(W @ T); l.append(m)
    if not l: sys.exit(f'nothing in the CAD is called {rx}')
    return l
# colours as in the manual's pictures, as shown on a screen
LOOK = {'clear': ('#dfeaf0', .3), 'orange': ('#e88a00', 1), 'black': ('#23272a', 1), 'white': ('#f2f4f4', 1), 'print': ('#c9cdcf', 1), 'steel': ('#8d9296', 1), 'red': ('#c8102e', 1), 'blue': ('#0090d8', 1), 'block': ('#ffffff', 1)}
def lin(h): c = np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)]) / 255; return np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
MAT = {k: trimesh.visual.material.PBRMaterial(name=k, baseColorFactor=np.round(np.append(lin(c), a) * 255).astype(np.uint8), metallicFactor=0.0, roughnessFactor=0.55, doubleSided=k in ('clear', 'white', 'print'), alphaMode='BLEND' if a < 1 else 'OPAQUE') for k, (c, a) in LOOK.items()}
scene, tris, seen = trimesh.Scene(), {}, []
def add(name, mat, parts, at=(np.eye(4),), sharp=28):
    m = tidy(trimesh.util.concatenate(parts)); m = trimesh.graph.smooth_shade(m, angle=np.radians(sharp)); m.visual = trimesh.visual.TextureVisuals(material=MAT[mat])
    for i, T in enumerate(at):
        node = f'{name}{i if len(at) > 1 else ""}.{mat}'
        if i: scene.graph.update(frame_to=node, matrix=T, geometry=f'{name}.{mat}')
        else: scene.add_geometry(m, geom_name=f'{name}.{mat}', node_name=node, transform=T)
    tris[f'{name}.{mat}'] = (len(m.faces), len(at))
def bolts(near, n=5e-4): return [m for rx in (r'SBT0832_.*', r'NNY_Imperial_.*') for m in pick(rx, near, n)]

# ---------- one long goal about its own middle; the other is the same, turned round ----------
GY = float(np.mean(pick('276-9142-103', lambda c: c[1] > 0)[0].bounds[:, 1])); far = lambda c: abs(c[1] - GY) < .08 and abs(c[0]) < .6 and c[2] > .004
def home(l, x=0., y=GY, k=0):
    for m in l: m.apply_transform(turn(k) @ move(-x, -y))
    return l
long = [move(0, GY), move(0, -GY) @ turn(1)]
add('longGoal', 'clear', home(pick('276-9142-103', far) + pick('276-9142-104', far)), long)
add('longGoal', 'orange', home(pick('276-9142-101', lambda c: abs(c[1] - GY) < .1) + pick('276-9142-102', far)), long)
add('longGoal', 'steel', home(bolts(far)), long)
tape = home(pick('Tape Lines -103', far)); [m.apply_transform(np.diag([1, 1.004, 1, 1])) for m in tape]; add('longGoal', 'white', tape, long)
# ---------- center goals ----------
mid = lambda c: abs(c[0]) < .3 and abs(c[1]) < .3 and c[2] > .004
add('upperGoal', 'clear', [m for m in pick('276-9142-202') if np.ptp(m.bounds[:, 2]) > .05]); add('upperGoal', 'white', [m for m in pick('276-9142-202') if np.ptp(m.bounds[:, 2]) < .05])
add('lowerGoal', 'clear', pick('276-9142-203')); add('centerPost', 'orange', pick('276-9142-201')); add('centerPost', 'steel', bolts(mid))
# ---------- one loader about the axis of its tube, +x into the field ----------
t = pick('276-9142-401', lambda c: c[0] < 0 and c[1] > 0); LX, LY = float(t[0].bounds[1, 0] - .053), float(t[0].bounds[:, 1].mean()); here = lambda c: abs(c[0] - LX) < .1 and abs(c[1] - LY) < .09 and c[2] > 0
spots = [move(LX, LY), move(LX, -LY), move(-LX, LY) @ turn(1), move(-LX, -LY) @ turn(1)]
add('loader', 'clear', home(t, LX, LY), spots); add('loader', 'orange', home(pick(r'276-9142-402.*', here), LX, LY), spots); add('loader', 'black', home(pick('276-8354-404', here, 3e-4), LX, LY), spots)
# ---------- park zones, tape, printed tiles, block ----------
for c, k in (('Red', 'red'), ('Blue', 'blue')): add('park', k, pick(f'276-9142-30[12]_{c}'))
add('parkCorner', 'black', pick('276-7500-101', lambda c: c[0] < 0, 2e-4) + pick('276-9142-30[34]', lambda c: c[0] < 0), [np.eye(4), turn(1)])
lift = lambda l, z: [m.apply_translation([0, 0, z]) or m for m in l]
line = lift(pick('Tape Lines -000_V5RC'), .0005); [m.update_faces(m.face_normals[:, 2] > .9) for m in line]; add('line', 'white', line); add('tiles', 'print', lift([m for m in pick(r'276-6904-001_276-6904-001-001') if np.ptp(m.bounds[:, 2]) < .001], .0005))
b = pick('276-9142-001_Instruction- Red', lambda c: abs(c[0]) < .7 and c[2] < .05)[0]; b.apply_translation(-b.bounds.mean(0)); add('block', 'block', [thin(max(b.split(only_watertight=False), key=lambda p: np.ptp(p.bounds)), 1e-4)], sharp=20)
data = scene.export(file_type='glb', include_normals=True); open(out, 'wb').write(data)
for k, (n, c) in tris.items(): print(f'{k:22}{n:7} triangles x{c}')
print(f'{sum(n for n, _ in tris.values())} triangles stored, {sum(n * c for n, c in tris.values())} drawn, {len(data) / 1e6:.2f} MB')

# ---------- checks: the shared shapes must lie where the CAD has every single one ----------
def off(rx, name, tol=.0012):
    a = trimesh.util.concatenate(pick(rx)).bounds; n = [scene.geometry[g].copy().apply_transform(T) for N in scene.graph.nodes_geometry for T, g in [scene.graph[N]] if g == name]; d = np.abs(trimesh.util.concatenate(n).bounds - a).max(); print(f'{name}: largest difference to the CAD {d * 1000:.2f} mm'); assert d < tol, name
off('276-9142-10[34]', 'longGoal.clear'); off('276-9142-10[12]', 'longGoal.orange'); off('276-9142-401', 'loader.clear'); off(r'276-9142-402.*', 'loader.orange'); off('276-9142-20[1]', 'centerPost.orange')
print(f'long goals y {GY:.4f}, loaders x {LX:.4f} y {LY:.4f}')
for c in ('Red', 'Blue'):
    l = sorted(tuple(np.round(m.bounds.mean(0), 4)) for m in pick(f'276-9142-001_Instruction ?- {c}')); print(c, len(l), 'blocks; on the field:', ' '.join(f'{x:.3f},{y:.3f},{z:.3f}' for x, y, z in l if abs(x) < 1.78))
