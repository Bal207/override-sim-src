// Everything the user sets up. Saved in this browser.
import { usualErrors } from '../games/numbers.ts';
import { DEFAULT_OBJECTS, type ObjectProps } from '../core/model.ts';
import { upgradeRobot, type RobotConfig } from '../core/robot.ts';
import { TEAM_BOTS } from '../core/teambots.ts';
import type { Alliance, MatchKind } from '../core/field.ts';
import { forAlliance, mend, turned, type Routine } from '../core/routine.ts';
import { blocked, cannotStart, usualStart } from '../core/start.ts';
import { LEVELS, type Level } from '../core/ai.ts';
import { OWN_FRONT } from '../core/session.ts';
import { GAMES, computerBot, fits, gameOf, tagOf } from '../games/index.ts';
import type { GameId } from '../games/game.ts';
import { allSteer, defaultControls, readControls, type Controls } from './controls.ts';
import type { Pose, RobotSetup, Setup } from '../worker/protocol.ts';

/** `robot` names the saved robot it uses. An empty name means the same one as the driver's, or the first ready-made one when the computer plays. */
export interface Other { alliance: Alliance; robot?: string; does: 'still' | 'routine' | 'drive' | 'ai'; name: string; start: Pose; level?: Level }
export type PlanKind = 'computer' | 'routine' | 'still';
/** Ready-made matches against the computer: alone, or with a partner against two. */
export type Quick = 'duel' | 'team';
export interface Drive { name: string; alliance: Alliance; start: Pose; frames: number[][] }
/** What belongs to one game. The open game's part is spread over the store itself; the others wait on the shelf. */
export type Section = Pick<Store, typeof KEEP[number]>;
const KEEP = ['kind', 'alliance', 'start', 'useRoutine', 'bare', 'routines', 'offered', 'current', 'drives', 'others', 'robots', 'robot', 'quick', 'level', 'aiRobots', 'skipAuton', 'autonAi', 'objects'] as const;
export interface Store {
  /** the open game */ game: GameId; /** settings of the games that are not open */ shelf: Partial<Record<GameId, Section>>;
  kind: MatchKind; alliance: Alliance; start: Pose; control: 'builtin' | 'code'; useRoutine: boolean; practice: 'driver' | 'auton'; bare: boolean;
  routines: Routine[]; /** robots with `robot: ` in front this list already got, so a deleted one stays deleted */ offered: string[]; current: number; drives: Drive[]; others: Other[]; robots: RobotConfig[]; robot: number; beams: boolean; objects: ObjectProps; /** Skills runs use the numbers of this field and robot instead of the standard ones, and stay off the leaderboard */ ownNumbers: boolean; project: string; seed: number; vary: { inches: number; deg: number; objectsMm: number; runs: number };
  /** a ready-made match; the robots in `others` are kept for later but do not play */ quick: '' | Quick; level: Level; /** saved robots the computer uses in it: partner, then opponents */ aiRobots: string[]; skipAuton: boolean; /** the computer drives your robot in autonomous, when no routine does */ autonAi: boolean; /** key list on the field */ keys: boolean; /** eases the drive when the robot would tip over */ antiTip: boolean; /** what each key, button and stick does */ controls: Controls;
  load: { item: 'pin' | 'cup' | 'both'; color: 'any' | 'R' | 'B' | 'Y'; flip: boolean; grayUp: boolean };
  /** matches over the network. `fill` is the computer level for empty places, or null to wait for people */ net: { name: string; size: 1 | 2; fill: Level | null; /** matches begin with an autonomous period */ auton: boolean; /** what your robot does in it */ plan: PlanKind };
}
/** Robots after real ones of this season. Everybody gets each of them once, behind their own; a deleted one does not come back. */
const teamBots = () => TEAM_BOTS.map(b => b.make()), OFFERED = TEAM_BOTS.map(b => `robot: ${b.name}`);
/** The ready-made robots of a game, new copies. */
export const ready = (id: GameId): RobotConfig[] => (id === 'override' ? teamBots() : structuredClone(gameOf(id).robots));
/** What ready-made robots that are no longer offered add up to, and the name of the one that took the place. An untouched copy goes, an edited one stays. */
const RETIRED: Record<number, string> = {
  '-271384767': '1698Z No Way', '-1539565834': '11111Y Astraea', '-1922744598': '11101B Getting There', 1787262902: '8501A Bullet', '-910869121': '10102Z Hard Drive', '-399587586': '2498B bummer.', 544623375: '8501A Bullet', '-378203142': '10102Z Hard Drive',
  944223769: '8501A Bullet', '-1726341220': '2498B bummer.', '-667356237': '10102Z Hard Drive', '-1617763873': '2498B bummer.', '-1643584023': '11101B Getting There', '-1946813178': '11111Y Astraea', '-919796464': '11101B Getting There', // from versions before that
  '-1081180504': '2498B bummer.', 590426614: '8501A Bullet', '-1168312015': '8501A Bullet', '-1888991684': '23851C', 1777276710: '76058A Why nOt', '-2146629956': '10102Z Hard Drive', '-249211066': '2498B bummer.', // from summer and autumn
  825202577: '76058A Why nOt', 1069011522: '11101B Getting There', // before the ratchet claws
  '-1765276018': '11101B Getting There', 1441520164: '10102Z Hard Drive', '-803674971': '8501A Bullet', // before the aligners
  1038692866: '11111Y Astraea', '-2057547135': '16610A Snacky Cakes', '-240039360': '2498B bummer.', '-813032342': '474G Paragon', // before the floor intakes
  1284320933: '11211X Xelsius', '-1884380230': '1010W TenTon', 662660328: '11101B Getting There', // High Stakes
  497840445: '16610A Snacky Cakes', '-2041968797': '9123X RuiGuan', '-1276406436': '11101B Getting There', 1796769202: '8889A 99%', '-2008548786': '10012Y', '-1475480480': '10012Y', // Push Back
};
function retire(s: Pick<Store, 'robots' | 'robot' | 'aiRobots' | 'others'>, id: GameId) {
  const now = new Map<string, string>(), mine = s.robots[s.robot], swap = (n: string) => now.get(n) ?? n;
  for (const r of s.robots) { const to = RETIRED[sum(r)]; if (to && s.robots.every(q => q === r || q.name !== r.name)) now.set(r.name, to); } if (!now.size) return;
  const fresh = ready(id), l = s.robots.filter(r => !now.has(r.name)); for (const to of new Set(now.values())) if (!l.some(r => r.name === to)) l.push(fresh.find(r => r.name === to)!);
  s.robots = l; s.robot = Math.max(0, l.findIndex(r => r.name === swap(mine.name))); s.aiRobots = s.aiRobots.map(swap) as Store['aiRobots']; s.others = s.others.map(o => (o.robot ? { ...o, robot: swap(o.robot) } : o));
}
/** What earlier versions of a ready-made routine add up to: an untouched copy in a saved list is brought up to date, an edited one stays. */
const sum = (r: Routine | RobotConfig) => { let h = 0; for (const c of JSON.stringify(r)) h = (h * 31 + c.charCodeAt(0)) | 0; return h; };
export const defaults = (): Store => ({
  game: 'override', shelf: {}, kind: 'practice', alliance: 'red', start: { x: -60, y: -6, heading: 90 }, control: 'builtin', useRoutine: false, practice: 'driver', bare: false, routines: [{ name: 'New routine', start: { x: -60, y: -6, heading: 90 }, steps: [] }], offered: [...OFFERED], current: 0, drives: [], others: [],
  robots: teamBots(), robot: 0, beams: false, objects: { ...DEFAULT_OBJECTS }, ownNumbers: false, project: '', seed: 1, vary: { inches: 0.5, deg: 1.5, objectsMm: 3, runs: 20 }, quick: '', level: 'medium', aiRobots: ['', '', ''], skipAuton: false, autonAi: false, keys: true, antiTip: true, controls: defaultControls(), load: { item: 'both', color: 'any', flip: false, grayUp: true }, net: { name: '', size: 1, fill: null, auton: true, plan: 'computer' },
});
/** A game's settings before anybody changed them. */
export function sectionOf(id: GameId): Section {
  const d = defaults(), g = gameOf(id), s = Object.fromEntries(KEEP.map(k => [k, d[k]])) as unknown as Section; if (id === 'override') return s; const start = { ...g.starts[0] };
  return { ...s, start, routines: structuredClone([{ name: 'New routine', game: id, start, steps: [] }]), offered: g.robots.map(r => `robot: ${r.name}`), robots: structuredClone(g.robots), level: g.levels.includes('medium') ? 'medium' : g.levels[0] ?? 'medium' };
}
/** Opens another game. Everything set up for the one before waits on the shelf. */
export function switchGame(s: Store, id: GameId) { if (id === s.game) return; const now = Object.fromEntries(KEEP.map(k => [k, s[k]])) as unknown as Section, next = s.shelf[id] ?? sectionOf(id); delete s.shelf[id]; s.shelf[s.game] = now; Object.assign(s, next, { game: id }); }
const KEY = 'override-sim-1';
const fill = (base: unknown, got: unknown): unknown => (Array.isArray(base) ? (Array.isArray(got) ? got : base) : base && typeof base === 'object' && !Array.isArray(base) ? { ...(got as object), ...Object.fromEntries(Object.entries(base).map(([k, v]) => [k, got && typeof got === 'object' && k in got ? fill(v, (got as Record<string, unknown>)[k]) : v])) } : typeof got === typeof base ? got : base);
export const myRobot = (s: Store) => s.robots[s.robot];
/** A name no other saved robot has. */
export const freshName = (s: Store, base: string) => { const b = base.replace(/ \d+$/, ''); if (!s.robots.some(r => r.name === base)) return base; let i = 2; while (s.robots.some(r => r.name === `${b} ${i}`)) i++; return `${b} ${i}`; };
/** The robot the computer plays when no other is chosen. */
export const standard = (id: GameId): RobotConfig => ready(id)[0];
/** Checks what was saved for a game other than Override. */
function tidy(id: GameId, got: unknown): Section {
  const g = gameOf(id), s = fill(sectionOf(id), got) as Section, d = sectionOf(id); s.robots = s.robots.map(upgradeRobot).filter(r => r !== null).filter(r => fits(r, id)); for (const r of g.robots) if (!s.offered.includes(`robot: ${r.name}`) && !s.robots.some(q => q.name === r.name)) s.robots.push(structuredClone(r)); if (!s.robots.length) s.robots = d.robots; s.robot = Math.max(0, Math.min(s.robot, s.robots.length - 1)); retire(s, id);
  s.routines = s.routines.map(mend).filter(r => r !== null).filter(r => fits(r, id)); s.offered = d.offered; if (!s.routines.length) s.routines = d.routines; s.current = Math.max(0, Math.min(s.current, s.routines.length - 1));
  if (!g.kinds.includes(s.kind)) s.kind = 'practice'; if (!g.levels.includes(s.level)) s.level = d.level; if (!g.levels.length) { s.quick = ''; s.autonAi = false; s.others = s.others.filter(o => o.does !== 'ai'); } return s;
}
/** Reads saved settings of any version. */
export const revive = (v: unknown): Store => {
  const from = v as Partial<Store> | null, id = GAMES.find(g => g.id === from?.game)?.id ?? 'override', old = from?.shelf && typeof from.shelf === 'object' ? from.shelf : {}, /* earlier versions had one set of field numbers for all games */ shelf = Object.fromEntries(Object.entries(old).map(([k, q]) => [k, q && typeof q === 'object' && !q.objects && from?.objects ? { ...q, objects: { ...from.objects } } : q])) as Store['shelf'];
  const s = reviveOverride(id === 'override' ? v : { ...from, ...sectionOf('override'), ...shelf.override }), kept: Store['shelf'] = {}; for (const g of GAMES) if (g.id !== 'override' && g.id !== id && shelf[g.id]) kept[g.id] = tidy(g.id, shelf[g.id]);
  s.game = 'override'; s.shelf = kept; if (id !== 'override') { s.shelf[id] = tidy(id, Object.fromEntries(KEEP.map(k => [k, from![k]]))); switchGame(s, id); } return s;
};
const reviveOverride = (v: unknown): Store => {
  const old = v as { robot?: unknown; robots?: unknown[] }, bots = (Array.isArray(old?.robots) ? old.robots : [old?.robot]).map(upgradeRobot).filter(r => r !== null);
  const s = fill(defaults(), v) as Store; s.robots = bots.length ? bots : defaults().robots; s.robot = typeof old?.robot === 'number' ? Math.max(0, Math.min(old.robot, s.robots.length - 1)) : 0; s.routines = s.routines.map(mend).filter(r => r !== null); if (!s.routines.length) s.routines = defaults().routines; const had = (v as Partial<Store>)?.offered; for (const b of teamBots()) if (Array.isArray(old?.robots) && !(Array.isArray(had) && had.includes(`robot: ${b.name}`)) && !s.robots.some(q => q.name === b.name)) s.robots.push(b); s.offered = [...OFFERED]; retire(s, 'override'); s.current = Math.max(0, Math.min(s.current, s.routines.length - 1));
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
  const g = s.game; if (s.useRoutine && s.control === 'builtin') return { start: forAlliance(s.routines[s.current], s.kind.startsWith('skills') ? 'red' : s.alliance).start, bad: null };
  const me = { start: s.start, config: myRobot(s), alliance: s.alliance }, bad = s.kind === 'h2h' && s.control === 'builtin' && (s.quick || (s.autonAi && !s.skipAuton)) ? cannotStart(me, g) : null;
  return { start: bad ? usualStart(me, s.quick ? [] : s.others.map(o => ({ start: o.start, config: s.robots.find(b => b.name === o.robot) ?? myRobot(s), alliance: o.alliance })), g) : s.start, bad };
}
/** The other robots that take part: those of the ready-made match, or the ones set up by hand. */
export function otherRobots(s: Store): Other[] {
  if (s.kind !== 'h2h' || !s.quick) return s.others; const { start } = myStart(s), foe: Alliance = s.alliance === 'red' ? 'blue' : 'red';
  const spot = (p: Pose, a: Alliance) => (a === 'red' ? p : turned(p, s.game)), free = (p: Pose) => Math.hypot(p.x - start.x, p.y - start.y) > 20, ai = (alliance: Alliance, p: Pose, k: number): Other => ({ alliance, robot: s.aiRobots[k] ?? '', does: 'ai', level: s.level, name: '', start: s.game === 'override' ? p : usualStart({ start: p, config: s.robots.find(b => b.name === s.aiRobots[k]) ?? computerBot(s.game), alliance }, [], s.game) /* robots of other sizes stand a little elsewhere */ });
  const spots: Pose[] = s.game === 'override' ? [{ x: -60, y: -6, heading: 90 }, { x: -6, y: -60, heading: 0 }] : gameOf(s.game).starts, one = ai(foe, spot(spots[0], foe), 1); if (s.quick === 'duel') return [one];
  return [ai(s.alliance, [...spots].reverse().map(p => spot(p, s.alliance)).find(free)!, 0), one, ai(foe, spot(spots[1], foe), 2)];
}
/** `variation` is for test series: small random placement errors, and nobody who plays differently every time. */
export function makeSetup(s: Store, codeId: string | null, variation = false): Setup {
  const a: Alliance = s.kind.startsWith('skills') ? 'red' : s.alliance, rt = s.useRoutine && s.control === 'builtin' ? forAlliance(s.routines[s.current], a) : null;
  const fair = s.kind.startsWith('skills') && !s.ownNumbers; // a run that can go on the leaderboard: the same field and errors for everybody
  const me: RobotSetup = { alliance: a, start: myStart(s).start, config: fair ? usualErrors(myRobot(s)) : myRobot(s), routine: rt, driver: 'human', code: s.control === 'code' ? codeId : null, autonAi: s.kind === 'h2h' && s.control === 'builtin' && s.autonAi && !s.skipAuton && !rt && !variation ? s.level : null };
  const others = s.kind.startsWith('skills') ? [] : otherRobots(s).filter(o => !variation || o.does !== 'ai').map((o): RobotSetup => {
    if (o.does === 'ai') return { alliance: o.alliance, start: o.start, config: s.robots.find(b => b.name === o.robot) ?? computerBot(s.game), driver: 'none', ai: o.level ?? s.level };
    const r = o.does === 'routine' ? s.routines.find(x => x.name === o.name) : null, d = o.does === 'drive' ? s.drives.find(x => x.name === o.name) : null, q = r ? forAlliance(r, o.alliance) : null;
    return { alliance: o.alliance, start: q ? q.start : d ? (d.alliance === o.alliance ? d.start : turned(d.start, s.game)) : o.start, config: s.robots.find(b => b.name === o.robot) ?? myRobot(s), routine: q, driver: d ? 'human' : 'none', replay: d?.frames };
  });
  return { ...(tagOf(s.game) && { game: s.game }), kind: s.kind, robots: [me, ...others], objects: fair ? { ...DEFAULT_OBJECTS } : s.objects, seed: s.seed, variation: variation ? s.vary : null, fieldCentric: true, antiTip: s.antiTip, practice: s.practice, bare: s.kind === 'practice' && s.bare, skipAuton: s.kind === 'h2h' && s.skipAuton && !rt && !variation };
}
/** Problems that would make a start impossible. */
export function setupProblem(u: Setup): string | null {
  for (const [i, r] of u.robots.entries()) { const bad = blocked(r.start, r.config, u.kind, u.bare, 0.012, u.game); if (bad) return `${i ? `Robot ${i + 1}` : 'Your robot'} starts inside ${bad} at ${+r.start.x.toFixed(1)}, ${+r.start.y.toFixed(1)}. Move its start position.`; }
  for (const r of u.robots) { const most = Math.max(63.5, 70.2 - Math.min(r.config.frame.lengthIn, r.config.frame.widthIn) / 2); if (Math.max(Math.abs(r.start.x), Math.abs(r.start.y)) > most) return `A robot starts inside the field wall. Keep start positions within ${+most.toFixed(1)} in of the centre.`; }
  for (let i = 0; i < u.robots.length; i++) for (let j = 0; j < i; j++) if (Math.hypot(u.robots[i].start.x - u.robots[j].start.x, u.robots[i].start.y - u.robots[j].start.y) < 13) return `Robots ${j + 1} and ${i + 1} start on top of each other. Move one of them.`;
  return null;
}
