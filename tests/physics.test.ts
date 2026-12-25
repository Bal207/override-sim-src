import { beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { Sim } from '../src/core/sim.ts';
import { DEFAULT_ROBOT, type RobotPlacement } from '../src/core/robot.ts';
import { GOALS, CUP_H, NEST } from '../src/core/field.ts';
let mj: MainModule; beforeAll(async () => { mj = await load(); });
const bot = (x = -0.9, y = -0.9, heading = 45): RobotPlacement => ({ config: DEFAULT_ROBOT, alliance: 'red', x, y, heading });
const run = (s: Sim, sec: number) => { for (let i = 0; i < sec * 100; i++) s.tick(); };

describe('field', () => {
  it('has the official object counts and the start layout stays put', () => {
    const s = new Sim(mj, { kind: 'h2h', robots: [] });
    expect([s.pins.length, s.cups.length]).toEqual([63, 56]);
    const p0 = s.pins.map(p => s.state(p).p), c0 = s.cups.map(c => s.state(c).p);
    const t = performance.now(); run(s, 3); console.log('ms/step', ((performance.now() - t) / 1500).toFixed(3), 'awake', s.data.ntree_awake);
    const mv = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const pm = s.pins.map((p, i) => mv(s.state(p).p, p0[i])), cm = s.cups.map((c, i) => mv(s.state(c).p, c0[i]));
    console.log('max pin move', Math.max(...pm).toFixed(4), pm.indexOf(Math.max(...pm)), 'max cup move', Math.max(...cm).toFixed(4)); const w = pm.indexOf(Math.max(...pm)); console.log('worst pin', p0[w], s.state(s.pins[w]));
    expect(Math.max(...cm)).toBeLessThan(0.004); expect(Math.max(...pm)).toBeLessThan(0.006);
  });
  it('a pin, cup, pin, cup, pin stack stands on a goal at the CAD heights', () => {
    const s = new Sim(mj, { kind: 'skills-driver', robots: [] }), g = GOALS[2]; let z = g.h + 0.004;
    const zs: number[] = [];
    for (let i = 0; i < 3; i++) { s.place(s.pins[i], [g.x, g.y, z]); zs.push(z); if (i < 2) { s.place(s.cups[i], [g.x, g.y, z + CUP_H / 2 + 0.004]); z += CUP_H + 0.008; } }
    run(s, 3);
    const top = s.state(s.pins[2]); console.log('top pin', top);
    expect(top.p[2]).toBeCloseTo(g.h - 0.00075 + NEST + 2 * (CUP_H + 2 * NEST), 2); expect(top.axis[2]).toBeGreaterThan(0.995);
  });
});
describe('robot', () => {
  const drive = (s: Sim, f: number, r: number, t: number) => { const R = s.robots[0], P = Object.fromEntries(R.cfg.drive.groups.map((g, i) => [["fl", "fr", "bl", "br"][i], [g.motors[0].port]])), v = (n: number) => n * 12000;
    R.command(P.fl[0], 'voltage', v(f + r + t)); R.command(P.fr[0], 'voltage', v(f - r - t)); R.command(P.bl[0], 'voltage', v(f - r + t)); R.command(P.br[0], 'voltage', v(f + r - t)); };
  it('sits on four wheels with the right weight', () => {
    const s = new Sim(mj, { kind: 'h2h', robots: [bot()] }); run(s, 1); const R = s.robots[0];
    const n = R.normal.reduce((a, b) => a + b, 0); console.log('normals', R.normal.map(x => x.toFixed(1)), 'z', R.pos[2].toFixed(4));
    expect(n).toBeGreaterThan(6.4 * 9.81); expect(n).toBeLessThan(7.2 * 9.81); expect(R.speed).toBeLessThan(0.002);
  });
  it('drives forward, strafes right and turns clockwise as commanded', () => {
    const go = (f: number, r: number, t: number, sec: number) => { const s = new Sim(mj, { kind: 'skills-driver', robots: [bot(-0.9, 0, 90)] }); run(s, 0.2); const p = s.robots[0].pos; drive(s, f, r, t); run(s, sec); const q = s.robots[0].pos; return { dx: q[0] - p[0], dy: q[1] - p[1], h: s.robots[0].heading, v: s.robots[0].speed, rot: s.robots[0].imu.rotation }; };
    const a = go(1, 0, 0, 0.25), b = go(0, 1, 0, 0.25), c = go(0, 0, 1, 0.4); console.log(a, b, c);
    expect(a.dx).toBeGreaterThan(0.05); expect(Math.abs(a.dy)).toBeLessThan(0.02);
    expect(b.dy).toBeLessThan(-0.05); expect(Math.abs(b.dx)).toBeLessThan(0.02);
    expect(c.rot).toBeGreaterThan(20); expect(Math.hypot(c.dx, c.dy)).toBeLessThan(0.03);
  });
  it('grips a pin and lifts it', () => {
    const s = new Sim(mj, { kind: 'skills-driver', robots: [bot(-0.9, 0, 0)] }), R = s.robots[0]; run(s, 0.1);
    s.place(s.pins[0], [-0.9, 0.235, 0.0825]); run(s, 0.3); R.adi.A = true; run(s, 0.4);
    for (const p of R.cfg.lift.motors.map(m => m.port)) R.command(p, 'position', 1500, 600);
    run(s, 1.5); const st = s.state(s.pins[0]); console.log('lift in', R.liftIn, 'pin', st, 'gap', R.clawGap);
    expect(R.liftIn).toBeGreaterThan(8); expect(st.p[2]).toBeGreaterThan(0.25); expect(st.axis[2]).toBeGreaterThan(0.95);
  });
  it('shows toggle colours in the order drawn on manual page 142', () => {
    const s = new Sim(mj, { kind: 'h2h', robots: [] }), at = (q: 'W' | 'S' | 'E' | 'N', d: number) => { s.data.qpos[s.toggles[q].q] = (d * Math.PI) / 180; return s.toggleColor(q); };
    for (const q of ['W', 'S'] as const) expect([0, 120, -120].map(d => at(q, d))).toEqual(['Y', 'R', 'B']);
    for (const q of ['E', 'N'] as const) expect([0, 120, -120].map(d => at(q, d))).toEqual(['Y', 'B', 'R']);
  });
  it('turns a toggle with the roller', () => {
    const s = new Sim(mj, { kind: 'skills-driver', robots: [bot(-1.55, 0, 90)] }), R = s.robots[0]; run(s, 0.1);
    drive(s, -0.25, 0, 0); run(s, 0.8); console.log('x', R.pos[0]);
    R.command(9, 'voltage', 8000); const seen = new Set<string>(); for (let i = 0; i < 150; i++) { s.tick(); seen.add(s.toggleColor('W')); } R.command(9, 'brake');
    drive(s, 0.3, 0, 0); run(s, 0.5); drive(s, 0, 0, 0); run(s, 1); console.log([...seen], s.toggleColor('W'), s.data.qpos[s.toggles.W.q]);
    expect(seen.size).toBe(3);
  });
});
