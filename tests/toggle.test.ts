import { expect, test } from 'vitest';
import load from '@mujoco/mujoco';
import { BTN, Session } from '../src/core/session.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { IN } from '../src/core/field.ts';
const mj = await load();
/** Backs up to the toggle at the red wall and holds a roller key for some ticks. Returns the colours seen. */
function press(button: number, ticks: number) {
  const s = new Session(mj, { kind: 'h2h', seed: 1, skipAuton: true, entries: [{ config: structuredClone(DEFAULT_ROBOT), alliance: 'red', x: -60 * IN, y: 0, heading: 90, driver: 'human' }] }); s.match.start();
  const seen: string[] = [s.sim.toggleColor('W')];
  for (let i = 0; i < 280; i++) { s.pads[0] = { axes: [0, i < 80 ? -60 : -20, 0, 0], buttons: i >= 80 && i < 80 + ticks ? button : 0 }; s.tick(); const c = s.sim.toggleColor('W'); if (c !== seen.at(-1)) seen.push(c); }
  s.dispose(); return seen;
}
test('one press of a roller key turns a toggle by exactly one face, however long the tap', () => {
  for (const ticks of [2, 12, 30]) { expect(press(BTN.LEFT, ticks)).toEqual(['Y', 'R']); expect(press(BTN.RIGHT, ticks)).toEqual(['Y', 'B']); }
});
test('holding the key goes on to the next colour', () => { expect(press(BTN.LEFT, 60).filter(c => c !== 'Y')).toEqual(['R', 'B']); });
