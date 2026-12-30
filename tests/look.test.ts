// How the picture quality looks after itself, and that shared surfaces are only made once.
import { expect, test } from 'vitest';
import * as THREE from 'three';
import { Pace, firstStep, STEPS, dress, quality, setQuality } from '../src/ui/look.ts';
/** Feeds frames until the step changes; how many it took, or 0. */
const run = (p: Pace, ms: number, n = 2000) => { for (let i = 1; i <= n; i++) if (p.tick(ms)) return i; return 0; };
test('fast frames keep the best picture', () => { const p = new Pace(); expect(run(p, 16.7)).toBe(0); expect(p.step).toBe(0); });
test('slow frames step down, and stop when they are quick again', () => {
  const p = new Pace(); expect(run(p, 40)).toBeGreaterThan(0); expect(p.step).toBe(1); expect(run(p, 28)).toBeGreaterThan(0); expect(p.step).toBe(2); expect(run(p, 16)).toBe(0); expect(p.step).toBe(2);
});
test('a screen that shows 30 pictures a second gets the best one back', () => { const p = new Pace(); for (let i = 1; i < STEPS.length; i++) { run(p, 33.3); expect(p.step).toBe(i); } run(p, 33.3); expect(p.step).toBe(0); expect(run(p, 33.3)).toBe(0); });
test('small gains add up: the lower picture stays when all steps together help', () => { const p = new Pace(); for (const ms of [40, 37, 34, 31]) run(p, ms); expect(p.step).toBe(STEPS.length - 1); });
test('a slow computer gets the first lower picture within two seconds, also below 10 pictures a second', () => { const p = new Pace(); expect(run(p, 22) * 22).toBeLessThanOrEqual(2000); const q = new Pace(); expect(run(q, 120)).toBeGreaterThan(0); });
test('a weak graphics card starts lower', () => { expect(firstStep('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)')).toBe(0); expect(firstStep('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060)')).toBe(0); expect(firstStep('ANGLE (Intel, Intel(R) UHD Graphics 620)')).toBe(1); expect(firstStep('ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics)')).toBe(0); expect(firstStep('Google SwiftShader')).toBe(STEPS.length - 1); });
test('single hitches and a hidden page count for nothing', () => { const p = new Pace(); for (let i = 0; i < 2000; i++) p.tick(i % 10 ? 16 : 100); expect(p.step).toBe(0); });
test('it never goes below the last step', () => { const p = new Pace(); let ms = 90; for (let i = 0; i < 5; i++) if (run(p, ms)) ms *= 0.8; expect(p.step).toBe(STEPS.length - 1); });
test('a surface is dressed once, by what it is made of', () => {
  const kind = (o: THREE.MeshStandardMaterialParameters) => dress(new THREE.MeshStandardMaterial(o)).userData.kind; expect(kind({ metalness: 0.9 })).toBe('metal'); expect(kind({ roughness: 0.9 })).toBe('rubber'); expect(kind({ transparent: true })).toBe('clear'); expect(kind({ polygonOffset: true })).toBe('tape'); expect(kind({ roughness: 0.5 })).toBe('plastic');
  const m = dress(new THREE.MeshStandardMaterial(), 'wall'), f = m.onBeforeCompile; expect(dress(m, 'metal').onBeforeCompile).toBe(f); expect(m.userData.kind).toBe('wall');
});
test('the choice is remembered in the page, also without storage', () => { expect(quality()).toBe('auto'); setQuality('low'); expect(quality()).toBe('low'); setQuality('auto'); });
