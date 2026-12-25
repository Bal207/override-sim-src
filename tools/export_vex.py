"""Turns STEP files of real VEX parts into the light meshes the robot is drawn with (public/models/vex.glb).
Usage: python tools/export_vex.py "<folder of STEP or GLB files>"   (pip install cascadio trimesh numpy scipy), then `node tools/thin_vex.mjs`
Files are named after the keys of PARTS below, e.g. omni325.step for 276-8026. README.md lists which file is which part.
Output axes: metres. Wheels, gears and motor shafts turn about y; everything else stands z up; aimed sensors look along +x."""
import sys, os, re, tempfile, trimesh, numpy as np
src = sys.argv[1]; out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'models', 'vex.glb')
Y = np.eye(3); Z = np.array([[1,0,0],[0,0,1],[0,-1,0.]]); X = np.array([[0,-1,0],[1,0,0],[0,0,1.]])   # which file axis becomes y
UP = np.array([[1,0,0],[0,0,-1],[0,1,0.]]); FRONT = np.array([[0,1,0],[-1,0,0],[0,0,1.]])
# Colours follow VEX's own product pictures; the CAD files of the current wheels carry none.
BLACK, GREY, TYRE, STEEL, ALU, RED, SCREEN = '#262626', '#6d7174', '#8b8d8e', '#a9adb0', '#d3d7da', '#c8102e', '#101619'
OMNI = [(r'-003', TYRE, 'rubber'), (r'3526-001', STEEL, 'metal'), (r'-001', BLACK, 'plastic')]
GEAR = [(r'7573-002', BLACK, 'plastic'), (r'.', None, 'plastic')]
PARTS = {
  'omni275': (Y, 'mid', [(r'3526-003', None, None)] + OMNI), 'omni325': (Y, 'mid', OMNI), 'omni4': (Y, 'mid', OMNI),
  'traction275': (Z, 'mid', [(r'-003', TYRE, 'rubber'), (r'-001', BLACK, 'plastic'), (r'-002', None, None)]),
  'traction325': (Z, 'mid', [(r'.', 'split', 0.0335)]),
  'traction4': (Z, 'mid', [(r'TIRE', TYRE, 'rubber'), (r'HUB', BLACK, 'plastic')]),
  'mecanum4': (Y, 'mid', [(r'-015', TYRE, 'rubber'), (r'-01[34]', STEEL, 'metal'), (r'-01[12]', GREY, 'plastic'), (r'.', GREY, 'plastic')]),
  'mecanum2': (Z, 'mid', [(r'7409|-104', TYRE, 'rubber'), (r'3370', STEEL, 'metal'), (r'-105', None, None), (r'-102', None, None), (r'.', BLACK, 'plastic')]),
  'motor': (Z, 'motor', [(r'-059', '#ffffff', 'cartridge'), (r'-018', GREY, 'plastic'), (r'-043', STEEL, 'metal'), (r'-062|-009', None, None), (r'-902', BLACK, 'plastic'), (r'-00[1345] ', BLACK, 'plastic'), (r'.', None, None)]),
  'brain': (UP, 'floor', [(r'WK43152', SCREEN, 'screen'), (r'-003', '#5f6467', 'plastic'), (r'-021.*Inner', RED, 'plastic'), (r'-021', BLACK, 'plastic'), (r'-902 Rev9$|-907', BLACK, 'plastic'), (r'-00[12] ', BLACK, 'plastic'), (r'.', None, None)]),
  'battery': (UP, 'floor', [(r'-00[12]|-011', BLACK, 'plastic'), (r'200241|PJ', GREY, 'plastic'), (r'.', None, None)]),
  'radio': (UP, 'floor', [(r'-10[34]', '#c9d2e6', 'plastic'), (r'-008|-105', STEEL, 'metal'), (r'.', BLACK, 'plastic')]),
  'imu': (UP, 'floor', [(r'.', BLACK, 'plastic')]), 'rotation': (Y, 'shaft', [(r'-019', STEEL, 'metal'), (r'-013', GREY, 'plastic'), (r'.', BLACK, 'plastic')]),
  'encoder': (Y, 'encoder', [(r'TOP|WHEEL', RED, 'plastic'), (r'SLEEVE', None, None), (r'.', BLACK, 'plastic')]),
  'bumper': (FRONT, 'face', [(r'^Top_1$|^Top$', None, 'plastic'), (r'.', None, 'plastic')]), 'line': (FRONT, 'face', [(r'Sleeve', None, None), (r'.', None, 'plastic')]), 'sonar': (FRONT, 'face', [(r'Sleeve', None, None), (r'.', None, 'plastic')]),
  'pot': (Z, 'mid', [(r'.', None, 'plastic')]), 'accel': (UP, 'floor', [(r'.', None, 'plastic')]),
  **{f'gear{n}': (Z, 'mid', GEAR) for n in (24, 36, 48, 60, 72, 84)}, 'pinion12': (Z, 'mid', [(r'.', STEEL, 'metal')]),
  'bearing': (X, 'mid', [(r'.', BLACK, 'plastic')]), 'collar': (Z, 'mid', [(r'.', STEEL, 'metal')]),
  'reservoir': (Z, 'mid', [(r'.', ALU, 'metal')]), 'cylinder': (Z, 'mid', [(r'.', ALU, 'metal')]), 'solenoid': (UP, 'floor', [(r'Valve|SYJ|SY1', '#d9dcdd', 'plastic'), (r'.', BLACK, 'plastic')]),
}
lin = lambda h: np.array([((c / 12.92) if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4) for c in (int(h[i:i+2], 16) / 255 for i in (1, 3, 5))])
def clean(m):
    m = trimesh.Trimesh(m.vertices, m.faces, process=True); m.merge_vertices(digits_vertex=6); m.update_faces(m.nondegenerate_faces()); m.remove_unreferenced_vertices(); return m
