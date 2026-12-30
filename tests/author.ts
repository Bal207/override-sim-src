// The author's own routines, for tests only: the page neither offers them nor sets them up.
import type { Routine } from '../src/core/routine.ts';
import { turned } from '../src/core/routine.ts';
import { COMPACT_ROBOT, type RobotConfig } from '../src/core/robot.ts';
import { driftScore, highScore, pairSouth, pairWest, tankScore } from '../src/ui/high-score.ts';
import { driftSkillsScore, skillsScore, SKILLS_DRIFT_ROBOT, SKILLS_ROBOT } from '../src/ui/skills-score.ts';
import { HS_ROUTINES } from '../src/games/highstakes/routines.ts';
import { MATCH_FAR, MATCH_NEAR, SKILLS_AUTON } from '../src/games/pushback/routines.ts';
import type { GameId } from '../src/games/game.ts';
import { freshName, type Store } from '../src/ui/store.ts';

export const sample: Routine[] = [
  { name: 'Preload on red goal', start: { x: -60, y: -6, heading: 90 }, steps: [
    { t: 'lift', height: 6 }, { t: 'move', x: -47.09, y: -9, heading: 180 }, { t: 'move', x: -47.09, y: -14.3, heading: 180, speed: 0.4 }, { t: 'lift', height: 2.1 }, { t: 'claw', closed: false }, { t: 'move', x: -47.09, y: -8, heading: 180, speed: 0.5 }] },
  { name: 'Three-piece stack', start: { x: -60, y: -6, heading: 90 }, steps: [
    { t: 'lift', height: 6 }, { t: 'move', x: -47.09, y: -9, heading: 180 }, { t: 'move', x: -47.09, y: -14.3, heading: 180, speed: 0.4 }, { t: 'lift', height: 2.1 }, { t: 'claw', closed: false }, { t: 'move', x: -47.09, y: -6, heading: 180, speed: 0.6 },
    { t: 'lift', height: 1.1, wait: false }, { t: 'move', x: -40, y: 0, heading: 90 }, { t: 'move', x: -32.75, y: 0, heading: 90, speed: 0.4 }, { t: 'claw', closed: true }, { t: 'lift', height: 8 },
    { t: 'move', x: -47.09, y: -5, heading: 180, speed: 0.6 }, { t: 'move', x: -47.09, y: -14.3, heading: 180, speed: 0.3 }, { t: 'lift', height: 4.5 }, { t: 'claw', closed: false }, { t: 'move', x: -47.09, y: -6, heading: 180, speed: 0.4 }] },
  highScore, tankScore, driftScore, pairWest, pairSouth, skillsScore, driftSkillsScore,
  { name: 'New routine', start: { x: -60, y: -6, heading: 90 }, steps: [] },
];
/** The place of a saved robot that is built like `c`, whatever its name, added when there is none. */
const robotAt = (s: Store, c: RobotConfig) => { const bare = (r: RobotConfig) => JSON.stringify({ ...r, name: '' }), k = s.robots.findIndex(r => bare(r) === bare(c)); return k < 0 ? s.robots.push({ ...structuredClone(c), name: freshName(s, c.name) }) - 1 : k; };
/** The place of a routine in the saved list, added when it was deleted. An edited copy counts too. */
const routineAt = (s: Store, r: Routine) => { const k = s.routines.findIndex(q => q.name === r.name); return k < 0 ? s.routines.push(structuredClone(r)) - 1 : k; };
/** Sets up a ready-made Autonomous Coding Skills run: the X-drive's, or with `drift` the drift tank's. */
export function setUpSkills(s: Store, drift = false) { s.robot = robotAt(s, drift ? SKILLS_DRIFT_ROBOT : SKILLS_ROBOT); s.current = routineAt(s, drift ? driftSkillsScore : skillsScore); Object.assign(s, { kind: 'skills-auton', control: 'builtin', useRoutine: true }); }
export const isSkills = (r: Routine, drift = false) => r.name === (drift ? driftSkillsScore : skillsScore).name;
/** Sets up the two drift tanks that make 100 points together: yours runs one routine and a partner the other. Opponents stay. An edited copy of a routine is used as it is. */
export function setUpPair(s: Store) {
  const k = robotAt(s, COMPACT_ROBOT), south = s.routines[routineAt(s, pairSouth)].name, start = s.alliance === 'red' ? pairSouth.start : turned(pairSouth.start);
  s.robot = k; s.current = routineAt(s, pairWest); Object.assign(s, { kind: 'h2h', quick: '', control: 'builtin', useRoutine: true, skipAuton: false, autonAi: false });
  s.others = [{ alliance: s.alliance, robot: s.robots[k].name, does: 'routine', name: south, start: { ...start } }, ...s.others.filter(o => o.alliance !== s.alliance)];
}
/** What there is for the other games. */
export const READY: Record<GameId, Routine[]> = { override: [], pushback: [MATCH_NEAR, MATCH_FAR, SKILLS_AUTON], highstakes: HS_ROUTINES };
