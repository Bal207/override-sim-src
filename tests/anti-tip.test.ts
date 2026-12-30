// Anti-tip during driver control: with the setting on (the default) the drive is eased at any lift height so the robot does not tip over,
// and the easing stays out of the way for a robot that cannot tip itself over. With it off, only the raised-lift easing as before.
import { beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { Session, type SessionOptions } from '../src/core/session.ts';
import { DEFAULT_ROBOT, driveGroups, type RobotConfig } from '../src/core/robot.ts';
import { IN } from '../src/core/field.ts';
import { defaults, makeSetup, revive } from '../src/ui/store.ts';
let mj: MainModule; beforeAll(async () => { mj = await load(); });
/** A drive with `antiTip` left out, on or off, of one human-driven robot on an empty floor, starting `at` inches from the middle. */
const session = (config: RobotConfig, antiTip?: boolean, at = 0) => new Session(mj, { kind: 'practice', bare: true, seed: 1, ...(antiTip === undefined ? {} : { antiTip }), entries: [{ config, alliance: 'red', x: at * IN, y: 0, heading: 90, driver: 'human' }] } satisfies SessionOptions);
describe('anti-tip', () => {
  it('drives the same with it on, off and left out when the robot cannot tip itself over', () => {
    const straight = (antiTip?: boolean) => { const s = session(DEFAULT_ROBOT, antiTip, -60); s.match.start(); const r = s.sim.robots[0], v: number[] = []; for (let i = 0; i < 120; i++) { s.pads[0] = { axes: [0, 127, 0, 0], buttons: 0, face: 90 }; s.tick(); v.push(r.speed); } const out = { v, x: r.pos[0] }; s.dispose(); return out; };
    // X-drive at full throttle: steady() is 1 the whole way, so the eased drive is exactly the plain one.
    const on = straight(true), off = straight(false), left = straight(undefined);
    expect(left.v).toEqual(on.v); expect(off.v).toEqual(on.v);
    expect(on.v.at(-1)!).toBeGreaterThan(1); expect(on.x + 60 * IN).toBeGreaterThan(1.5); // it was really driving, and the easing never held it back
  });
  it('keeps a tall robot on its wheels in a hard turn with it on, and lets it tip with it off', () => {
    const tall = (): RobotConfig => { const c = structuredClone(DEFAULT_ROBOT); c.comHeightIn = 13; c.drive = { ...c.drive, preset: 'tank6', groups: driveGroups('tank6') }; return c; };
    /** Floors it from near the west wall, then slings it into a hard turn while still driving. */
    const hardTurn = (antiTip?: boolean) => {
      const s = session(tall(), antiTip, -50); s.match.start(); for (let i = 0; i < 20; i++) s.tick(); const r = s.sim.robots[0];
      let tipped = false, turned = 0, up = 1, top = 0, prev = r.heading;
      for (let i = 0; i < 400; i++) { s.pads[0] = { axes: [0, 127, i >= 120 ? 127 : 0, 0], buttons: 0 }; s.tick(); tipped ||= r.tipped; turned += Math.abs(((r.heading - prev + 540) % 360) - 180); prev = r.heading; up = Math.min(up, r.mat[8]); top = Math.max(top, r.speed); }
      const out = { tipped, turned: (turned * 180) / Math.PI, up, top: top / IN }; s.dispose(); return out;
    };
    const off = hardTurn(false), on = hardTurn(true), left = hardTurn(undefined);
    expect(off.tipped).toBe(true); // nothing holds it back at a lift height this low: it goes over in the turn
    expect(on.tipped).toBe(false); expect(on.up).toBeGreaterThan(0.95); expect(left.tipped).toBe(false);
    expect(on.top).toBeGreaterThan(50); expect(on.turned).toBeGreaterThan(60); // with it on it still reaches speed and still turns, it just stays down
  });
  it('is on by default, off stays off through saving, and reaches the match', () => {
    expect(defaults().antiTip).toBe(true);
    const off = { ...defaults(), antiTip: false };
    expect(revive(JSON.parse(JSON.stringify(off))).antiTip).toBe(false); // what saveStore writes, loadStore reads back
    const old = JSON.parse(JSON.stringify(defaults())); delete (old as { antiTip?: boolean }).antiTip; // saved before the setting existed
    expect(revive(old).antiTip).toBe(true);
    expect(makeSetup(off, null).antiTip).toBe(false); expect(makeSetup(defaults(), null).antiTip).toBe(true);
  });
});