scene, report = trimesh.Scene(), []
for name, (turn, origin, rules) in PARTS.items():
    f = next((os.path.join(src, name + e) for e in ('.glb', '.step', '.STEP') if os.path.exists(os.path.join(src, name + e))), None)
    if not f: sys.exit(f'{name}: no such file in {src}')
    if not f.endswith('.glb'):
        import cascadio; g = os.path.join(tempfile.mkdtemp(), name + '.glb'); cascadio.step_to_glb(f, g, 0.12, 0.45); f = g
    s = trimesh.load(f); lo, hi = s.bounds @ turn.T; lo, hi = np.minimum(lo, hi), np.maximum(lo, hi); mid = (lo + hi) / 2
    # `floor`: centred, resting on z = 0. `face`: front at x = 0. `motor`: shaft on the y axis, output face at y = 0.
    o = {'mid': mid, 'floor': np.array([mid[0], mid[1], lo[2]]), 'face': np.array([hi[0], mid[1], mid[2]]), 'motor': np.array([0.0127, hi[1], 0]), 'shaft': np.array([-0.0222, hi[1], 0]), 'encoder': np.array([-0.0299, hi[1], 0])}[origin]
    bins, cache = {}, {}
    for n in s.graph.nodes_geometry:
        T, g = s.graph[n]; key = re.sub(r'_\d+$', '', g); rule = next((r for r in rules if re.search(r[0], g)), None)
        if not rule or not rule[2]: continue
        geo = s.geometry[g]; k = (key, len(geo.faces)); m = cache.setdefault(k, None)
        if m is None: m = cache[k] = clean(geo)
        m = m.copy(); m.apply_transform(T); m.vertices = m.vertices @ turn.T - o
        if rule[1] == 'split':
            c = np.hypot(m.triangles_center[:, 0], m.triangles_center[:, 2]) > rule[2]
            for sel, col, mat in ((c, TYRE, 'rubber'), (~c, BLACK, 'plastic')): p = m.copy(); p.update_faces(sel); p.remove_unreferenced_vertices(); bins.setdefault(mat, []).append((p, lin(col)))
            continue
        own = geo.visual.material.main_color[:3] / 255 if hasattr(geo.visual, 'material') else lin(BLACK)
        bins.setdefault(rule[2], []).append((m, lin(rule[1]) if rule[1] else own))
    total = 0
    for mat, l in bins.items():
        v = np.vstack([m.vertices for m, _ in l]); k = np.cumsum([0] + [len(m.vertices) for m, _ in l]); fa = np.vstack([m.faces + k[i] for i, (m, _) in enumerate(l)]); total += len(fa)
        col = np.vstack([np.tile(np.append(c, 1), (len(m.vertices), 1)) for m, c in l]); z = trimesh.Trimesh(v, fa, process=False, vertex_colors=np.round(col * 255).astype(np.uint8)); scene.add_geometry(z, geom_name=f'{name}.{mat}', node_name=f'{name}.{mat}')
    report.append(f'{name} {total}')
scene.export(out); print(', '.join(report)); print(round(os.path.getsize(out) / 1e6, 2), 'MB')
