import { expect, test } from 'vitest';
import { next, pair, type Waiting } from '../src/match.ts';
import { gain, household, nameKey, nameProblem } from '../src/rules.ts';

const w = (id: string, o: Partial<Waiting> = {}): Waiting => ({ id, player: id, v: 1, code: id.repeat(5).toUpperCase(), size: 1, free: 1, people: 1, rating: 1000, place: 'NA', since: 0, not: [], ...o });
const who = (l: { go: Waiting; to: Waiting }[]) => l.map(p => `${p.go.id}>${p.to.id}`).sort();
test('the later one moves to the earlier one', () => expect(who(pair([w('b', { since: 5 }), w('a')], 10))).toEqual(['b>a']));
test('similar ratings first', () => expect(who(pair([w('a', { rating: 1000 }), w('b', { rating: 1100, since: 1 }), w('c', { rating: 1010, since: 2 }), w('d', { rating: 1110, since: 3 })], 10))).toEqual(['c>a', 'd>b']));
test('a large difference has to wait, and `next` knows how long', () => { const l = [w('a'), w('b', { rating: 1420, since: 1000 })], t = next(l)!; expect(t).toBe(10000); expect(pair(l, t - 1)).toEqual([]); expect(pair(l, t)).toHaveLength(1); });
test('another continent costs 200 points', () => { const l = [w('a'), w('b', { place: 'EU' })]; expect(pair(l, 1000)).toEqual([]); expect(pair(l, 2700)).toHaveLength(1); });
test('2 v 2 fills the fuller room', () => expect(who(pair([w('a', { size: 2, free: 3 }), w('b', { size: 2, people: 3, free: 1, since: 5 }), w('c', { size: 2, free: 3, since: 9 })], 10))[0]).toMatch(/>b$/));
test('never: another version or size, a full room, a refused room, the own other tab', () => { for (const o of [{ v: 2 }, { size: 2 }, { free: 0 }, { player: 'b' }]) expect(next([w('a', o), w('b', { since: 1 })])).toBeNull(); expect(next([w('a'), w('b', { since: 1, not: ['AAAAA'] })])).toBeNull(); });
test('two without a profile may meet', () => expect(pair([w('a', { player: null }), w('b', { player: null, since: 1 })], 5)).toHaveLength(1));
test('equal times do not send both to each other', () => expect(pair([w('a'), w('b')], 5)).toHaveLength(1));
test('nobody is used twice, among many', () => { const l = Array.from({ length: 301 }, (_, i) => w(`p${i}`, { since: i, rating: 800 + (i * 37) % 400 })), o = pair(l, 1e6), ids = o.flatMap(p => [p.go.id, p.to.id]); expect(o).toHaveLength(150); expect(new Set(ids).size).toBe(300); });

test('fine nicknames', () => { for (const n of ['Grape', 'Draper', 'Therapist', 'Scunthorpe', 'Dickens', 'Peacock', 'Hancock', 'Badminton', 'Ashkenazi', 'Shitake Bot', 'Moby 24', 'abc', '229V Owls', 'a-b_c d', 'Cocktail', '1234A']) expect(nameProblem(n), n).toBeNull(); });
test('refused nicknames', () => { for (const n of ['ab', 'a'.repeat(17), ' abc', 'abc ', 'a  b', '-abc', 'a-b', '...', 'naïve', '<b>x</b>', 'abc\n', 'fuck you', 'xXfuckXx', 'f u c k', 'F_U_C_K', 'sh1t', 'Shit 22', 'admin', 'Admin1', 'h1tler', 'big dick']) expect(nameProblem(n), n).not.toBeNull(); });
test('names that look the same', () => expect(nameKey('Mo By_2-4')).toBe(nameKey('moby24')));
test('rating', () => { expect(gain(1000, 1000, 1, 0)).toBe(24); expect(gain(1000, 1000, 1, 10)).toBe(12); expect(gain(1000, 1000, 0.5, 0)).toBe(0); expect(gain(1400, 1000, 1, 20)).toBeLessThan(3); expect(gain(1000, 1300, 0, 20) + gain(1300, 1000, 1, 20)).toBeCloseTo(0); });
test('one household with IPv6', () => { expect(household('10.1.2.3')).toBe('10.1.2.3'); expect(household('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2'); expect(household('2001:0DB8:1:2::9')).toBe('2001:db8:1:2'); expect(household('2001:db8::1')).toBe('2001:db8:0:0'); expect(household('')).toBe(''); });
