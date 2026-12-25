// Everything the user sets up. Saved in this browser.
import { DEFAULT_OBJECTS, type ObjectProps } from '../core/model.ts';
import { COMPACT_ROBOT, DEFAULT_ROBOT, upgradeRobot, type RobotConfig } from '../core/robot.ts';
import type { Alliance, MatchKind } from '../core/field.ts';
import { forAlliance, mend, turned, type Routine } from '../core/routine.ts';
import { blocked, cannotStart, usualStart } from '../core/start.ts';
import { LEVELS, type Level } from '../core/ai.ts';
import { driftScore, highScore, pairSouth, pairWest, tankScore } from './high-score.ts';
import { skillsScore, SKILLS_ROBOT } from './skills-score.ts';
import { OWN_FRONT } from '../core/session.ts';
import { allSteer, defaultControls, readControls, type Controls } from './controls.ts';
import type { Pose, RobotSetup, Setup } from '../worker/protocol.ts';

/** `robot` names the saved robot it uses. An empty name means the same one as the driver's, or the built-in X-drive when the computer plays. */
export interface Other { alliance: Alliance; robot?: string; does: 'still' | 'routine' | 'drive' | 'ai'; name: string; start: Pose; level?: Level }
export type PlanKind = 'computer' | 'routine' | 'still';
/** Ready-made matches against the computer: alone, or with a partner against two. */
export type Quick = 'duel' | 'team';
export interface Drive { name: string; alliance: Alliance; start: Pose; frames: number[][] }
export interface Store {
  kind: MatchKind; alliance: Alliance; start: Pose; control: 'builtin' | 'code'; useRoutine: boolean; practice: 'driver' | 'auton'; bare: boolean;
  routines: Routine[]; /** names of later ready-made routines this list already got, so a deleted one stays deleted */ offered: string[]; current: number; drives: Drive[]; others: Other[]; robots: RobotConfig[]; robot: number; beams: boolean; objects: ObjectProps; project: string; seed: number; vary: { inches: number; deg: number; objectsMm: number; runs: number };
  /** a ready-made match; the robots in `others` are kept for later but do not play */ quick: '' | Quick; level: Level; /** saved robots the computer uses in it: partner, then opponents */ aiRobots: string[]; skipAuton: boolean; /** the computer drives your robot in autonomous, when no routine does */ autonAi: boolean; /** key list on the field */ keys: boolean; /** what each key, button and stick does */ controls: Controls;
  load: { item: 'pin' | 'cup' | 'both'; color: 'any' | 'R' | 'B' | 'Y'; flip: boolean; grayUp: boolean };
  /** matches over the network. `fill` is the computer level for empty places, or null to wait for people */ net: { name: string; size: 1 | 2; fill: Level | null; /** matches begin with an autonomous period */ auton: boolean; /** what your robot does in it */ plan: PlanKind };
}
export const sample: Routine[] = [
  { name: 'Preload on red goal', start: { x: -60, y: -6, heading: 90 }, steps: [
    { t: 'lift', height: 6 }, { t: 'move', x: -47.09, y: -9, heading: 180 }, { t: 'move', x: -47.09, y: -14.3, heading: 180, speed: 0.4 }, { t: 'lift', height: 2.1 }, { t: 'claw', closed: false }, { t: 'move', x: -47.09, y: -8, heading: 180, speed: 0.5 }] },
  { name: 'Three-piece stack', start: { x: -60, y: -6, heading: 90 }, steps: [
    { t: 'lift', height: 6 }, { t: 'move', x: -47.09, y: -9, heading: 180 }, { t: 'move', x: -47.09, y: -14.3, heading: 180, speed: 0.4 }, { t: 'lift', height: 2.1 }, { t: 'claw', closed: false }, { t: 'move', x: -47.09, y: -6, heading: 180, speed: 0.6 },
    { t: 'lift', height: 1.1, wait: false }, { t: 'move', x: -40, y: 0, heading: 90 }, { t: 'move', x: -32.75, y: 0, heading: 90, speed: 0.4 }, { t: 'claw', closed: true }, { t: 'lift', height: 8 },
    { t: 'move', x: -47.09, y: -5, heading: 180, speed: 0.6 }, { t: 'move', x: -47.09, y: -14.3, heading: 180, speed: 0.3 }, { t: 'lift', height: 4.5 }, { t: 'claw', closed: false }, { t: 'move', x: -47.09, y: -6, heading: 180, speed: 0.4 }] },
  highScore, tankScore, driftScore, pairWest, pairSouth, skillsScore,
  { name: 'New routine', start: { x: -60, y: -6, heading: 90 }, steps: [] },
];
/** Ready-made routines added after the first release. Lists saved before then get each one once; `offered` remembers which. */
const later = [highScore, tankScore, driftScore, pairWest, pairSouth, skillsScore];
/** What earlier versions of a ready-made routine add up to: an untouched copy in a saved list is brought up to date, an edited one stays. */
const outdated: Record<number, Routine> = { 955787392: highScore };
const sum = (r: Routine) => { let h = 0; for (const c of JSON.stringify(r)) h = (h * 31 + c.charCodeAt(0)) | 0; return h; };
export const defaults = (): Store => ({
  kind: 'practice', alliance: 'red', start: { x: -60, y: -6, heading: 90 }, control: 'builtin', useRoutine: false, practice: 'driver', bare: false, routines: structuredClone(sample), offered: later.map(r => r.name), current: 0, drives: [], others: [],
  robots: [structuredClone(DEFAULT_ROBOT)], robot: 0, beams: false, objects: { ...DEFAULT_OBJECTS }, project: '', seed: 1, vary: { inches: 0.5, deg: 1.5, objectsMm: 3, runs: 20 }, quick: '', level: 'medium', aiRobots: ['', '', ''], skipAuton: false, autonAi: false, keys: true, controls: defaultControls(), load: { item: 'both', color: 'any', flip: false, grayUp: true }, net: { name: '', size: 1, fill: null, auton: true, plan: 'computer' },
});
const KEY = 'override-sim-1';
const fill = (base: unknown, got: unknown): unknown => (Array.isArray(base) ? (Array.isArray(got) ? got : base) : base && typeof base === 'object' && !Array.isArray(base) ? { ...(got as object), ...Object.fromEntries(Object.entries(base).map(([k, v]) => [k, got && typeof got === 'object' && k in got ? fill(v, (got as Record<string, unknown>)[k]) : v])) } : typeof got === typeof base ? got : base);
export const myRobot = (s: Store) => s.robots[s.robot];
/** A name no other saved robot has. */
export const freshName = (s: Store, base: string) => { const b = base.replace(/ \d+$/, ''); if (!s.robots.some(r => r.name === base)) return base; let i = 2; while (s.robots.some(r => r.name === `${b} ${i}`)) i++; return `${b} ${i}`; };
/** The place of a saved robot that is built like `c`, whatever its name, added when there is none. */
const robotAt = (s: Store, c: RobotConfig) => { const bare = (r: RobotConfig) => JSON.stringify({ ...r, name: '' }), k = s.robots.findIndex(r => bare(r) === bare(c)); return k < 0 ? s.robots.push({ ...structuredClone(c), name: freshName(s, c.name) }) - 1 : k; };
/** The place of a routine in the saved list, added when it was deleted. An edited copy counts too. */
const routineAt = (s: Store, r: Routine) => { const k = s.routines.findIndex(q => q.name === r.name); return k < 0 ? s.routines.push(structuredClone(r)) - 1 : k; };
/** Sets up the ready-made Autonomous Coding Skills run. */
export function setUpSkills(s: Store) { s.robot = robotAt(s, SKILLS_ROBOT); s.current = routineAt(s, skillsScore); Object.assign(s, { kind: 'skills-auton', control: 'builtin', useRoutine: true }); }
export const isSkills = (r: Routine) => r.name === skillsScore.name;
/** Sets up the two drift tanks that make 100 points together: yours runs one routine and a partner the other. Opponents stay. An edited copy of a routine is used as it is. */
export function setUpPair(s: Store) {
  const k = robotAt(s, COMPACT_ROBOT), south = s.routines[routineAt(s, pairSouth)].name, start = s.alliance === 'red' ? pairSouth.start : turned(pairSouth.start);
  s.robot = k; s.current = routineAt(s, pairWest); Object.assign(s, { kind: 'h2h', quick: '', control: 'builtin', useRoutine: true, skipAuton: false, autonAi: false });
  s.others = [{ alliance: s.alliance, robot: s.robots[k].name, does: 'routine', name: south, start: { ...start } }, ...s.others.filter(o => o.alliance !== s.alliance)];
}
export const inPair = (r: Routine) => r.name === pairWest.name || r.name === pairSouth.name;
/** Reads saved settings of any version. */
export const revive = (v: unknown): Store => {
  const old = v as { robot?: unknown; robots?: unknown[] }, bots = (Array.isArray(old?.robots) ? old.robots : [old?.robot]).map(upgradeRobot).filter(r => r !== null);
  const s = fill(defaults(), v) as Store; s.robots = bots.length ? bots : defaults().robots; s.robot = typeof old?.robot === 'number' ? Math.max(0, Math.min(old.robot, s.robots.length - 1)) : 0; s.routines = s.routines.map(mend).filter(r => r !== null).map(r => structuredClone(outdated[sum(r)] ?? r)); if (!s.routines.length) s.routines = structuredClone(sample); const had = (v as Partial<Store>)?.offered; for (const r of later) if (!(Array.isArray(had) && had.includes(r.name)) && !s.routines.some(q => q.name === r.name)) s.routines.push(structuredClone(r)); s.offered = later.map(r => r.name); s.current = Math.max(0, Math.min(s.current, s.routines.length - 1));
  // Before each camera view had its own choice there was one switch, on unless somebody turned it off. Off meant the robot's own front everywhere, also in the drives saved with it.
  const was = v as { fieldCentric?: unknown; controls?: { steer?: unknown } } | null, off = was?.fieldCentric === false && !was.controls?.steer; delete (s as { fieldCentric?: unknown }).fieldCentric; if (off) for (const d of s.drives) for (const f of Array.isArray(d?.frames) ? d.frames : []) if (Array.isArray(f) && f.length === 6) f.push(OWN_FRONT);
  s.controls = readControls(was?.controls, off ? allSteer('robot') : undefined); const n = (v as Partial<Store>)?.net; s.net = { name: typeof n?.name === 'string' ? n.name.slice(0, 20) : '', size: n?.size === 2 ? 2 : 1, fill: LEVELS.some(l => l.id === n?.fill) ? n!.fill : null, auton: n?.auton !== false, plan: n?.plan === 'routine' || n?.plan === 'still' ? n.plan : 'computer' }; return s;
};
export function loadStore(): Store { try { const t = localStorage.getItem(KEY); return t ? revive(JSON.parse(t)) : defaults(); } catch { return defaults(); } }
let timer = 0;
const write = (s: Store) => { timer = 0; try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage full or blocked */ } }, flush = () => { if (timer && last) { clearTimeout(timer); write(last); } }; let last: Store | null = null;
export const saveStore = (s: Store) => { clearTimeout(timer); last = s; timer = window.setTimeout(() => write(s), 200); };
if (typeof window !== 'undefined') window.addEventListener('pagehide', flush); // the last change is kept when the page closes at once

