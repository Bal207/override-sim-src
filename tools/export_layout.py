"""Reads the exact starting pose of every pin and cup from the converted CAD (.glb) into src/core/layout.json."""
import sys, os, json, numpy as np, trimesh
s = trimesh.load(sys.argv[1]); Z = 0.2946
R = np.array([[1,0,0,0],[0,0,-1,0],[0,1,0,Z],[0,0,0,1.]])
halves, cups = [], []
for n in s.graph.nodes_geometry:
    T, g = s.graph[n]; M = R @ T
    if g.startswith('276-9250-001_'): halves.append((M, 'Y' if 'Yellow' in g else 'B' if '299c' in g else 'R'))
    if g.startswith('276-9250-002_PMS'):
        v = s.geometry[g].vertices @ M[:3,:3].T + M[:3,3]; c = (v.min(0)+v.max(0))/2
        cups.append({'p':[round(float(c[0]),4), round(float(c[1]),4), 0.0823], 'up':'gray' if c[2] > .08 else 'clear'})
pins, used = [], set()
for i, (M, c) in enumerate(halves):
    if i in used: continue
    j = next(j for j in range(len(halves)) if j != i and j not in used and np.linalg.norm(halves[j][0][:3,3]-M[:3,3]) < 1e-3)
    used |= {i, j}; r = np.column_stack([M[:3,0], -M[:3,2], M[:3,1]]) # part y is the pin axis; part +z is a flat of the flange
    q = trimesh.transformations.quaternion_from_matrix(np.block([[r, np.zeros((3,1))],[np.zeros((1,3)), 1]]))
    pins.append({'p':[round(float(v),4) for v in M[:3,3]], 'q':[round(float(v),5) for v in q], 'c':c+halves[j][1]})
json.dump({'pins':pins,'cups':cups}, open(os.path.join(os.path.dirname(__file__),'..','src','core','layout.json'),'w'))
print(len(pins), 'pins', len(cups), 'cups')
