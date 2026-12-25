"""Second CAD step: detailed pin and cup halves, plus collision outlines and tape shapes for src/core.
Usage: python tools/export_parts.py "<path to .STEP or .glb>"   (run after export_cad.py)
pinHalf: middle of the pin at z=0, tip at +z. cupHalf: waist at z=0, wide rim at +z."""
import sys, os, re, json, tempfile, cascadio, trimesh, numpy as np
src = sys.argv[1]; root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
if src.endswith('.glb'): glb = src
else: glb = os.path.join(tempfile.mkdtemp(), 'field.glb'); cascadio.step_to_glb(src, glb, 0.15, 0.4)
s = trimesh.load(glb); FLOOR = -0.2946
R = np.array([[1,0,0,0],[0,0,-1,0],[0,1,0,-FLOOR],[0,0,0,1.]]); Y = np.array([[1,0,0,0],[0,0,-1,0],[0,1,0,0],[0,0,0,1.]])
first = lambda p: s.geometry[next(k for k in s.geometry if k.startswith(p))]
def part(key):
    m = first(key); m = trimesh.Trimesh(m.vertices, m.faces); m.merge_vertices(digits_vertex=5); m.apply_transform(Y); return m
pin = part('276-9250-001_Yellow'); v = pin.vertices.copy(); v[:,2] = np.maximum(v[:,2], 0)  # the halves interlock below 0
pin = trimesh.Trimesh(v, pin.faces); pin.update_faces(pin.nondegenerate_faces()); pin.remove_unreferenced_vertices()
cup = part('276-9250-002_Clear'); v = cup.vertices * [1, -1, -1]; v[:,2] = np.maximum(v[:,2] + 0.085, 0)
cup = trimesh.Trimesh(v, cup.faces); cup.update_faces(cup.nondegenerate_faces()); cup.remove_unreferenced_vertices()
parts = trimesh.load(os.path.join(root, 'public/models/parts.glb'))
out = trimesh.Scene()
for n in ('toggle', 'loader'): out.add_geometry(parts.geometry[n], geom_name=n, node_name=n)
for n, m in (('pinHalf', pin), ('cupHalf', cup)):
    m.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(name=n, baseColorFactor=[255,255,255,255], metallicFactor=0.0, roughnessFactor=0.6)); out.add_geometry(m, geom_name=n, node_name=n); print(n, len(m.faces), m.bounds.round(4).tolist())
out.export(os.path.join(root, 'public/models/parts.glb'))
# Collision outline of the pin: support points of the true hull, above and at the flange.
def hull(pts):
    keep = set()
    for a in np.linspace(0, 2*np.pi, 18, endpoint=False):
        for t in (-0.35, 0.215, 1): keep.add(int(np.argmax(pts @ np.array([np.cos(a), np.sin(a), t]))))
    p = pts[sorted(keep)]; h = trimesh.convex.convex_hull(np.round(p, 5)); return np.round(h.vertices, 5).tolist()
raw = part('276-9250-001_Yellow'); cut = lambda z: raw.section([0,0,1],[0,0,z]).vertices
fl = np.vstack([cut(0.001), cut(0.0035)]); body = np.vstack([cut(z) for z in (0.0085, 0.012, 0.03, 0.05, 0.07, 0.08)] + [raw.vertices[raw.vertices[:,2] > 0.081]])
data = {'pinBody': hull(body), 'pinFlange': hull(np.vstack([fl, fl * [1,1,-1]]))}
for z in (0.004, 0.02, 0.041, 0.06, 0.0815):
    sec = cup.section([0,0,1],[0,0,z]); r = np.hypot(*sec.vertices[:,:2].T); print('cup z', z, 'inner', round(r.min()*1000,1), 'outer', round(r.max()*1000,1))
tape = []
for n in s.graph.nodes_geometry:
    T, g = s.graph[n]
    if 'Toggle Zones' in g:
        m = s.geometry[g].copy(); m.apply_transform(R @ T); tape += [np.round(t[:, :2], 4).tolist() for t, k in zip(m.triangles, m.face_normals) if k[2] > 0.5]
data['whiteTape'] = tape
tags = []
for n in s.graph.nodes_geometry:
    T, g = s.graph[n]
    if '-006_AprilTag' in g:
        m = s.geometry[g].copy(); m.apply_transform(R @ T); a = m.area_faces; nrm = np.array([(m.face_normals[np.abs(m.face_normals @ d) > .98] , 0)[1] for d in np.eye(3)]); k = int(re.search(r'AprilTag (\d)', g)[1])
        c = m.bounds.mean(0); tags.append({'id': k, 'c': np.round(c, 4).tolist(), 'ext': np.round(m.extents, 4).tolist()})
data['tags'] = tags
json.dump(data, open(os.path.join(root, 'src/core/shapes.json'), 'w')); print({k: len(x) for k, x in data.items()}); print(tags[:5])
