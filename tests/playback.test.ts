import { describe, expect, it } from 'vitest';
import { Playback, type Stamp } from '../src/ui/playback.ts';
/** Plays a worker that steps in 10 ms and posts at uneven moments against a screen, and returns how far each picture moved, in ms. */
function watch(o: { hz: number; speed?: number; keepsUp?: number; seconds?: number }) {
  const speed = o.speed ?? 1, can = o.keepsUp ?? 1, p = new Playback<Stamp>(), moves: number[] = []; let seed = 5, wall = 0, clock = 0, sentAt = -99, due: { at: number; f: Stamp }[] = [], last = 0, starved = 0; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 1; n <= (o.seconds ?? 4) * o.hz; n++) {
    const now = (n * 1000) / o.hz;
    while (wall < now) { const dt = 4 + rnd() * 3; wall += dt; clock += (dt / 1000) * speed * can; if (wall - sentAt > 14) { sentAt = wall; due.push({ at: wall + 1 + rnd() * 3, f: { t: Math.floor(clock * 100) / 100, clock, wall, speed } }); } }
    due = due.filter(d => { if (d.at <= now) p.push(d.f); return d.at > now; }); if (!p.advance(1 / o.hz, now)) continue; if (n > o.hz) { moves.push((p.time - last) * 1000); if (p.starved) starved++; } last = p.time;
  }
  const ideal = (1000 / o.hz) * speed * can; return { worst: Math.max(...moves.map(m => Math.abs(m / ideal - 1))), starved };
}
describe('playback clock', () => {
  for (const hz of [60, 120, 144]) it(`runs evenly on a ${hz} Hz screen`, () => { const w = watch({ hz }); expect(w.worst).toBeLessThan(0.005); expect(w.starved).toBe(0); });
  for (const speed of [0.25, 0.5, 2]) it(`runs evenly at ${speed}x`, () => { expect(watch({ hz: 60, speed }).worst).toBeLessThan(0.005); });
  it('slows down evenly when the physics cannot keep up', () => { expect(watch({ hz: 60, keepsUp: 0.6 }).worst).toBeLessThan(0.03); });
  it('settles on the newest frame when paused', () => {
    const p = new Playback<Stamp>(); for (let i = 0; i < 20; i++) p.push({ t: i / 100, clock: i / 100, wall: i * 10, speed: 1 }); p.push({ t: 0.2, clock: 0.2, wall: 200, speed: 0 });
    for (let i = 0; i < 60; i++) p.advance(1 / 60, 200 + i * 17); expect(p.time).toBeCloseTo(0.2, 4);
  });
  it('starts over when the match is reset', () => { const p = new Playback<Stamp>(); p.push({ t: 9, clock: 9, wall: 0, speed: 1 }); p.push({ t: 0, clock: 0, wall: 20, speed: 1 }); expect(p.queue.length).toBe(1); expect(p.time).toBe(0); });
});