export { forAlliance, turned };
/** Where your robot starts. A spot kept from something else, such as a code example on a clear floor, can be on a goal or across the line: a match that the computer plays in then uses the nearest usual place. `bad` says why. */
export function myStart(s: Store): { start: Pose; bad: string | null } {
  if (s.useRoutine && s.control === 'builtin') return { start: forAlliance(s.routines[s.current], s.kind.startsWith('skills') ? 'red' : s.alliance).start, bad: null };
  const me = { start: s.start, config: myRobot(s), alliance: s.alliance }, bad = s.kind === 'h2h' && s.control === 'builtin' && (s.quick || (s.autonAi && !s.skipAuton)) ? cannotStart(me) : null;
  return { start: bad ? usualStart(me, s.quick ? [] : s.others.map(o => ({ start: o.start, config: s.robots.find(b => b.name === o.robot) ?? myRobot(s), alliance: o.alliance }))) : s.start, bad };
}
/** The other robots that take part: those of the ready-made match, or the ones set up by hand. */
export function otherRobots(s: Store): Other[] {
  if (s.kind !== 'h2h' || !s.quick) return s.others; const { start } = myStart(s), foe: Alliance = s.alliance === 'red' ? 'blue' : 'red';
  const spot = (p: Pose, a: Alliance) => (a === 'red' ? p : turned(p)), free = (p: Pose) => Math.hypot(p.x - start.x, p.y - start.y) > 20, ai = (alliance: Alliance, p: Pose, k: number): Other => ({ alliance, robot: s.aiRobots[k] ?? '', does: 'ai', level: s.level, name: '', start: p });
  const spots: Pose[] = [{ x: -60, y: -6, heading: 90 }, { x: -6, y: -60, heading: 0 }], one = ai(foe, spot(spots[0], foe), 1); if (s.quick === 'duel') return [one];
  return [ai(s.alliance, [...spots].reverse().map(p => spot(p, s.alliance)).find(free)!, 0), one, ai(foe, spot(spots[1], foe), 2)];
}
/** `variation` is for test series: small random placement errors, and nobody who plays differently every time. */
export function makeSetup(s: Store, codeId: string | null, variation = false): Setup {
  const a: Alliance = s.kind.startsWith('skills') ? 'red' : s.alliance, rt = s.useRoutine && s.control === 'builtin' ? forAlliance(s.routines[s.current], a) : null;
  const me: RobotSetup = { alliance: a, start: myStart(s).start, config: myRobot(s), routine: rt, driver: 'human', code: s.control === 'code' ? codeId : null, autonAi: s.kind === 'h2h' && s.control === 'builtin' && s.autonAi && !s.skipAuton && !rt && !variation ? s.level : null };
  const others = s.kind.startsWith('skills') ? [] : otherRobots(s).filter(o => !variation || o.does !== 'ai').map((o): RobotSetup => {
    if (o.does === 'ai') return { alliance: o.alliance, start: o.start, config: s.robots.find(b => b.name === o.robot) ?? DEFAULT_ROBOT, driver: 'none', ai: o.level ?? s.level };
    const r = o.does === 'routine' ? s.routines.find(x => x.name === o.name) : null, d = o.does === 'drive' ? s.drives.find(x => x.name === o.name) : null, q = r ? forAlliance(r, o.alliance) : null;
    return { alliance: o.alliance, start: q ? q.start : d ? (d.alliance === o.alliance ? d.start : turned(d.start)) : o.start, config: s.robots.find(b => b.name === o.robot) ?? myRobot(s), routine: q, driver: d ? 'human' : 'none', replay: d?.frames };
  });
  return { kind: s.kind, robots: [me, ...others], objects: s.objects, seed: s.seed, variation: variation ? s.vary : null, fieldCentric: true, practice: s.practice, bare: s.kind === 'practice' && s.bare, skipAuton: s.kind === 'h2h' && s.skipAuton && !rt && !variation };
}
/** Problems that would make a start impossible. */
export function setupProblem(u: Setup): string | null {
  for (const [i, r] of u.robots.entries()) { const bad = blocked(r.start, r.config, u.kind, u.bare, 0.012); if (bad) return `${i ? `Robot ${i + 1}` : 'Your robot'} starts inside ${bad} at ${+r.start.x.toFixed(1)}, ${+r.start.y.toFixed(1)}. Move its start position.`; }
  for (const r of u.robots) { const most = Math.max(63.5, 70.2 - Math.min(r.config.frame.lengthIn, r.config.frame.widthIn) / 2); if (Math.max(Math.abs(r.start.x), Math.abs(r.start.y)) > most) return `A robot starts inside the field wall. Keep start positions within ${+most.toFixed(1)} in of the centre.`; }
  for (let i = 0; i < u.robots.length; i++) for (let j = 0; j < i; j++) if (Math.hypot(u.robots[i].start.x - u.robots[j].start.x, u.robots[i].start.y - u.robots[j].start.y) < 13) return `Robots ${j + 1} and ${i + 1} start on top of each other. Move one of them.`;
  return null;
}
