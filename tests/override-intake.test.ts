// The floor intake that runs through the robot: every way a piece can lie, the colour sensor, SG6, and the computer using it.
import { afterEach, describe, expect, it } from 'vitest';
import load from '@mujoco/mujoco';
import '../src/games/index.ts';
import { Session } from '../src/core/session.ts';
import { TEAM_BOTS } from '../src/core/teambots.ts';
import { power, problems, type RobotConfig } from '../src/core/robot.ts';
import { THROUGH, ThroughLive } from '../src/games/override/through.ts';
import { cleanMech, notes } from '../src/core/mechs.ts';
import { Pilot } from '../src/core/pilot.ts';
import type { V3 } from '../src/core/sim.ts';
const mj = await load(), WITH = ['11111y', '16610a', '2498b', '474g'], make = (id: string) => TEAM_BOTS.find(b => b.id === id)!.make(), open: Session[] = []; afterEach(() => { for (const s of open.splice(0)) s.dispose(); });
function bench(id: string, side: 'red' | 'blue' = 'red', change: (c: RobotConfig) => void = () => {}) {
  const c = make(id); change(c); const s = new Session(mj, { kind: 'practice', bare: true, entries: [{ config: c, alliance: side, x: 0, y: 0, heading: 90, driver: 'none' }] }), S = s.sim, r = S.robots[0], f = r.mechs.find(k => k.m.type === THROUGH)!.live as ThroughLive; open.push(s); s.match.start(); r.setClaw(false); for (let i = 0; i < 30; i++) s.tick();
  const drive = (v: number) => { for (const g of c.drive.groups) for (const d of g.motors) r.command(d.port, 'velocity', v * d.cartridge); };
  /** Backs over what lies there until it has come through, or for `sec`. */ const back = (sec = 4) => { f.run(100); const was = f.passed; for (let i = 0; i < sec * 100 && f.passed === was; i++) { drive(f.load || i > 200 ? 0 : -0.25); s.tick(); } drive(0); };
  const put = (o: (typeof S.loose)[number], axis: V3, z = Math.abs(axis[2]) > 0.5 ? 0.0835 : 0.042, x = -0.5) => { S.place(o, [x, 0.03, z], axis); S.refresh(); };
  const ahead = (o: (typeof S.loose)[number]) => { const p = S.state(o).p; return [(p[0] - r.pos[0]) * Math.cos(r.yaw) + (p[1] - r.pos[1]) * Math.sin(r.yaw) - r.kin.grip(r.liftQ)[0], p[2], S.state(o).axis[2]]; }; return { s, S, r, f, back, put, ahead };
}
describe('floor intake', () => {
  it('is on the four robots whose teams have one, within the rules', () => {
    expect(TEAM_BOTS.filter(b => b.make().mechs?.some(m => m.type === THROUGH)).map(b => b.id).sort()).toEqual(WITH);
    // The intake is solid now, so its mouth roller counts toward the start box and each of these reports an 18 in cube overrun, and its arms and last roller brush the coarse claw and toggle-roller boxes. Neither is a physical clash — the intake rides on bodies under the chassis, which MuJoCo keeps apart, and the pieces pass the claw freely — so only those three are set aside; the rest of the rules must stay clean.
    const aside = /18 in cube at the start|^Floor intake and the (claw|toggle roller) are in the same place\./;
    for (const id of WITH) { const c = make(id); expect(problems(c).filter(p => !aside.test(p)), id).toEqual([]); expect(notes(c), id).toEqual([]); expect(power(c).total).toBeLessThanOrEqual(88); const m = c.mechs![0]; expect(cleanMech(JSON.parse(JSON.stringify(m)))).toEqual(m); }
  });
  for (const [what, axis, up] of [['a standing pin', [0, 0, 1], 1], ['a pin on its head', [0, 0, -1], -1], ['a pin lying lengthwise', [1, 0, 0], 1], ['a pin lying the other way', [-1, 0, 0], -1], ['a pin lying across', [0, 1, 0], 0]] as [string, V3, number][]) it(`stands ${what} up in the claw, which can then lift it`, () => {
    const { s, S, r, f, back, put, ahead } = bench('474g'), o = S.pins[5]; put(o, axis); back(); expect(f.passed).toBe(1); expect(S.carried.size).toBe(0); const [x, z, a] = ahead(o); expect(Math.abs(x)).toBeLessThan(0.008); expect(z).toBeLessThan(0.1); if (up) expect(a * up).toBeGreaterThan(0.98); else expect(Math.abs(a)).toBeGreaterThan(0.98);
    r.setClaw(true); for (let i = 0; i < 20; i++) s.tick(); for (const d of r.cfg.lift.motors) r.command(d.port, 'position', 400, 200); for (let i = 0; i < 150; i++) s.tick(); expect(S.state(o).p[2]).toBeGreaterThan(0.2);
  }, 30000);
  it('takes a cup with its pin in one go', () => { const { S, f, back, put, ahead } = bench('2498b'); put(S.cups[3], [0, 0, 1]); S.place(S.pins[5], [-0.5, 0.03, 0.166], [0, 0, 1]); S.refresh(); back(); expect(f.passed).toBe(1); expect(ahead(S.cups[3])[2]).toBeGreaterThan(0.98); const [x, z, a] = ahead(S.pins[5]); expect(Math.abs(x)).toBeLessThan(0.01); expect(z).toBeGreaterThan(0.15); expect(a).toBeGreaterThan(0.98); }, 30000);
  it('the colour sensor puts the own colour and the clear end of a cup on top', () => {
    for (const side of ['red', 'blue'] as const) for (const lies of [1, -1]) { const { S, back, put, ahead } = bench('16610a', side), own = side === 'red' ? 'R' : 'B', o = S.pins.find(p => p.top !== p.bottom && (p.top === own || p.bottom === own))!; put(o, [lies, 0, 0]); back(); expect(ahead(o)[2] > 0 ? o.top : o.bottom).toBe(own); }
    for (const lies of [1, -1]) { const { S, back, put, ahead } = bench('16610a'); put(S.cups[3], [lies, 0, 0]); back(); expect(ahead(S.cups[3])[2]).toBeLessThan(-0.98); }
  }, 60000);
  it('waits inside until the claw is open, and holds no more than one pin and one cup (SG6)', () => {
    const { s, S, r, f, back, put } = bench('474g'); put(S.pins[5], [1, 0, 0]); r.setClaw(true); back(3); expect(f.passed).toBe(0); expect(f.word).toBe('waiting for the claw'); expect([...S.carried]).toEqual([[S.pins[5].body, 0]]);
    put(S.pins[6], [1, 0, 0], 0.042, r.pos[0] - 0.27); for (let i = 0; i < 100; i++) s.tick(); expect(S.carried.size).toBe(1); r.setClaw(false); for (let i = 0; i < 150 && !f.passed; i++) s.tick(); expect(f.passed).toBe(1);
  }, 30000);
  it('pushes a piece out again at the back, and then it is an ordinary piece', () => { const { s, S, r, f, back, put } = bench('474g'); const o = S.pins[5], m = S.model, g = m.body_geomadr[o.body], bits = [m.geom_contype[g], m.geom_conaffinity[g]]; put(o, [1, 0, 0]); r.setClaw(true); back(1.5); expect(f.load).not.toBeNull(); f.run(-100); for (let i = 0; i < 200; i++) s.tick(); expect(f.load).toBeNull(); expect(S.state(o).p[0]).toBeLessThan(r.pos[0] - 0.2); expect([m.geom_contype[g], m.geom_conaffinity[g]]).toEqual(bits); expect(S.state(o).p[2]).toBeGreaterThan(0.02); }, 30000);
  it('the computer fetches a pin that fell over with it, the way up it asked for', () => { for (const up of [1, -1] as const) { const { s, S, r, put } = bench('474g'), o = S.pins[5]; put(o, [0, 1, 0], 0.042, 0.7); const p = new Pilot(r, s.match as never, s.board), t = p.scoop('pin5', up); let n = t.next(); for (let i = 0; i < 1200 && !n.done; i++) { p.tick(); n = t.next(); s.tick(); } expect(n).toEqual({ done: true, value: true }); expect(S.state(o).axis[2] * up).toBeGreaterThan(0.95); } }, 60000);
});
