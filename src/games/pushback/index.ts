// VEX V5 Robotics Competition Push Back, 2025-2026, by the game manual version 4.0.
import { HALF, IN } from '../../core/field.ts';
import { outline, type RobotConfig } from '../../core/robot.ts';
import type { Spot } from '../../core/routine.ts';
import type { Game } from '../game.ts';
import { friction, weight } from '../numbers.ts';
import { BLOCK, BLOCK_KG, GOALS, LINE_HALF, LOADERS, MANUAL, PARK, TAPE_WIDE, TIMING, TUBE, V_IN, layout } from './facts.ts';
import { xml } from './field.ts';
import { assist } from './assist.ts';
import { PB_LEVEL_ABOUT, PushBrain } from './brain.ts';
import { PushMatch } from './match.ts';
import { TEAM_ROBOTS } from './robots.ts';
import { STEPS_PB, offers } from './steps.ts';
import { PushWorld } from './world.ts';

/** The outline of a robot on the floor plan, metres: corners at a place given in inches. */
const plan = (p: Spot, c: RobotConfig) => { const o = outline(c), a = ((90 - p.heading) * Math.PI) / 180; return [[o.front, o.half], [o.front, -o.half], [o.tail, -o.half], [o.tail, o.half]].map(([u, v]) => [p.x * IN + Math.cos(a) * u - Math.sin(a) * v, p.y * IN + Math.sin(a) * u + Math.cos(a) * v]); };
const line = (x0: number, y0: number, x1: number, y1: number, n: number) => Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
const GOAL_LINE = GOALS.map(g => line(g.x - g.half * Math.cos(g.a), g.y - g.half * Math.sin(g.a), g.x + g.half * Math.cos(g.a), g.y + g.half * Math.sin(g.a), 40)), L = HALF - PARK.deep + PARK.rail / 2, Y = PARK.half - PARK.rail / 2;
const RAIL = [1, -1].flatMap(k => [...line(k * L, -Y, k * L, Y, 16), ...line(k * L, Y, k * HALF, Y, 16), ...line(k * L, -Y, k * HALF, -Y, 16)]);
const zoneGap = (x: number, y: number) => Math.hypot(Math.max(0, x + HALF - PARK.deep), Math.max(0, Math.abs(y) - PARK.half));
/** Distance from a robot's outline to the red park zone, metres. 0 when they overlap. */
const toPark = (p: Spot, c: RobotConfig) => { const q = plan(p, c), edge = q.flatMap((a, i) => line(a[0], a[1], q[(i + 1) % 4][0], q[(i + 1) % 4][1], 24)); return Math.min(...edge.map(([x, y]) => zoneGap(x, y))); };
/** Outside the barrier the model has an invisible slope for wheels to climb (field.ts). A wheel that starts on it throws the robot aside while the match waits to start. How close a wheel's middle may come, from its diameter in inches. */
const onSlope = (p: Spot, c: RobotConfig) => { const a = ((90 - p.heading) * Math.PI) / 180; return c.drive.groups.some(g => g.wheels.some(w => zoneGap(p.x * IN + Math.cos(a) * w.x * IN - Math.sin(a) * w.y * IN, p.y * IN + Math.sin(a) * w.x * IN + Math.cos(a) * w.y * IN) < ((w.dia * IN) / 2) * (Math.SQRT2 - 1) + PARK.tall + 0.0015)); };
export const PUSH_BACK: Game = {
  id: 'pushback', name: 'Push Back', season: '2025-2026', about: 'Push blocks through two long and two center goals, empty the loaders, hold the control zones and park at the end.', manual: MANUAL,
  unjudged: 'Everything about people, robot building, inspection and the running of an event (the G, S1, S2, R and T rules, and most GG rules). Also deliberate defence in autonomous that breaks no other rule (SG7e), damage, tangling and field parts that come loose, and offences that only count when they repeat over several matches.',
  levelAbout: PB_LEVEL_ABOUT,
  numbers: [weight('blockKg', 'Block weight', BLOCK_KG, 15, 120, 'The manual says 40 g, give or take 4 g. Weigh one on a kitchen scale.'), ...friction('Tilt one block with another on it until it slides.', 'block')],
  kinds: ['h2h', 'skills-driver', 'skills-auton', 'practice'], levels: ['easy', 'medium', 'hard', 'extreme'], timing: TIMING,
  xml, world: (sim, kind) => new PushWorld(sim, kind), match: (sim, kind) => new PushMatch(PUSH_BACK, sim, kind, sim.world as PushWorld),
  brain: (r, m, level, rand) => new PushBrain(r, m as PushMatch, level, rand),
  starts: [{ x: -45.78, y: 12, heading: 0 }, { x: -45.78, y: -12, heading: 180 }, { x: -45.4, y: 12, heading: 0 }, { x: -45.4, y: -12, heading: 180 }], // beside the park zone and touching it: the first two for the 14.25 in. wide robots, the others for the wider tank
  blocked(gap, kind, bare) {
    if (LOADERS.some(l => gap(l.x, l.y) < TUBE.out + 0.002)) return 'a loader'; if (RAIL.some(([x, y]) => gap(x, y) < PARK.rail / 2)) return 'the barrier of a park zone'; if (bare) return null;
    const g = GOALS.find((_, i) => GOAL_LINE[i].some(([x, y]) => gap(x, y) < V_IN + 0.007)); if (g) return `the ${g.name.toLowerCase()}`; return layout(kind).some(b => !b.role && b.loader === undefined && gap(b.p[0], b.p[1]) < BLOCK / 2) ? 'a block' : null;
  },
  startProblem: (p, c) => (toPark(p, c) > 0.0115 /* as close as wheels near the side of a frame allow */ ? 'no part of it touches or is over its park zone (SG1f)' : onSlope(p, c) ? 'a wheel stands on the barrier of its park zone' : null), across: (p, c) => plan(p, c).some(([x]) => x > LINE_HALF),
  assist: (r, _m, _pad, want) => assist(r, want),
  loads: 'Load your far or near loader', robots: TEAM_ROBOTS, steps: STEPS_PB, offers,
  colorOf(body, sim) { const m = /^block(\d+)$/.exec(body); return m ? (sim.world as PushWorld).pieces[+m[1]].color : null; }, tape: (x, y) => Math.abs(y) < HALF && Math.abs(x) < LINE_HALF && Math.abs(x) > LINE_HALF - TAPE_WIDE, // tape along both edges of the line
};
