// The floor intake used to be drawn only: every one of its shapes lacked `hit`, so the model got no collision geometry for it and the mouth roller and channel passed straight through walls. Now the solid parts stop at the field as the chassis does, and a piece in the channel stays inside the robot.
import { afterEach, describe, expect, it } from 'vitest';
import load from '@mujoco/mujoco';
import '../src/games/index.ts';
import { Session } from '../src/core/session.ts';
import { TEAM_BOTS } from '../src/core/teambots.ts';
import { HALF } from '../src/core/field.ts';
import { driveRobot } from '../src/core/routine.ts';
import { THROUGH } from '../src/games/override/through.ts';
import type { ThroughLive } from '../src/games/override/through.ts';

const mj = await load(), open: Session[] = [];
afterEach(() => { for (const s of open.splice(0)) s.dispose(); });

function bench(id: string) {
  const c = TEAM_BOTS.find(b => b.id === id)!.make();
  const s = new Session(mj, { kind: 'practice', bare: true, entries: [{ config: c, alliance: 'red', x: 0, y: 0, heading: 90, driver: 'none' }] });
  open.push(s); s.match.start();
  const r = s.sim.robots[0];
  for (let i = 0; i < 30; i++) s.tick();
  /** Backs into the -x wall, the way the floor intake is meant to meet it. */
  const reverse = (sec: number) => { for (let i = 0; i < sec * 100; i++) { driveRobot(r, -30, 0, 0); s.tick(); } };
  return { s, r, reverse };
}

/** Furthest any point of robot i's geoms reaches towards -x. Each geom's own world box, rotated: the scratch's one max size over all three axes gave false positives on the tall toggle posts. */
function furthestX(s: Session, i: number) {
  const m = s.sim.model, d = s.sim.data, box = m.geom_aabb, P = d.geom_xpos, R = d.geom_xmat; s.sim.refresh();
  let lo = 9, who = '';
  for (let g = 0; g < m.ngeom; g++) {
    if (!s.sim.bodyKind[m.geom_bodyid[g]].startsWith(`r${i}_`)) continue;
    const at = P[g * 3] + R[g * 9] * box[g * 6] + R[g * 9 + 1] * box[g * 6 + 1] + R[g * 9 + 2] * box[g * 6 + 2];
    const reach = Math.abs(R[g * 9]) * box[g * 6 + 3] + Math.abs(R[g * 9 + 1]) * box[g * 6 + 4] + Math.abs(R[g * 9 + 2]) * box[g * 6 + 5];
    if (at - reach < lo) { lo = at - reach; who = s.sim.bodyKind[m.geom_bodyid[g]]; }
  }
  return { lo, who };
}

describe('the floor intake against a wall', () => {
  it('is solid to the field and the floor, and to no piece', () => {
    const { s } = bench('474g'), m = s.sim.model;
    let n = 0;
    for (let g = 0; g < m.ngeom; g++) {
      if (!s.sim.bodyKind[m.geom_bodyid[g]].startsWith('r0_m0')) continue;
      n++;
      // noPieces: no contype of its own to meet a piece with, and the piece bit cleared from what it accepts; but the field (1), the floor (4) and the other robots stay in.
      expect(m.geom_contype[g], `geom ${g}`).toBe(0);
      expect(m.geom_conaffinity[g] & 2, `geom ${g}`).toBe(0);
      expect(m.geom_conaffinity[g] & 1, `geom ${g}`).toBe(1);
      expect(m.geom_conaffinity[g] & 4, `geom ${g}`).toBe(4);
    }
    expect(n).toBe(12); // two channel walls, two mouth arms each side, the channel floor, the crossbeam, and the four rollers
  });

  it('reversing into the wall, the mouth roller stops it and nothing is through the wall', () => {
    const { s, r, reverse } = bench('474g');
    reverse(4);
    // The mouth reaches ~2 cm behind the tail, so it meets the wall before the chassis does: the robot stands ~18 cm off it, not ~16.
    expect(r.pos[0]).toBeGreaterThan(-1.62);
    const { lo, who } = furthestX(s, 0);
    expect(lo, `furthest geom ${who}`).toBeGreaterThan(-HALF - 0.01);
    // It settles there quietly: no jitter or explosion from the new collision shapes fighting each other.
    const x = r.pos[0]; let bad = 0;
    for (let i = 0; i < 300; i++) { s.tick(); if (!Number.isFinite(r.pos[0])) bad++; }
    expect(bad).toBe(0);
    expect(Math.abs(r.pos[0] - x)).toBeLessThan(0.005);
  });

  it('holds a piece in the channel while the mouth is at the wall', () => {
    const { s, r, reverse } = bench('474g');
    const f = r.mechs.find(k => k.m.type === THROUGH)!.live as ThroughLive, o = s.sim.pins[5];
    s.sim.place(o, [-0.25, 0.03, 0.042], [1, 0, 0]); s.sim.refresh();
    r.setClaw(true); f.run(100); // the claw shut, so the piece waits in the channel instead of going up to it
    for (let i = 0; i < 200 && !f.load; i++) s.tick();
    expect(f.load).not.toBeNull();
    for (let i = 0; i < 100 && (f.load?.x ?? 9) < f.lane.wait - 0.01; i++) s.tick(); // let it ride to where it waits
    reverse(4);
    expect(f.load).not.toBeNull(); // still in the channel, not pushed out at the back
    expect(s.sim.state(o).p[0]).toBeGreaterThan(-HALF); // and not through the wall
    expect(r.pos[0]).toBeGreaterThan(-1.62);
  });
});
