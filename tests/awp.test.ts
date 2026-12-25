import { expect, it } from 'vitest';
import load from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { DRIFT_ROBOT } from '../src/core/robot.ts';
import { IN } from '../src/core/field.ts';
import { forAlliance } from '../src/core/routine.ts';
import { Picture } from '../src/worker/picture.ts';
import { driftScore } from '../src/ui/high-score.ts';
import { lacks, terms } from '../src/ui/awp.ts';
const mj = await load();
for (const side of ['red', 'blue'] as const) it(`says how far ${side} is from the win point, and that it earned it`, () => {
  const rt = forAlliance(driftScore, side), s = new Session(mj, { kind: 'h2h', seed: 0, entries: [{ config: DRIFT_ROBOT, alliance: side, x: rt.start.x * IN, y: rt.start.y * IN, heading: rt.start.heading, routine: rt, driver: 'none' }] }), pic = new Picture(s), seen: number[] = [];
  expect(pic.status(1).awpNow).toBeUndefined(); s.match.start(); while (s.match.phase === 'auton') { s.tick(); if (s.match.phase === 'auton') { const c = pic.status(1).awpNow![side]; if (seen.at(-1) !== c.halves) seen.push(c.halves); } }
  const end = pic.status(1), other = side === 'red' ? 'blue' : 'red'; expect(seen[0]).toBe(0); expect(seen.length).toBeGreaterThan(2); expect(end.phase).toBe('pause'); expect(end.awp[side]).toBe(true); expect(end.awpNow![side].ok).toBe(true); expect(lacks(end.awpNow![side])).toBe('');
  expect(end.awpNow![other].ok).toBe(false); s.match.resume(); for (let i = 0; i < 50; i++) s.tick(); expect(pic.status(1).awpNow).toEqual(end.awpNow); s.dispose(); // decided once
}, 60000);
it('names what is missing', () => { const c = { ok: false, halves: 4, needHalves: 6, goals: 1, needGoals: 2, wall: true, clean: false }; expect(lacks(c)).toBe('4 of 6 pin halves, 1 of 2 goals with 2 or more, a robot touched the wall, a rule was broken'); expect(terms(c).every(t => !t[0])).toBe(true); });
