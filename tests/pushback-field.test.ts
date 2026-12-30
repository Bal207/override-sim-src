// The Push Back field against the official field CAD and Appendix A of the manual: sizes, and what blocks do in it.
import { readFileSync } from 'node:fs';
import load from '@mujoco/mujoco';
import { beforeAll, describe, expect, it } from 'vitest';
import { Session } from '../src/core/session.ts';
import { BLOCK, BLOCK_POINTS, GOALS, LOADERS, TUBE, layout } from '../src/games/pushback/facts.ts';
import type { PushMatch } from '../src/games/pushback/match.ts';
import { barrier, loaderHulls, plastic, slabs } from '../src/games/pushback/shape.ts';

let mj: Awaited<ReturnType<typeof load>>; beforeAll(async () => { mj = await load(); });
const span = (l: number[][], k: number) => [Math.min(...l.map(p => p[k])), Math.max(...l.map(p => p[k]))], mm = (v: number) => v * 1000;
describe('sizes', () => {
  it('blocks are 82 mm across and 97.6 mm from corner to corner, A-15', () => { for (const k of [0, 1, 2]) expect(mm(span(BLOCK_POINTS, k)[1] * 2)).toBeCloseTo(82, 3); expect(mm(2 * Math.max(...BLOCK_POINTS.map(p => Math.hypot(...p))))).toBeCloseTo(97.63, 1); });
  it('goals are as high and as wide as in A-16 and A-18', () => {
    for (const [id, low, top, wide, long] of [[0, 321.79, 456.93, 140.53, 1239.27], [2, 203.38, 318.54, 140.53, 573.99], [3, 12.7, 113.3, 105.41, 573.99]]) { const l = plastic(GOALS[id]).flat(), z = span(l, 2), y = span(l, 1), u = span(l, 0);
      expect(Math.abs(mm(z[0]) - low)).toBeLessThan(1); expect(Math.abs(mm(z[1]) - top)).toBeLessThan(2.5); expect(Math.abs(mm(y[1] - y[0]) - wide)).toBeLessThan(1.5); expect(mm(u[1] - u[0])).toBeCloseTo(long, 1); }
  });
  it('the scoring looks at the surfaces the blocks lie on', () => { for (const g of GOALS) for (const s of slabs(g)) for (const [y, z] of [s.a, s.b]) expect(Math.min(...plastic(g).flat().map(p => Math.hypot(p[1] - y, p[2] - g.mid - z)))).toBeLessThan(0.05); });
  it('loaders and barriers are as big as in A-19 and A-20', () => { expect(span(loaderHulls().flat(), 2)).toEqual([0, TUBE.tall]); for (const red of [true, false]) { const l = barrier(red).flat(); expect(mm(span(l, 2)[1])).toBeCloseTo(25.4, 3); expect(mm(span(l, 1)[1] - span(l, 1)[0])).toBeCloseTo(479.35, 2); expect(mm(span(l, 0)[1] - span(l, 0)[0])).toBeCloseTo(428.18, 2); } });
  it('the drawn field has every part the page looks for', () => { const b = readFileSync(new URL('../public/models/pushback.glb', import.meta.url)), j = JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12))), n = j.nodes.map((q: { name: string }) => q.name) as string[]; expect(b.length).toBeLessThan(4e6); for (const w of [/^longGoal[01]\.clear$/, /^upperGoal\.clear$/, /^lowerGoal\.clear$/, /^loader[0-3]\.clear$/, /^park\./, /^block\.block$/]) expect(n.some(k => w.test(k))).toBe(true); });
});
describe('blocks', () => {
  it('start clear of the barriers, slide through every goal, and come down through the loaders', () => {
    const s = new Session(mj, { game: 'pushback', kind: 'h2h', jitter: 0, skipAuton: true, entries: [] as never }), m = s.match as unknown as PushMatch, sim = m.sim, w = m.w, d = sim.data; const step = (n: number, f?: () => void) => { for (let i = 0; i < n; i++) { f?.(); sim.step(); } };
    try {
      const own = layout('h2h'), was = w.pieces.map(b => w.pos(b)); step(500); w.pieces.forEach((b, i) => { if (!own[i].role) { const p = w.pos(b); expect(Math.hypot(p[0] - was[i][0], p[1] - was[i][1])).toBeLessThan(0.002); } });
      const L = w.pieces.slice(0, 15), away = () => L.forEach((b, i) => w.put(b, [-1 + 0.15 * i, 3, 0.05]));
      for (const g of GOALS) { const n = g.long ? 15 : 7, c = Math.cos(g.a), q = Math.sin(g.a), on = (b: (typeof L)[number]) => (w.pos(b)[0] - g.x) * c + (w.pos(b)[1] - g.y) * q, last = L[n - 1], end = g.half - 0.05; away();
        for (let i = 0; i < n; i++) w.put(L[i], [g.x + c * (end - i * 0.0835), g.y + q * (end - i * 0.0835), g.z + 0.001], g.a); sim.refresh(); step(300); expect(Math.abs(w.pos(L[3])[2] - g.z)).toBeLessThan(0.0015);
        let t = 0; for (; t < 4000 && on(last) < end; t++) { const F = Math.hypot(d.qvel[last.v], d.qvel[last.v + 1]) > 0.8 ? 0 : 4; d.xfrc_applied[last.body * 6] = F * c; d.xfrc_applied[last.body * 6 + 1] = F * q; sim.step(); } d.xfrc_applied.fill(0); expect(on(last), g.name).toBeGreaterThanOrEqual(end); }
      for (const l of LOADERS) { away(); const b = L[0]; for (const o of w.pieces) if (Math.hypot(w.pos(o)[0] - l.x, w.pos(o)[1] - l.y) < 0.06) w.put(o, [2.6, l.y * 2 + 0.1 * o.i, 0.05]); w.put(b, [l.x + 0.008, l.y - 0.008, 0.6], 0.7); d.qvel[b.v + 3] = 4; sim.refresh(); step(1200); expect(w.pos(b)[2]).toBeLessThan(BLOCK / 2 + 0.01); }
    } finally { s.dispose(); }
  });
});
