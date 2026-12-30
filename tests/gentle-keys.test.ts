// The Easy way of driving, from the keys through the page's own input code into the real physics.
import load from '@mujoco/mujoco';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { IN } from '../src/core/field.ts';
import { DEFAULT_ROBOT, DRIFT_ROBOT, holonomic, type RobotConfig } from '../src/core/robot.ts';
import { Session } from '../src/core/session.ts';
import { defaultControls, readControls } from '../src/ui/controls.ts';

const on: Record<string, ((e: unknown) => void)[]> = {}; let input: typeof import('../src/ui/input.ts');
const key = (code: string, down: boolean) => on[down ? 'keydown' : 'keyup'].forEach(f => f({ code, preventDefault() {}, metaKey: false, ctrlKey: false })), wrap = (d: number) => ((d + 540) % 360) - 180, mj = await load();
beforeAll(async () => { const listen = (t: string, f: (e: unknown) => void) => (on[t] ??= []).push(f); vi.stubGlobal('addEventListener', listen); vi.stubGlobal('document', { addEventListener: listen, activeElement: null, body: {} }); vi.stubGlobal('navigator', { getGamepads: () => [] }); input = await import('../src/ui/input.ts'); });
afterAll(() => vi.unstubAllGlobals()); beforeEach(() => { const c = defaultControls(); input.useControls(() => c); on.blur.forEach(f => f({})); for (let i = 0; i < 20; i++) input.readPad(0.1); });
/** Drives on an empty floor. `keys`: which are down, from and until when, in s. `push`: turns the robot a little on the way, degrees a second. */
function drive(config: RobotConfig, easy: boolean, sec: number, keys: [string, number, number][], push = 0) {
  const s = new Session(mj, { kind: 'practice', bare: true, seed: 1, fieldCentric: true, entries: [{ config, alliance: 'red', x: -55 * IN, y: 0, heading: 90, driver: 'human' }] }), r = s.sim.robots[0]; s.match.start(); for (let k = 0; k < 30; k++) s.tick(); const from = [...r.pos], h = r.heading; let top = 0, worst = 0;
  for (let k = 0; k < sec * 100; k++) { const t = k / 100; if (k % 2 === 0) { for (const [c, a, b] of keys) { if (Math.abs(t - a) < 0.005) key(c, true); if (Math.abs(t - b) < 0.005) key(c, false); } s.pads[0] = input.readPad(0.02, { heading: r.heading, tank: !holonomic(config), face: holonomic(config) ? 90 : undefined, easy, hold: easy }).pad; } if (push && t > 0.3 && t < 0.5) { const dof = s.sim.data.qvel as Float64Array; dof[5] += (push * Math.PI) / 180 / 20; } s.tick(); top = Math.max(top, r.speed); worst = Math.max(worst, Math.abs(wrap(r.heading - h))); }
  const out = { far: Math.hypot(r.pos[0] - from[0], r.pos[1] - from[1]) / IN, turned: wrap(r.heading - h), top, worst }; s.dispose(); return out;
}
describe.each([['tank', DRIFT_ROBOT], ['X-drive', DEFAULT_ROBOT]] as const)('%s', (_n, c) => {
  it('moves a little on a tap, and reaches full speed when the key is held', () => { expect(drive(c, true, 1, [['KeyW', 0, 0.06]]).far).toBeLessThan(2); const e = drive(c, true, 1.3, [['KeyW', 0, 9]]), d = drive(c, false, 1.3, [['KeyW', 0, 9]]); expect(e.top).toBeGreaterThan(d.top * 0.95); });
  it('keeps its heading when something turns it a little', () => { const e = drive(c, true, 1.6, [['KeyW', 0, 9]], 60), d = drive(c, false, 1.6, [['KeyW', 0, 9]], 60); console.log(_n, 'easy', e.turned.toFixed(2), 'direct', d.turned.toFixed(2)); expect(Math.abs(e.turned)).toBeLessThan(2); expect(Math.abs(e.turned)).toBeLessThan(Math.max(0.5, Math.abs(d.turned))); });
  it('does not swing back after a turn', () => { const keys: [string, number, number][] = [['KeyW', 0, 9], ['KeyE', 0.3, 0.7]], e = drive(c, true, 1.5, keys); expect(e.worst - Math.abs(e.turned)).toBeLessThan(3); expect(Math.abs(e.turned)).toBeGreaterThan(20); });
});
it('is on for everybody who has not chosen otherwise, and Direct stays direct', () => { expect(defaultControls().driving).toBe('easy'); expect(readControls({ profiles: [] }).driving).toBe('easy'); expect(readControls({ driving: 'direct' }).driving).toBe('direct'); expect(readControls({ driving: 7 }).driving).toBe('easy'); });
