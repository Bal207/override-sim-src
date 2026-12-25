import { beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { Session, idlePad, type Entry } from '../src/core/session.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { V5Motor } from '../src/core/motor.ts';
import { IN } from '../src/core/field.ts';
let mj: MainModule; beforeAll(async () => { mj = await load(); });
const me = (x = -60, y = -20, heading = 90): Entry => ({ config: DEFAULT_ROBOT, alliance: 'red', x: x * IN, y: y * IN, heading, driver: 'human' });
describe('motor', () => {
  it('matches the published 11 W curve: 2.1 N·m at stall and a free speed just above rated', () => {
    const m = new V5Motor({ cartridge: 100 }); m.command('voltage', 12000); for (let i = 0; i < 20; i++) m.control(); m.vel = 0; let t = 0; for (let i = 0; i < 50; i++) t = m.drive(12.8, 0.002);
    expect(t).toBeGreaterThan(1.9); expect(t).toBeLessThan(2.3); expect(Math.abs(m.current)).toBeLessThanOrEqual(2.55);
    m.vel = (100 * 1.35 * Math.PI) / 30; for (let i = 0; i < 50; i++) t = m.drive(12.8, 0.002); expect(t).toBeLessThanOrEqual(0.02);
  });
});
describe('things that go wrong in a real match', () => {
  const lost = (kind: 'h2h' | 'skills-driver') => { const s = new Session(mj, { kind, entries: [me()] }); s.match.start(); if (kind === 'h2h') { while (s.match.phase === 'auton') s.tick(); s.match.resume(); }
    const on = s.sim.pins.findIndex(p => Math.abs(s.sim.state(p).p[0]) < 1.5); s.sim.place(s.sim.pins[on], [2.1, 0.8, 0.2]); for (let i = 0; i < 400; i++) s.tick(); const p = s.sim.state(s.sim.pins[on]).p; s.dispose(); return Math.abs(p[0]) < 1.79; };
  it('returns an object that leaves the field in a match', () => expect(lost('h2h')).toBe(true));
  it('leaves it out in Skills', () => expect(lost('skills-driver')).toBe(false));
  it('stays stable with a robot on its back at full throttle', () => {
    const s = new Session(mj, { kind: 'practice', entries: [me(-30, 0)] }), r = s.sim.robots[0], q = s.sim.data.qpos; q[r.q + 2] = 0.5; q[r.q + 3] = 0; q[r.q + 4] = 1; q[r.q + 5] = 0; q[r.q + 6] = 0;
    s.match.start(); s.pads[0] = { axes: [0, 127, 127, 0], buttons: 0 }; for (let i = 0; i < 500; i++) s.tick(); expect(r.tipped).toBe(true); expect(r.pos.every(v => Number.isFinite(v) && Math.abs(v) < 2)).toBe(true); expect(r.speed).toBeLessThan(0.3); s.dispose();
  });
  it('stops when the sticks go idle, as when a gamepad is unplugged', () => {
    const s = new Session(mj, { kind: 'practice', entries: [me()] }), r = s.sim.robots[0]; s.match.start(); s.pads[0] = { axes: [0, 127, 0, 0], buttons: 0 }; let top = 0; for (let i = 0; i < 60; i++) { s.tick(); top = Math.max(top, r.speed); }
    s.pads[0] = idlePad(); for (let i = 0; i < 100; i++) s.tick(); expect(top).toBeGreaterThan(0.5); expect(r.speed).toBeLessThan(0.05); s.dispose();
  });
  it('repeats a recorded drive exactly', () => {
    const go = (replay?: number[][]) => { const s = new Session(mj, { kind: 'practice', entries: [{ ...me(), replay }], seed: 4 }); s.match.start(); for (let i = 0; i < 300; i++) { if (!replay) s.pads[0] = { axes: [i < 90 ? 60 : -40, i < 150 ? 110 : -90, i > 100 ? 45 : 0, 0], buttons: 0 }; s.tick(); } const o = { p: s.sim.robots[0].pos, rec: s.recording }; s.dispose(); return o; };
    const a = go(), b = go(a.rec); expect(Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1])).toBeLessThan(1e-6);
  });
});
