// System identification: a known rigid-body model is measured through its own simulator tests,
// then identified again from another robot's starting numbers.
import { describe, expect, it } from 'vitest';
import load from '@mujoco/mujoco';
import { identify, observe, tipAngleOf, type Measurements } from '../src/core/identify.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';

const mj = await load(), LB = 0.45359237;

describe('system identification', () => {
  it('fits weight, balance, grip, rolling drag and drive efficiency from measurements', () => {
    const target = structuredClone(DEFAULT_ROBOT);
    target.massKg = 7.3; target.comHeightIn = 5;
    target.drive.mu = 0.7; target.drive.tractionMu = 1.2; target.drive.rollingResistance = 0.06; target.drive.efficiency = 0.72;
    const m: Measurements = {
      ...observe(mj, target, { topSpeed: true, sprint: true, coast: true, spin: true, coastSpeedFps: 3 }),
      weightLb: target.massKg / LB, tipAngleDeg: tipAngleOf(target),
      slideRollerDeg: (Math.atan(target.drive.mu) * 180) / Math.PI, slideTractionDeg: (Math.atan(target.drive.tractionMu) * 180) / Math.PI,
    };
    const got = identify(mj, structuredClone(DEFAULT_ROBOT), m);
    expect(got.config.massKg).toBeCloseTo(7.3, 3);
    expect(got.config.comHeightIn).toBeCloseTo(5, 2);
    expect(got.config.drive.mu).toBeCloseTo(0.7, 2);
    expect(got.config.drive.tractionMu).toBeCloseTo(1.2, 2);
    expect(got.config.drive.rollingResistance).toBeGreaterThan(0.045);
    expect(got.config.drive.rollingResistance).toBeLessThan(0.075);
    expect(got.config.drive.efficiency).toBeGreaterThan(0.66);
    expect(got.config.drive.efficiency).toBeLessThan(0.78);
    const row = (label: string) => got.rows.find(r => r.label === label)!;
    expect(row('Top speed').simulated).toBeCloseTo(m.topSpeedFps!, 1);
    expect(row('6 ft sprint').simulated).toBeCloseTo(m.sprintTimeS!, 2);
    expect(row('Coast distance').simulated).toBeCloseTo(m.coastDistanceFt!, 1);
    expect(row('Spin speed').simulated).toBeCloseTo(m.spinDps!, -1);
    expect(got.notes).toEqual([]);
  }, 60_000);

  it('leaves the robot alone when no measurements are given', () => {
    const start = structuredClone(DEFAULT_ROBOT), got = identify(mj, start, {});
    expect(got.config).toEqual(start);
    expect(got.rows).toEqual([]);
    expect(got.notes.length).toBeGreaterThan(0);
  });
});
