import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { Session as Match, type Entry } from '../src/core/session.ts';
import { LEVELS, type Level } from '../src/core/ai.ts';
import { COMPACT_ROBOT, DEFAULT_ROBOT, DRIFT_ROBOT, driveGroups, type RobotConfig } from '../src/core/robot.ts';
import { PRESETS } from './mech-robots.ts';
import { TEAM_BOTS } from '../src/core/teambots.ts';
import { aiHand, aiProblem } from '../src/core/mechs.ts';
import { handOf } from '../src/core/hand.ts';
import { forAlliance, type Routine } from '../src/core/routine.ts';
import { sample } from './author.ts';
import { driftSkillsScore, skillsScore, SKILLS_DRIFT_ROBOT, SKILLS_ROBOT } from '../src/ui/skills-score.ts';
import { pairSouth, pairWest } from '../src/ui/high-score.ts';
import { GOALS, IN, QUADS, type Quadrant } from '../src/core/field.ts';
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
  for (const from of ['the field', 'its loader']) it(`puts an empty cup from ${from} over an opponent half on a neutral goal`, () => {
    const s = closing('extreme', 60, { W: 'R', S: 'R', E: 'R', N: 'R' }, { W: 0, S: 0, E: 0, N: 0 }), theirs = s.sim.pins.findIndex(p => p.top === 'B' || p.bottom === 'B'), pin = s.sim.pins[theirs], goals = GOALS.filter(g => g.color === 'black' && g.quad !== 'M'), goal = goals.sort((a, b) => Math.hypot(a.x + 1.5, a.y + 0.15) - Math.hypot(b.x + 1.5, b.y + 0.15))[0];
    s.match.loads.red.pins.length = 0; const spare = s.match.loads.red.cups.length; s.sim.place(pin, [goal.x, goal.y, goal.h + 0.004], [0, 0, pin.top === 'B' ? 1 : -1]);
    const near = (o: Parameters<typeof s.sim.state>[0]) => { const { p } = s.sim.state(o); return Math.max(Math.abs(p[0]), Math.abs(p[1])) < 1.79; }; let n = 0;
    for (const [i, p] of s.sim.pins.entries()) if (i !== theirs && near(p)) { s.sim.place(p, [0.85 + (n % 5) * 0.19, 0.85 + Math.floor(n / 5) * 0.1, 0.05], [1, 0, 0]); n++; } // lying in the far corner: nothing else to stack
    if (from === 'its loader') for (const c of s.sim.cups) if (near(c)) s.sim.place(c, s.sim.state(c).p as [number, number, number], [0, 0, 1]); // the wrong way round
    const said = new Set<string>(); play(s, 25, () => said.add(s.brains[0]!.say)); expect([...said].some(t => /^Getting a cup to cover/.test(t))).toBe(true); expect([...said].some(t => /^Cupping/.test(t))).toBe(true);
    if (from === 'its loader') expect(s.match.loads.red.cups.length).toBeLessThan(spare); else expect(s.match.loads.red.cups.length).toBe(spare); expect(s.sim.cups.some(c => { const { p, axis } = s.sim.state(c); return Math.hypot(p[0] - goal.x, p[1] - goal.y) < 0.03 && p[2] > goal.h && axis[2] < 0; })).toBe(true); expect(serious(s)).toEqual([]);
  }, 60_000);
  it.each(['medium', 'hard', 'extreme'] as const)('cups a yellow half behind a toggle of the rivals: %s', level => {
    const s = closing(level, 60, { W: 'B', S: 'B', E: 'B', N: 'B' }, { W: 0, S: 0, E: 0, N: 0 }), goal = GOALS[8], one = s.sim.pins.findIndex(p => p.top === 'Y' || p.bottom === 'Y'), pin = s.sim.pins[one]; s.sim.place(pin, [goal.x, goal.y, goal.h + 0.004], [0, 0, pin.top === 'Y' ? 1 : -1]); s.tick();
    const b = s.brains[0] as unknown as { hides(i: number, g: typeof goal): number; blocks(g: typeof goal): number; cover(g: number): number | null }; expect(b.hides(one, goal)).toBeGreaterThan(0); expect(b.blocks(goal)).toBeGreaterThan(0); expect(b.cover(8)).toBeCloseTo(b.hides(one, goal) + b.blocks(goal), 5);
    s.match.loads.blue.cups.length = 0; expect(b.blocks(goal)).toBe(0); expect(b.blocks(GOALS[1])).toBe(0); s.sim.toggleColor = () => 'R'; expect(b.hides(one, goal)).toBeLessThanOrEqual(0);
  });
  it('shakes off a piece that lies on its back', () => {
    const s = closing('extreme', 40, { W: 'R', S: 'R', E: 'R', N: 'R' }, { W: 0, S: 0, E: 0, N: 0 }, [-30, -20]), r = s.sim.robots[0], P = (s.brains[0] as unknown as { pilot: { rider(): boolean } }).pilot; play(s, 1); expect(P.rider()).toBe(false);
    s.sim.place(s.sim.pins[10], [r.pos[0], r.pos[1], 0.35]); let rode = 0; play(s, 8, () => { if (P.rider()) rode += 0.01; }); expect(rode).toBeGreaterThan(0.05); expect(P.rider()).toBe(false); expect(serious(s)).toEqual([]);
  }, 30_000);
  it('easy and medium do not stand around when there is nothing left to score', () => {
    const s = new Session(mj, { kind: 'h2h', seed: 2, entries: [bot('medium'), bot('easy', 'blue'), bot('medium', 'red', undefined, -6, -60), bot('easy', 'blue', undefined, -6, -60)] }); s.match.skipAuton = true; s.match.start(); const idle = [0, 0, 0, 0]; play(s, 105, () => s.brains.forEach((b, i) => { if (/^Waiting/.test(b!.say)) idle[i] += 0.01; })); expect(Math.max(...idle)).toBeLessThan(5);
  }, 180_000);
  it('takes back a toggle that a rival stands in front of', () => {
    const s = closing('extreme', 24, { W: 'B', S: 'R', E: 'R', N: 'R' }, { W: 6, S: 0, E: 0, N: 0 }, [-8, -40], [57, 0]); let at = 99; play(s, 12, () => { if (s.sim.toggleColor('W') === 'R') at = Math.min(at, 24 - s.match.clock); }); expect(at).toBeLessThan(10); expect(serious(s)).toEqual([]);
  }, 60_000);
  it('slips away from a rival that presses it against the wall', () => {
    const s = new Session(mj, { kind: 'h2h', seed: 1, skipAuton: true, entries: [bot('extreme', 'red', undefined, -60, -6), { ...bot(null, 'blue', undefined, 36, 6), driver: 'human' }] }); s.match.start(); let free = 99, held = 0;
    for (let t = 0; t < 6; t += 0.01) { s.pads[1] = { axes: [0, 127, 0, 0], buttons: 0 }; s.tick(); const [p, q] = s.sim.robots.map(r => r.pos); const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < 0.5) held = t; else if (held > 0 && d > 0.55 && p[1] > q[1] + 0.4) free = Math.min(free, t); } expect(held).toBeGreaterThan(0.5); expect(free).toBeLessThan(3.5);
  }, 60_000);
  it('counts less on yellow halves once a rival keeps taking its toggles', () => {
    const s = closing('extreme', 70, { W: 'R', S: 'R', E: 'B', N: 'B' }, { W: 2, S: 2, E: 2, N: 2 }), b = s.brains[0] as unknown as { owner: (g: (typeof GOALS)[number]) => number; lost: Map<Quadrant, number> }, g = GOALS.find(q => q.quad === 'W')!; const calm = b.owner(g); b.lost.set('S', 1); const once = b.owner(g); b.lost.set('W', 2); expect(calm).toBeGreaterThan(once); expect(once).toBeGreaterThan(b.owner(g)); expect(b.owner(g)).toBeLessThan(0);
  });
  for (const [level, base, cup] of [['extreme', [0, -1.2, 0.0568, 0.8166, -0.1703, -0.0802, 0.5457], [0.0522, -1.1755, 0.0425, 0.4904, -0.1123, 0.6908, 0.5193]], ['medium', [0, -1.2, 0.0413, 0.7723, -0.1293, -0.1027, 0.6134], [0.0745, -1.3034, 0.04, 0.1245, 0.1188, 0.6968, 0.6964]]] as const)
    it(`${level} hops free when a cup lies under its frame and no wheel holds the floor`, () => { // both came up in matches, and cost 40 s there
      const s = new Session(mj, { kind: 'h2h', seed: 1, skipAuton: true, entries: [bot(level)] }); s.match.start(); for (let i = 0; i < 20; i++) s.tick(); const r = s.sim.robots[0], d = s.sim.data; d.qpos.set(base, r.q); d.qpos.set(cup, s.sim.cups[0].q); d.qvel.fill(0);
      const loose = () => r.normal.filter(n => n > 5).length < 3 && r.mat[8] < 0.975; let t = 0; for (; t < 0.4; t += 0.01) s.tick(); expect(loose()).toBe(true); for (; t < 15 && (loose() || r.mat[8] < 0.985); t += 0.01) s.tick(); expect(t).toBeLessThan(13); expect(r.tipped).toBe(false);
    }, 60_000);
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
  for (const r of sample.filter(q => q.steps.length)) for (const side of (r.name === skillsScore.name || r.name === driftSkillsScore.name ? ['red'] as const : ['red', 'blue'] as const)) it(`a partner fits its autonomous around "${r.name}" as ${side}`, () => {
    const mine: Routine = side === 'red' ? r : forAlliance(r, 'blue'), config = r.name === skillsScore.name ? SKILLS_ROBOT : r.name === driftSkillsScore.name ? SKILLS_DRIFT_ROBOT : r.name === pairWest.name || r.name === pairSouth.name ? COMPACT_ROBOT : r.steps.some(q => q.t === 'path' && q.mode === 'swing') ? DRIFT_ROBOT : DEFAULT_ROBOT, me: Entry = { ...bot(null, side, structuredClone(config)), driver: 'human', routine: mine, x: mine.start.x * IN, y: mine.start.y * IN, heading: mine.start.heading };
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
  it('says what a floor intake does without a claw, and that a fork needs rollers to feed it', () => {
    const through = TEAM_BOTS.find(b => b.id === '474g')!.make(); through.claw.on = false; through.wrist.on = false;
    expect(aiProblem(through)).toMatch(/floor intake takes pieces in and stands them up at the front, but with no claw or other holder the computer cannot carry them to a goal/);
    const fork = PRESETS.find(p => p.id === 'fork')!.make(); fork.mechs = fork.mechs!.filter(m => m.type === 'fork');
    expect(aiProblem(fork)).toMatch(/a fork cannot reach a piece by itself/);
  });
  it('a floor-intake robot stacks in a computer-driven autonomous and keeps to its side', () => {
    let over = -9; const s = auton([bot('extreme', 'red', TEAM_BOTS.find(b => b.id === '474g')!.make())], q => { const [x, y] = q.sim.robots[0].pos; over = Math.max(over, x + y); });
    expect(s.brains[0]!.done.grabs).toBeGreaterThanOrEqual(1); expect(s.brains[0]!.done.places).toBeGreaterThanOrEqual(2); expect(over).toBeLessThan(0); expect(s.match.violations).toEqual([]);
  }, 60_000);
  it('backs over a standing piece with its floor intake when the claw is not an option', () => {
    const s = new Session(mj, { kind: 'h2h', seed: 1, skipAuton: true, entries: [bot('medium', 'red', TEAM_BOTS.find(b => b.id === '474g')!.make())] });
    s.match.start(); s.match.loads.red.pins.length = 0; s.match.loads.red.cups.length = 0;
    const b = s.brains[0] as unknown as { avoid: Map<string, { until: number; n: number }> };
    const i = s.sim.pins.findIndex(p => p.top === 'R'); s.sim.place(s.sim.pins[i], [-0.9, -0.9, 0.0835], [0, 0, 1]); s.sim.refresh();
    b.avoid.set('grabpin' + i, { until: 1e9, n: 1 }); // as if the claw had no room to stand there
    for (const u of s.board.read().units) if (u.pin !== i) b.avoid.set('grab' + u.id, { until: 1e9, n: 1 }); // nothing else worth fetching
    for (const u of s.board.read().empties) b.avoid.set('grab' + u.id, { until: 1e9, n: 1 });
    s.tick(); let said = false; for (let t = 0; t < 2000 && s.board.held(s.sim.robots[0]).pin !== i; t++) { s.tick(); if (/^Taking a standing/.test(s.brains[0]!.say)) said = true; }
    expect(said).toBe(true); expect(s.board.held(s.sim.robots[0]).pin).toBe(i);
    for (let t = 0; t < 2000 && !s.board.read().stacks.some(st => st.items.some(q => q.kind === 'pin' && q.i === i)); t++) s.tick();
    expect(s.board.read().stacks.some(st => st.items.some(q => q.kind === 'pin' && q.i === i))).toBe(true); expect(serious(s)).toEqual([]);
  }, 90_000);
});
