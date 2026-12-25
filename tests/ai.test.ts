import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { Session as Match, type Entry } from '../src/core/session.ts';
import { LEVELS, type Level } from '../src/core/ai.ts';
import { COMPACT_ROBOT, DEFAULT_ROBOT, DRIFT_ROBOT, driveGroups, type RobotConfig } from '../src/core/robot.ts';
import { PRESETS } from '../src/core/presets.ts';
import { aiHand } from '../src/core/mechs.ts';
import { handOf } from '../src/core/hand.ts';
import { forAlliance, type Routine } from '../src/core/routine.ts';
import { sample } from '../src/ui/store.ts';
import { skillsScore, SKILLS_ROBOT } from '../src/ui/skills-score.ts';
import { pairSouth, pairWest } from '../src/ui/high-score.ts';
import { IN, QUADS, type Quadrant } from '../src/core/field.ts';
let mj: MainModule; beforeAll(async () => { mj = await load(); });
const open: Match[] = []; class Session extends Match { constructor(...a: ConstructorParameters<typeof Match>) { super(...a); open.push(this); } } afterEach(() => { for (const s of open.splice(0)) s.dispose(); }); // the physics engine has 2 GB for all of them
const bot = (ai: Level | null, alliance: 'red' | 'blue' = 'red', config = structuredClone(DEFAULT_ROBOT), x = -60, y = -6): Entry => ({ config, alliance, x: (alliance === 'red' ? x : -x) * IN, y: (alliance === 'red' ? y : -y) * IN, heading: alliance === 'red' ? 90 : 270, driver: 'none', ai });
/** Plays until a time on the match clock and returns the longest a robot sat still in the middle of a job. */
const play = (s: Session, seconds: number, each: () => void = () => {}) => {
  let still = 0, worst = 0; for (let t = 0; t < seconds; t += 0.01) { if (s.match.phase === 'pause') s.match.resume(); s.tick(); each(); const b = s.brains[0], r = s.sim.robots[0]; still = b && !/Wait|Park|Guard/.test(b.say) && b.say && r.speed < 0.05 && Math.abs(r.velocity[2]) < 0.3 ? still + 0.01 : 0; worst = Math.max(worst, still); } return worst;
};
const serious = (s: Session) => s.match.violations.filter(v => v.severity === 'major').map(v => v.rule + ' ' + v.text);
/** The last seconds of a match with chosen toggle colours and yellow halves. */
const closing = (level: Level, clock: number, colours: Record<Quadrant, 'R' | 'B'>, yellow: Record<Quadrant, number>, at?: [number, number], foe?: [number, number], rival: Level | null = null) => {
  const s = new Session(mj, { kind: 'h2h', seed: 1, entries: [bot(level, 'red', undefined, ...(at ?? [-60, -6])), bot(rival, 'blue', undefined, ...(foe ? [-foe[0], -foe[1]] as [number, number] : [-60, -6] as [number, number]))] }); s.match.skipAuton = true; s.match.start(); s.match.clock = clock;
  for (const q of QUADS) { const home = q === 'W' || q === 'S' ? 'R' : 'B'; s.sim.data.qpos[s.sim.toggles[q].q] = colours[q] === home ? (2 * Math.PI) / 3 : (4 * Math.PI) / 3; } s.sim.tick(); for (const b of s.brains) if (b) (b as unknown as { yellow: (q: Quadrant) => number }).yellow = q => yellow[q]; for (const q of QUADS) expect(s.sim.toggleColor(q)).toBe(colours[q]); return s;
};

