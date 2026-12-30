// The physics against numbers that can be worked out for a real V5 robot: speeds from cartridge, gearing and wheel, free fall
// from gravity, tipping from the shape of a pin. docs/realism.md lists them with what is only an estimate.
import { afterEach, describe, expect, it } from 'vitest';
import load from '@mujoco/mujoco';
import { Sim } from '../src/core/sim.ts';
import type { RobotConfig } from '../src/core/robot.ts';
import { EARLIER } from './mech-robots.ts';
import { TEAM_BOTS } from '../src/core/teambots.ts';
import { IN } from '../src/core/field.ts';
const mj = await load(), sims: Sim[] = []; afterEach(() => { for (const s of sims.splice(0)) s.dispose(); });
const bot = (id: string) => [...TEAM_BOTS, ...EARLIER].find(b => b.id === id)!.make(), put = (c: RobotConfig, x: number, settle = 50) => { const s = new Sim(mj, { kind: 'h2h', bare: true, robots: [{ config: c, alliance: 'red', x, y: 0, heading: 90 }] }); sims.push(s); for (let i = 0; i < settle; i++) s.tick(); return s; };
/** Full voltage to both sides, forward and turning. */
const volt = (s: Sim, f: number, t: number) => { const r = s.robots[0]; for (const g of r.cfg.drive.groups) for (const m of g.motors) r.command(m.port, 'voltage', Math.max(-1, Math.min(1, f + (g.wheels[0].y < 0 ? -t : t))) * 12000); };
/** Rated speed of the wheels' edge, m/s. */ const rated = (c: RobotConfig) => { const g = c.drive.groups[0]; return ((g.motors[0].cartridge * g.ratio) / 60) * Math.PI * g.wheels[0].dia * IN; };
const say = (what: string, sim: number, real: string) => console.log(`realism | ${what} | ${sim.toFixed(2)} | ${real}`);

describe('driving', () => {
  it.each(['11101b', '471b', '2498b'])('%s reaches the speed its gearing gives, no more', id => {
    const c = bot(id), s = put(c, -1.45), r = s.robots[0], v = rated(c); let top = 0, t90 = 0; for (let i = 1; i < 300 && r.pos[0] < 1.2; i++) { volt(s, 1, 0); s.tick(); top = Math.max(top, r.speed); if (!t90 && r.speed > 0.9 * v) t90 = i / 100; }
    say(`${id}, top speed in m/s`, top, `${v.toFixed(2)} at rated speed, up to 12 % more unloaded at 12 V`); say(`${id}, s to 90 %`, t90, '0.2 to 0.6'); expect(top / v).toBeGreaterThan(0.95); expect(top / v).toBeLessThan(1.12); expect(t90).toBeGreaterThan(0.2); expect(t90).toBeLessThan(0.6);
  });
  it('turns at most as fast as the wheels allow, and loses a little to sliding wheels', () => {
    const c = bot('11101b'), s = put(c, 0), r = s.robots[0]; for (let i = 0; i < 150; i++) { volt(s, 0, 1); s.tick(); } let sum = 0, last = r.heading; for (let i = 0; i < 50; i++) { volt(s, 0, 1); s.tick(); sum += Math.abs(((r.heading - last + 540) % 360) - 180); last = r.heading; }
    const w = c.drive.groups[0].wheels, most = (rated(c) / (Math.abs(w[0].y) * IN)) * (180 / Math.PI); say('turning in degrees/s', sum * 2, `${most.toFixed(0)} without sliding`); expect(sum * 2).toBeLessThan(most * 1.12); expect(sum * 2).toBeGreaterThan(most * 0.6);
  });
  it('stops shortest on hold, then brake, and rolls out on coast', () => {
    const stop = (mode: 'coast' | 'brake' | 'hold') => { const c = bot('11101b'), s = put(c, -1.45), r = s.robots[0]; for (let i = 0; i < 100 && r.speed < 1; i++) { volt(s, 1, 0); s.tick(); } const x = r.pos[0]; let far = 0; for (let i = 0; i < 300; i++) { for (const g of c.drive.groups) for (const m of g.motors) r.command(m.port, mode, 0); s.tick(); far = Math.max(far, r.pos[0] - x); } return far; };
    const [coast, brake, hold] = (['coast', 'brake', 'hold'] as const).map(stop), grip = 1 / (2 * 0.9 * 9.81); say('m to stop from 1 m/s, coast', coast, 'estimate'); say('brake', brake, `more than ${grip.toFixed(2)}, the limit of the tyres`); say('hold', hold, `more than ${grip.toFixed(2)}`); expect(hold).toBeLessThanOrEqual(brake + 0.01); expect(brake).toBeLessThan(coast / 3); expect(hold).toBeGreaterThan(grip * 0.8);
  });
  it('pushes a wall with no more than the tyres hold, at the current limit', () => {
    const c = bot('11101b'), s = put(c, 1.45), r = s.robots[0]; for (let i = 0; i < 200; i++) { volt(s, 1, 0); s.tick(); } const kg = r.normal.reduce((a, b) => a + b, 0) / 9.81, amps = Math.abs(r.motors.get(Math.abs(c.drive.groups[0].motors[0].port))!.current); say('A in each stalled motor', amps, '2.5, the limit of a V5 motor'); expect(kg).toBeCloseTo(c.massKg, 0); expect(amps).toBeLessThan(2.55); expect(r.battery.volts).toBeLessThan(12.8);
  });
});
describe('lifts', () => {
  it.each(TEAM_BOTS.map(b => b.id))('%s: not faster than its motors, holds when told to, falls on coast', id => {
    const c = bot(id), s = put(c, 0, 80), r = s.robots[0], top = r.kin.topIn, L = c.lift.motors, run = (mode: 'voltage' | 'hold' | 'coast', n: number, till = Infinity) => { let i = 0; for (; i < n && r.liftIn < till; i++) { for (const m of L) r.command(m.port, mode, 12000); s.tick(); } return i / 100; };
    const t = run('voltage', 500, top * 0.9); say(`${id}, s to 90 % of its lift`, t, 'estimate'); expect(t).toBeGreaterThan(0.3); expect(t).toBeLessThan(3); expect(r.mat[8]).toBeGreaterThan(0.995); run('hold', 50); const at = r.liftIn; run('hold', 300); expect(Math.abs(r.liftIn - at)).toBeLessThan(0.5); run('coast', 300); expect(r.liftIn).toBeLessThan(at / 2);
  });
});
describe('pieces', () => {
  it.each(['pin', 'cup'] as const)('a %s falls as fast as gravity takes it, and hardly bounces', w => {
    const s = new Sim(mj, { kind: 'h2h', robots: [], bare: true }); sims.push(s); const p = (w === 'pin' ? s.pins : s.cups)[0]; s.place(p, [0, 0, 0.0825], [0, 0, 1]); for (let i = 0; i < 100; i++) s.tick(); const rest = s.state(p).p[2]; s.place(p, [0, 0, rest + 0.5], [0, 0, 1]); let t = 0; do { s.tick(); t++; } while (s.state(p).p[2] > rest + 0.004 && t < 200); let up = 0; for (let i = 0; i < 150; i++) { s.tick(); if (i > 3) up = Math.max(up, s.state(p).p[2] - rest); }
    const real = Math.sqrt(1 / 9.81); say(`${w}, s to fall 0.5 m`, t / 100, real.toFixed(2)); say(`${w}, bounce in m`, up, 'estimate, below 0.08'); expect(Math.abs(t / 100 - real)).toBeLessThan(0.025); expect(up).toBeLessThan(0.1);
  });
});
