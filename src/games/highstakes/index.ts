// VEX V5 Robotics Competition High Stakes, 2024-2025, by the game manual version 4.0.
import { HALF, IN, isSkills } from '../../core/field.ts';
import { outline } from '../../core/robot.ts';
import type { Game } from '../game.ts';
import { friction, weight } from '../numbers.ts';
import { AUTON_HALF, FIXED, FOOT, GOAL, MANUAL, POSTS, RING, START_LINE, layout, tape } from './field.ts';
import { assist } from './assist.ts';
import { HighBrain } from './brain.ts';
import { HighMatch } from './match.ts';
import { ACE, TEAM_ROBOTS } from './robots.ts';
import { HS_STEPS, offers } from './steps.ts';
import { HighStakes, buildXml } from './world.ts';

/** How far the corners of the chassis reach to the left and right, metres. */
const span = (p: { x: number; heading: number }, c: Parameters<typeof outline>[0]) => { const o = outline(c), a = (p.heading * Math.PI) / 180, xs = [o.front, o.tail].flatMap(f => [o.half, -o.half].map(l => p.x * IN + f * Math.sin(a) - l * Math.cos(a))); return [Math.min(...xs), Math.max(...xs)]; };
export const HIGH_STAKES: Game = {
  id: 'highstakes', name: 'High Stakes', season: '2024-2025', about: 'Put rings on mobile goals and wall stakes, bring goals into the corners and climb the ladder at the end.', manual: MANUAL,
  numbers: [weight('ringKg', 'Ring weight', RING.kg, 40, 300, 'The manual says 0.25 lb, about 113 g. Weigh one on a kitchen scale.'), weight('mogoKg', 'Mobile goal weight', GOAL.kg, 400, 2000, 'The manual says 2 lb, about 907 g. Weigh one without rings.'), ...friction('Tilt one ring with another on it until it slides.', 'ring')],
  kinds: ['h2h', 'skills-driver', 'skills-auton', 'practice'], levels: ['easy', 'medium', 'hard', 'extreme'],
  levelAbout: { easy: 'Slow. Fills mobile goals and hangs on the lowest rung at the end.', medium: 'Fills goals, brings them into a Positive Corner and climbs to level 2 if its robot can.', hard: 'Quick and precise. Races for the goal on the Autonomous Line, scores on the wall stakes and guards its corner. Climbs as high as its robot can.', extreme: 'Full speed, no pauses. Tops your rings with its own, drags your full goals into a Negative Corner and climbs as high as its robot can.' },
  timing: { h2h: { auton: 15, driver: 105 }, 'skills-auton': { auton: 60, driver: 0 }, 'skills-driver': { auton: 0, driver: 60 }, practice: { auton: 0, driver: 0 } },
  xml: buildXml, world: (sim, kind) => new HighStakes(sim, kind), match: (sim, kind) => new HighMatch(HIGH_STAKES, sim, kind, sim.world as HighStakes), brain: (r, m, level, rand) => new HighBrain(r, m as HighMatch, level, rand),
  assist: (r, m, _pad, want) => assist(r, m as HighMatch, want),
  starts: [{ x: -61, y: 24, heading: 270 }, { x: -61, y: -24, heading: 270 }],
  blocked(gap, kind, bare) {
    for (const s of FIXED) if (s.kind !== 'high' && gap(s.x, s.y) < 0.012) return 'a wall stake'; if (POSTS.some(([x, y]) => gap(x, y) < FOOT.r)) return 'the ladder'; if (bare) return null; const l = layout(kind);
    if (l.goals.some(g => gap(g.x, g.y) < GOAL.flat)) return 'a mobile goal'; return l.rings.some(r => r.goal === undefined && gap(r.x, r.y) < RING.R + RING.r - 0.002) ? 'a ring' : null;
  },
  startProblem(p, c) { const [lo, hi] = span(p, c); return lo > -START_LINE ? 'no part of it is over its Starting Line' : hi > -0.04 ? 'it starts across the Autonomous Line' : null; }, across: (p, c) => span(p, c)[1] > AUTON_HALF,
  robots: TEAM_ROBOTS, bot: ACE, steps: HS_STEPS, offers, tape,
  colorOf(body, sim) { const m = /^(ring|mogo|stake)(\d+)$/.exec(body), w = sim.world as HighStakes; return !m ? null : m[1] === 'ring' ? w.rings[+m[2]].color : m[1] === 'mogo' ? 'Y' : FIXED[+m[2]].own === 'red' ? 'R' : FIXED[+m[2]].own === 'blue' ? 'B' : 'black'; },
};
export { HALF, isSkills };