describe('computer players', () => {
  it('come in four levels, easiest first', () => expect(LEVELS.map(l => l.id)).toEqual(['easy', 'medium', 'hard', 'extreme']));
  it('extreme keeps to its side in autonomous, scores well and does not get stuck', () => {
    const s = new Session(mj, { kind: 'h2h', seed: 3, entries: [bot('extreme')] }); s.match.start(); let over = -9;
    const worst = play(s, 60, () => { if (s.match.phase === 'auton') { const [x, y] = s.sim.robots[0].pos; over = Math.max(over, x + y); } });
    expect(over).toBeLessThan(0); expect(s.match.score().red).toBeGreaterThanOrEqual(40); expect(worst).toBeLessThan(3); expect(serious(s)).toEqual([]);
  }, 90_000);
  it('also drives a tank with a lift', () => {
    const c = structuredClone(DEFAULT_ROBOT); c.drive.preset = 'tank6'; c.drive.groups = driveGroups('tank6'); const s = new Session(mj, { kind: 'h2h', seed: 1, entries: [bot('extreme', 'red', c)] }); s.match.start(); const worst = play(s, 50);
    expect(s.match.score().red).toBeGreaterThanOrEqual(35); expect(worst).toBeLessThan(3); expect(serious(s)).toEqual([]);
  }, 90_000);
  for (const level of ['hard', 'extreme'] as const) {
    it(`${level} turns the toggle that is worth the most`, () => {
      const s = closing(level, 9, { W: 'B', S: 'B', E: 'B', N: 'B' }, { W: 0, S: 1, E: 0, N: 5 }); play(s, 8.8); expect(s.sim.toggleColor('N')).toBe('R'); expect(s.sim.toggleColor('W')).toBe('B');
    }, 30_000);
    it(`${level} does not give up a toggle it has won, though a rival goes for it`, () => {
      const s = closing(level, 12, { W: 'R', S: 'R', E: 'R', N: 'R' }, { W: 5, S: 0, E: 0, N: 0 }, [-60, -6], [-20, 20], 'extreme'); play(s, 12.5); expect(s.sim.toggleColor('W')).toBe('R');
    }, 30_000);
    it(`${level} parks when no toggle matters`, () => { const s = closing(level, 8, { W: 'B', S: 'B', E: 'B', N: 'B' }, { W: 0, S: 0, E: 0, N: 0 }); play(s, 9); expect(s.match.snapshot().midfield.red).toBe(1); }, 30_000);
  }
  for (const at of [[-60, -6], [-52, 2], [-40, 14]]) it(`holds its toggle at the buzzer without touching it, from ${at}`, () => {
    const s = closing('extreme', 4, { W: 'R', S: 'B', E: 'B', N: 'B' }, { W: 5, S: 0, E: 0, N: 0 }, at as [number, number]); play(s, 12); expect(s.match.phase).toBe('done'); expect(s.match.snapshot().toggles.W).toBe('R');
  }, 30_000);
  it('shakes off a piece that lies on its back', () => {
    const s = closing('extreme', 40, { W: 'R', S: 'R', E: 'R', N: 'R' }, { W: 0, S: 0, E: 0, N: 0 }, [-30, -20]), r = s.sim.robots[0], P = (s.brains[0] as unknown as { pilot: { rider(): boolean } }).pilot; play(s, 1); expect(P.rider()).toBe(false);
    s.sim.place(s.sim.pins[10], [r.pos[0], r.pos[1], 0.35]); let rode = 0; play(s, 8, () => { if (P.rider()) rode += 0.01; }); expect(rode).toBeGreaterThan(0.05); expect(P.rider()).toBe(false); expect(serious(s)).toEqual([]);
  }, 30_000);
  it('easy and medium do not stand around when there is nothing left to score', () => {
    const s = new Session(mj, { kind: 'h2h', seed: 2, entries: [bot('medium'), bot('easy', 'blue'), bot('medium', 'red', undefined, -6, -60), bot('easy', 'blue', undefined, -6, -60)] }); s.match.skipAuton = true; s.match.start(); const idle = [0, 0, 0, 0]; play(s, 105, () => s.brains.forEach((b, i) => { if (/^Waiting/.test(b!.say)) idle[i] += 0.01; })); expect(Math.max(...idle)).toBeLessThan(5);
  }, 180_000);
  it('gives way before a pin is counted out', () => {
    const s = closing('extreme', 40, { W: 'R', S: 'R', E: 'R', N: 'R' }, { W: 0, S: 0, E: 0, N: 0 }, [-8, -40], [-8, -60]); const b = s.brains[0] as unknown as { pinned: unknown; count: number }; s.tick(); b.pinned = s.sim.robots[1]; b.count = 2.1; s.tick(); expect(s.brains[0]!.say).toBe('Giving way'); play(s, 2.5);
    const [a, f] = s.sim.robots.map(r => r.pos); expect(Math.hypot(a[0] - f[0], a[1] - f[1])).toBeGreaterThan(24 * IN);
  }, 30_000);
  it('partners share out toggles, goals and loaders', () => {
    const s = new Session(mj, { kind: 'h2h', seed: 2, entries: [bot('extreme'), bot('extreme', 'red', undefined, -6, -60)] }); s.match.start(); const job = (i: number) => (s.brains[i] as unknown as { job: { claims: string[] } | null }).job?.claims ?? []; let clash = 0;
    play(s, 30, () => { if (job(0).some(c => job(1).includes(c))) clash++; }); expect(clash).toBe(0);
  }, 90_000);
  const auton = (entries: Entry[], each: (s: Session) => void = () => {}, seed = 1) => { const s = new Session(mj, { kind: 'h2h', seed, jitter: 0.002, poseJitter: { inches: 0.3, deg: 1 }, entries }); s.match.start(); while (s.match.phase === 'auton') { s.tick(); each(s); } return s; };
  const with_ = (drive: string) => { const c = structuredClone(DEFAULT_ROBOT); c.drive.preset = drive as RobotConfig['drive']['preset']; c.drive.groups = driveGroups(drive as RobotConfig['drive']['preset']); return c; }, preset = (id: string) => PRESETS.find(p => p.id === id)!.make();
  for (const [name, make, least] of [['an X-drive', () => with_('x'), 70], ['mecanum wheels', () => with_('mecanum'), 70], ['a six-wheel tank', () => with_('tank6'), 55], ['side rollers', () => preset('rollers'), 65], ['a flipper', () => preset('flipper'), 70]] as [string, () => RobotConfig, number][]) for (const side of ['red', 'blue'] as const) it(`two extreme partners with ${name} win their autonomous as ${side}, each in its own quadrant`, () => {
    let over = -9; const s = auton([bot('extreme', side, make()), bot('extreme', side, make(), -6, -60)], q => { for (const r of q.sim.robots) over = Math.max(over, (side === 'red' ? 1 : -1) * (r.pos[0] + r.pos[1])); });
    expect(s.match.score()[side]).toBeGreaterThanOrEqual(least); expect(s.match.awp[side]).toBe(true); expect(over).toBeLessThan(0); expect(s.match.violations).toEqual([]);
  }, 90_000);
  for (const [name, make, least] of [['drift tanks', () => with_('tank4'), 55], ['forks on omni wheels', () => preset('fork'), 45], ['top intakes', () => preset('top'), 50]] as [string, () => RobotConfig, number][]) for (const side of ['red', 'blue'] as const) it(`two extreme partners with ${name} score as ${side} and never touch`, () => {
    let near = 9; const s = auton([bot('extreme', side, make()), bot('extreme', side, make(), -6, -60)], q => { const [a, b] = q.sim.robots; near = Math.min(near, Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1])); });
    expect(s.match.score()[side]).toBeGreaterThanOrEqual(least); expect(near / IN).toBeGreaterThan(15); expect(serious(s)).toEqual([]);
  }, 90_000);
  for (const r of sample.filter(q => q.steps.length)) for (const side of (r.name === skillsScore.name ? ['red'] as const : ['red', 'blue'] as const)) it(`a partner fits its autonomous around "${r.name}" as ${side}`, () => {
    const mine: Routine = side === 'red' ? r : forAlliance(r, 'blue'), config = r.name === skillsScore.name ? SKILLS_ROBOT : r.name === pairWest.name || r.name === pairSouth.name ? COMPACT_ROBOT : r.steps.some(q => q.t === 'path' && q.mode === 'swing') ? DRIFT_ROBOT : DEFAULT_ROBOT, me: Entry = { ...bot(null, side, structuredClone(config)), driver: 'human', routine: mine, x: mine.start.x * IN, y: mine.start.y * IN, heading: mine.start.heading };
    // A partner does not start on top of the routine's robot. Use the other corner when it would.
    const sign = side === 'red' ? 1 : -1, starts = [[-6, -60], [-60, -6], [-60, -60]], [px, py] = starts.find(([x, y]) => Math.hypot(x * sign - mine.start.x, y * sign - mine.start.y) > 12) ?? starts[0]; let near = 9;
    const s = auton([me, bot('extreme', side, undefined, px, py)], q => { const [a, b] = q.sim.robots; near = Math.min(near, Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1])); }); expect(near / IN).toBeGreaterThan(17); expect(s.match.score()[side]).toBeGreaterThanOrEqual(40); expect(s.match.violations).toEqual([]);
  }, 90_000);
  it('an intake over a load lifts the cup and its pin together', () => {
    const got = new Set<string>(); auton([bot('extreme', 'red', preset('top')), bot('extreme', 'red', preset('top'), -6, -60)], q => { for (const b of q.brains) if (b) { const h = b.board.held(b.r); if (h.cup !== null && h.pin !== null) got.add('cup' + h.cup); } }); expect([...got].sort()).toEqual(['cup38', 'cup39']);
  }, 90_000);
  it('leaves a partner alone who stands still in autonomous', () => { let near = 9; const s = auton([{ ...bot(null), driver: 'human' }, bot('extreme', 'red', undefined, -6, -60)], q => { const [a, b] = q.sim.robots; near = Math.min(near, Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1])); }); expect(near / IN).toBeGreaterThan(17); expect(s.match.score().red).toBeGreaterThanOrEqual(25); }, 90_000);
  it('hardly ever wait in a 2 v 2', () => {
    const s = new Session(mj, { kind: 'h2h', seed: 4, entries: [bot('extreme'), bot('extreme', 'red', undefined, -6, -60), bot('extreme', 'blue'), bot('extreme', 'blue', undefined, -6, -60)] }); s.match.start(); const idle = [0, 0, 0, 0]; play(s, 105, () => { if (s.match.phase === 'driver') s.brains.forEach((b, i) => { if (/^Waiting/.test(b!.say)) idle[i] += 0.01; }); });
    expect(Math.max(...idle)).toBeLessThan(8); expect(serious(s)).toEqual([]);
  }, 180_000);
  it('says which robots it can pick up pieces with', () => { for (const p of PRESETS) { const c = p.make(), s = new Session(mj, { kind: 'h2h', seed: 1, entries: [bot(null, 'red', c)] }); expect([p.id, aiHand(c)]).toEqual([p.id, handOf(s.sim.robots[0]).kind !== null]); } }, 60_000);
});
