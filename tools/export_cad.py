"""Turns VEX's official field CAD into light meshes for the simulator.
Usage: python tools/export_cad.py "<path to .STEP>"   (pip install cascadio trimesh numpy scipy fast-simplification)
Output axes: metres, z up, origin at field centre on the tile surface."""
import sys, os, re, tempfile, cascadio, trimesh, numpy as np, fast_simplification as fs
src = sys.argv[1]; out = os.path.join(os.path.dirname(__file__), '..', 'public', 'models')
if src.endswith('.glb'): glb = src
else:
    glb = os.path.join(tempfile.mkdtemp(), 'field.glb'); cascadio.step_to_glb(src, glb, 0.15, 0.4)
s = trimesh.load(glb)
FLOOR = -0.2946
R = np.array([[1,0,0,0],[0,0,-1,0],[0,1,0,-FLOOR],[0,0,0,1.]])
def simp(m, target):
    m = trimesh.Trimesh(m.vertices, m.faces, process=True); m.merge_vertices()
    if len(m.faces) > target:
        v, f = fs.simplify(m.vertices.astype(np.float32), m.faces, target_count=target); m = trimesh.Trimesh(v, f)
    return m
def color(m, rgba, name):
    m = m.copy(); a = trimesh.graph.smooth_shade(m, angle=np.radians(28)) if len(m.faces) < 400000 else m
    a.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(name=name, baseColorFactor=rgba, metallicFactor=0.0, roughnessFactor=0.6)); return a
first = lambda p: s.geometry[next(k for k in s.geometry if k.startswith(p))]
YUP = np.array([[1,0,0,0],[0,0,-1,0],[0,1,0,0],[0,0,0,1.]])  # part-local y axis -> z
parts = trimesh.Scene()
for name, key, n in (('pinHalf','276-9250-001_Yellow',2600), ('cupHalf','276-9250-002_Clear',2600)):
    m = simp(first(key), n); m.apply_transform(YUP); parts.add_geometry(color(m,[255,255,255,255],name), geom_name=name, node_name=name)
def placed(pred, target, skip=None):
    ms = []; cache = {}
    for n in s.graph.nodes_geometry:
        T, g = s.graph[n]
        if not pred(g): continue
        base = re.sub(r'(?<=\D)_\d+$', '', re.sub(r'(_\d+)$', '', g))
        key = (base, len(s.geometry[g].faces))
        if key not in cache: cache[key] = simp(s.geometry[g], target)
        m = cache[key].copy(); m.apply_transform(R @ T)
        if skip and skip(m): continue
        ms.append(m)
    return trimesh.util.concatenate(ms) if ms else None
# One toggle at the -x wall and one loader sleeve per colour, in field coordinates about their own origin
tog = placed(lambda g: g.startswith('276-9250-023_') or g=='276-9250-024' or re.match(r'276-9250-024_\d',g), 1500, lambda m: m.centroid[0] > -1.6)
tog.apply_translation([1.8105, 0, -0.3354]); parts.add_geometry(color(tog,[255,255,255,255],'toggle'), geom_name='toggle', node_name='toggle')
sl = placed(lambda g: '031_Red' in g, 3000, lambda m: m.centroid[1] < 0)
sl.apply_translation([1.7832, -1.4926, 0]); parts.add_geometry(color(sl,[255,255,255,255],'loader'), geom_name='loader', node_name='loader')
parts.export(os.path.join(out,'parts.glb'))
st = trimesh.Scene()
def add(name, m, c):
    if m is None: print('missing', name); return
    st.add_geometry(color(m,c,name), geom_name=name, node_name=name); print(name, len(m.faces), m.bounds.round(3).tolist())
goal = lambda cond: placed(lambda g: '-003_Master' in g, 5000, lambda m: not cond(m.centroid))
short = lambda c: c[2] < 0.08
add('goalRed',  goal(lambda c: short(c) and c[0]+c[1] < 0), [200,28,45,255])
add('goalBlue', goal(lambda c: short(c) and c[0]+c[1] > 0), [0,140,205,255])
add('goalBlack', trimesh.util.concatenate([goal(lambda c: not short(c)), placed(lambda g: re.match(r'276-9250-00[45](_\d+)?$', g), 4000)]), [30,32,35,255])
add('tags', placed(lambda g: '-006_AprilTag' in g, 900), [235,235,235,255])
add('loaderFrame', placed(lambda g: re.match(r'276-9250-03[2]', g), 800), [28,30,32,255])
add('toggleMount', placed(lambda g: re.match(r'276-9250-02[12](_\d+)?$', g), 900), [28,30,32,255])
for nm, k, c in (('tapeRed','Red Loader Zone',[205,30,45,255]),('tapeBlue','Blue Loader Zone',[0,140,205,255]),('tapeWhite','Toggle Zones',[240,240,240,255])):
    m = placed(lambda g: k in g, 1e9); m.apply_translation([0,0,0.0006]); add(nm, m, c)
per = [k for k in s.geometry if k.startswith('276-7596')]
add('perimeter', placed(lambda g: re.match(r'276-7596-(35[01]|316|317|014|015)', g), 1500), [214,216,218,255])
st.export(os.path.join(out,'field.glb'))
for f in ('parts.glb','field.glb'): print(f, os.path.getsize(os.path.join(out,f))//1024, 'KB')
