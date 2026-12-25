import { expect, test } from 'vitest';
import load from '@mujoco/mujoco';
import { BTN, Session } from '../src/core/session.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { IN, LOADERS } from '../src/core/field.ts';
const mj = await load();
/** A driver on the red side with nothing in its open claw. */
function start(x: number, y: number, heading: number, alliance: 'red' | 'blue' = 'red') {
  const s = new Session(mj, { kind: 'h2h', seed: 1, skipAuton: true, entries: [{ config: structuredClone(DEFAULT_ROBOT), alliance, x, y, heading, driver: 'human' }] }); s.match.start();
  const pre = s.board.held(s.sim.robots[0]).pin; if (pre !== null) s.sim.place(s.sim.pins[pre], [0, 0, 3]); run(s, 20, 0, i => (i === 2 ? BTN.L1 : 0)); return s;
}
const run = (s: Session, n: number, speed: number | (() => number), buttons: (i: number) => number = () => 0) => { for (let i = 0; i < n; i++) { s.pads[0] = { axes: [0, typeof speed === 'number' ? speed : speed(), 0, 0], buttons: buttons(i) }; s.tick(); } };
test('the claw closes by itself on a pin or a cup that is a little off to the side, and leaves a released one alone', () => {
  const x = -51 * IN, y = 4 * IN;
  for (const off of [-1.2, 0, 1.2]) {
    const s = start(x + off * IN, y - 17 * IN, 0), r = s.sim.robots[0], u = s.board.read().units.find(q => q.cup !== null && q.loader === null)!, pin = s.sim.pins[u.pin], cup = s.sim.cups[u.cup!], p = s.sim.state(pin), c = s.sim.state(cup);
    s.sim.place(pin, [x, y, p.p[2]], p.axis); s.sim.place(cup, [x, y, c.p[2]], c.axis); run(s, 20, 0); expect(r.clawClosed).toBe(false);
    run(s, 170, () => (r.clawClosed ? 0 : 45)); run(s, 40, 0, () => BTN.R1); expect(s.board.held(r)).toEqual({ pin: u.pin, cup: u.cup });
    run(s, 40, 0, () => BTN.R2); run(s, 80, 0, i => (i === 10 ? BTN.L1 : 0)); expect(r.clawClosed).toBe(false); s.dispose();
  }
});
test('a loader opens for its own robots only, and closes behind them', () => {
  const i = LOADERS.findIndex(l => l.alliance === 'red'), l = LOADERS[i], height = (s: Session) => s.sim.data.qpos[s.sim.sleeves[i].q];
  const s = start(l.x + 36 * IN, l.y, 270), r = s.sim.robots[0]; s.match.load(i, 'both', 'any', false, false); run(s, 100, 0); expect(height(s)).toBeLessThan(0.02);
  run(s, 250, () => (r.clawClosed ? 0 : 50)); expect(height(s)).toBeGreaterThan(0.15); expect(s.board.held(r).cup).not.toBeNull(); run(s, 120, -60); run(s, 100, 0); expect(height(s)).toBeLessThan(0.02); expect(s.board.held(r).cup).not.toBeNull(); s.dispose();
  const b = start(l.x + 28 * IN, l.y, 270, 'blue'); run(b, 60, 30); expect(b.sim.sleeveUp[i]).toBe(false); b.dispose();
});
