// Saving in the profile, and which list a run belongs to.
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROBOT, DRIFT_ROBOT } from '../src/core/robot.ts';
import { GAMES, gameOf } from '../src/games/index.ts';
import { numberOf } from '../src/games/numbers.ts';
import { DEFAULT_OBJECTS, type ObjectProps } from '../src/core/model.ts';
import { apply, both, canon, decide, pack, settled, sum } from '../src/ui/sync.ts';
import { classesOf, notSent } from '../src/ui/leaderboard.ts';
import { nth } from '../src/ui/account.ts';
import { defaults, makeSetup, revive, sectionOf, switchGame } from '../src/ui/store.ts';
import { LIMITS, PASSWORD, passKey } from '../cloud/src/rules.ts';

const same = (a: unknown, b: unknown) => canon(a) === canon(b);
describe('saving in the profile', () => {
  it('comes back the same through the server and the check of saved settings', () => {
    for (const g of GAMES) { const s = defaults(); switchGame(s, g.id); const there = JSON.parse(JSON.stringify(settled(s))); expect(same(pack(apply(revive(defaults()), there)), there), g.id).toBe(true); }
    const n = JSON.stringify(settled(defaults())).length; expect(n).toBeLessThan(LIMITS.save / 2);
  });
  it('leaves out what is not for others, and brings what was made', () => {
    const a = defaults(); a.project = '/Users/somebody/secret'; a.robots[0].name = 'Mine'; a.routines.push({ name: 'Long way', start: { x: -60, y: -6, heading: 90 }, steps: [{ t: 'wait', s: 1 } as never] }); expect(JSON.stringify(pack(a))).not.toContain('secret');
    const b = defaults(); switchGame(b, 'pushback'); b.project = 'here'; const c = apply(b, JSON.parse(JSON.stringify(pack(a)))); expect(c.game).toBe('pushback'); expect(c.project).toBe('here'); switchGame(c, 'override'); expect(c.robots[0].name).toBe('Mine'); expect(c.routines.some(r => r.name === 'Long way')).toBe(true);
  });
  it('keeps the chosen robot chosen when the order is another one', () => { const a = defaults(), b = defaults(); b.robot = 1; const name = b.robots[1].name; a.robots.reverse(); const c = apply(b, pack(a)); expect(c.robots[c.robot].name).toBe(name); });
  it('does not take nonsense', () => { for (const v of [null, 5, {}, { games: 3 }]) expect(() => apply(defaults(), v as never)).toThrow(); const c = apply(defaults(), { v: 1, games: { override: { robots: [null, 4], routines: 'x' } } } as never); expect(c.robots.length).toBeGreaterThan(0); expect(c.routines.length).toBeGreaterThan(0);
    const bad = { robots: [{ name: 'x' }, {}], routines: [null, { name: 3 }, { name: 'y', steps: 'no' }], drives: [5, { name: 'd' }, { name: 'e', alliance: 'red', start: { x: 0, y: 0, heading: 0 }, frames: [['a']] }, { name: 'ok', alliance: 'red', start: { x: 0, y: 0, heading: 0 }, frames: [[0, 1]] }], offered: [1, {}] }, d = apply(defaults(), { v: 1, games: { override: bad, pushback: bad }, controls: 'x' } as never); expect(d.drives.map(x => x.name)).toEqual(['ok']); expect(() => makeSetup(d, null)).not.toThrow(); expect(() => pack(d)).not.toThrow(); });
  it('puts both versions together without losing or doubling anything', () => {
    const a = pack(defaults()), b = structuredClone(a); a.games.override!.robots[0].massKg += 1; b.games.override!.robots[0].massKg += 2; b.games.pushback!.routines.push({ ...sectionOf('pushback').routines[0], name: 'Other' });
    const c = both(a, b), l = c.games.override!.robots; expect(l.length).toBe(a.games.override!.robots.length + 1); expect(l[0].massKg).toBe(a.games.override!.robots[0].massKg); expect(l.at(-1)!.name).toBe(`${l[0].name} 2`); expect(l.at(-1)!.massKg).toBe(b.games.override!.robots[0].massKg); expect(c.games.pushback!.routines.at(-1)!.name).toBe('Other');
  });
  it('asks only when both sides changed', () => {
    expect(decide('a', null, '', 'f')).toBe('push'); expect(decide('a', 'a', '', 'f')).toBe('same'); expect(decide('a', 'b', 'a', 'f')).toBe('pull'); expect(decide('a', 'b', 'b', 'f')).toBe('push'); expect(decide('f', 'b', '', 'f')).toBe('pull'); expect(decide('a', 'f', '', 'f')).toBe('push'); expect(decide('a', 'b', '', 'f')).toBe('ask'); expect(decide('a', 'b', 'c', 'f')).toBe('ask');
    expect(sum(canon({ a: 1, b: [2] }))).toBe(sum(canon({ b: [2], a: 1 }))); expect(sum('ab')).not.toBe(sum('ba'));
  });
});
describe('leaderboards', () => {
  it('puts drift tanks on both lists and others on one', () => { expect(classesOf(DRIFT_ROBOT)).toEqual(['open', 'drift']); expect(classesOf({ ...DRIFT_ROBOT, sensors: [] })).toEqual(['open', 'drift']); expect(classesOf(DEFAULT_ROBOT)).toEqual(['open']); });
  it('keeps slow driving and changed field numbers off the lists', () => {
    const s = defaults(); s.kind = 'skills-driver'; const u = makeSetup(s, null); expect(notSent(u, false)).toBeNull(); expect(notSent(u, true)).toMatch(/slow motion/); expect(notSent({ ...u, kind: 'skills-auton' }, true)).toBeNull();
    const k = Object.keys(u.objects)[0]; expect(notSent({ ...u, objects: { ...u.objects, [k]: 99 } }, false)).toMatch(/field numbers/);
  });
  it.each(['override', 'pushback', 'highstakes'] as const)('gives every Skills run in %s the standard numbers, unless somebody wants their own', game => {
    const s = defaults(); switchGame(s, game); const G = gameOf(game), n = G.numbers[0], me = s.robots[s.robot]; for (const kind of ['skills-driver', 'skills-auton'] as const) {
      s.kind = kind; s.ownNumbers = false; s.objects = { ...DEFAULT_OBJECTS, [n.key]: n.def * 2 }; me.noise = { ...DEFAULT_ROBOT.noise, sensors: 0 }; const fair = makeSetup(s, null); expect(notSent(fair, false)).toBeNull(); expect(numberOf(fair.objects, n)).toBe(n.def); expect(fair.robots[0].config.noise).toEqual(DEFAULT_ROBOT.noise); expect(me.noise.sensors).toBe(0);
      s.ownNumbers = true; const own = makeSetup(s, null); expect(numberOf(own.objects, n)).toBe(n.def * 2); expect(notSent(own, false)).toMatch(/field numbers/); s.objects = { ...DEFAULT_OBJECTS }; expect(notSent(makeSetup(s, null), false)).toMatch(/sensor error/);
    }
    s.ownNumbers = false; s.kind = 'practice'; s.objects = { ...DEFAULT_OBJECTS, [n.key]: n.def * 2 }; expect(numberOf(makeSetup(s, null).objects, n)).toBe(n.def * 2); expect(makeSetup(s, null).robots[0].config.noise.sensors).toBe(0);
  });
  it('offers only numbers that change something in that game, and each of them does', () => {
    for (const G of GAMES) { const robots = [{ config: G.robots[0] ?? DEFAULT_ROBOT, alliance: 'red' as const, x: -1.2, y: 0.3, heading: 0 }], xml = (o: ObjectProps) => G.xml('h2h', robots, o, false), usual = xml(DEFAULT_OBJECTS);
      for (const n of G.numbers) { expect(xml({ ...DEFAULT_OBJECTS, [n.key]: n.def })).toBe(usual); if (n.key !== 'toggleDetent') expect(xml({ ...DEFAULT_OBJECTS, [n.key]: n.def * 1.5 })).not.toBe(usual); expect(n.def * n.per).toBeGreaterThan(n.lo); expect(n.def * n.per).toBeLessThan(n.hi); }
      if (G.id !== 'override') expect(G.numbers.map(n => n.key)).not.toContain('pinKg'); }
  });
  it('keeps the field numbers of each game apart, and those of earlier versions', () => {
    const s = defaults(); s.objects.pinKg = 0.09; switchGame(s, 'pushback'); expect(s.objects).toEqual(DEFAULT_OBJECTS); s.objects.blockKg = 0.05; const back = revive(JSON.parse(JSON.stringify(s))); expect(back.objects.blockKg).toBe(0.05); switchGame(back, 'override'); expect(back.objects.pinKg).toBe(0.09); expect(back.objects.blockKg).toBeUndefined();
    const old = JSON.parse(JSON.stringify(s)); old.objects = { ...DEFAULT_OBJECTS, pinKg: 0.08 }; delete old.shelf.override.objects; const was = revive(old); switchGame(was, 'override'); expect(was.objects.pinKg).toBe(0.08);
  });
  it('counts places in English', () => expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(nth)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st', '111th']));
});

describe('the password key', () => {
  it('is 64 lowercase hex characters for the password and the nickname', async () => {
    const a = await passKey('abcd1234', 'Ada');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await passKey('abcd1234', 'Ada')).toBe(a);
    expect(await passKey('abcd1234', 'ada')).toBe(a); // the nickname is normalized its way
    expect(await passKey('abcd1234', 'Ada Lovelace')).not.toBe(a);
    expect(await passKey('Abcd1234', 'Ada')).not.toBe(a);
  });
  it('normalizes the password, so how it looks does not matter', async () => {
    expect(await passKey('cafe\u0301', 'Ada')).toBe(await passKey('café', 'Ada'));
    expect(await passKey('\u2163', 'Ada')).toBe(await passKey('IV', 'Ada')); // NFKC turns Ⅳ into IV
  });
  it('needs at least eight characters', () => expect(PASSWORD.least).toBe(8));
});
