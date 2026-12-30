// Choosing a robot: the card that shows one, and the window with all of them.
import { LIFT_NAMES, problems, type RobotConfig } from '../core/robot.ts';
import { h, icon, type Kid } from './dom.ts';
import { portrait } from './portrait.ts';
import { robotStats, robotTags, statScale } from './robot-stats.ts';

type Side = 'red' | 'blue';
const nice = (s: string) => s[0].toUpperCase() + s.slice(1);
/** Three bars: how this robot compares with `all`. */
function bars(c: RobotConfig, all: RobotConfig[]) {
  const s = robotStats(c), k = statScale([...all, c].map(robotStats))(s);
  const bar = (label: string, text: string, v: number) => h('div', { class: 'stat' }, h('span', {}, label), h('b', {}, text), h('i', { 'aria-hidden': 'true' }, h('i', { class: v > 0.8 ? 'good' : v > 0.55 ? 'fair' : 'poor', style: `width:${(v * 100).toFixed(1)}%` })));
  return h('div', { class: 'stats' }, bar('Speed', `${s.speed.toFixed(1)} ft/s`, k.speed), bar('Turning', `${s.turn.toFixed(0)}°/s`, k.turn), bar('Lift', s.lift === null ? 'None' : `${s.lift.toFixed(1)} s to the top`, k.lift));
}
const tags = (c: RobotConfig) => h('div', { class: 'bot-tags' }, robotTags(c).filter(t => t !== LIFT_NAMES.none).map(t => h('span', {}, t)));
/** The robot you have, large, with what can be done about it underneath. */
export const robotCard = (c: RobotConfig, side: Side, all: RobotConfig[], ...under: Kid[]) => { const e = h('div', { class: 'bot-card' }); e.append(portrait(c, side, e), h('div', { class: 'bot-about' }, h('h3', {}, c.name), tags(c), bars(c, all)), h('div', { class: 'bot-under' }, under)); return e; };
/** One line with a small picture, for a robot that somebody else drives. Pressing it opens the window. */
export const robotLine = (label: string, c: RobotConfig, side: Side, onclick: () => void, note = '') => h('button', { class: `bot-line ${side}`, onclick, 'aria-label': `${label}: ${c.name}. Change` }, portrait(c, side), h('span', {}, h('small', {}, label), h('b', {}, c.name), note && h('small', {}, note)), icon('shut'));

export interface Choice { /** what is given back */ id: string; c: RobotConfig; /** a short word on the card, such as "Built in" */ note?: string }
/** Opens the window. `pick` runs once, with the robot that was pressed. */
export function chooseRobot(o: { title: string; side: Side; list: Choice[]; now: string; pick(id: string): void; make?: [string, () => void] }) {
  const kinds = [...new Set(o.list.map(x => x.c.lift.type))], all = o.list.map(x => x.c), box = h('div', { class: 'bot-grid' }), none = h('p', { class: 'nothing-found', role: 'status', hidden: true }), find = h('input', { type: 'search', placeholder: 'Search robots', 'aria-label': 'Search robots', oninput: () => sift() });
  let kind = ''; const shut = () => d.close();
  const cards = o.list.map(x => { const on = x.id === o.now, bad = problems(x.c).length > 0, e = h('button', { class: 'bot-tile', 'aria-pressed': String(on), onclick: () => { shut(); if (!on) o.pick(x.id); } });
    e.append(portrait(x.c, o.side, e), h('div', { class: 'bot-about' }, h('div', { class: 'bot-name' }, h('h3', {}, x.c.name), (on || x.note || bad) && h('em', { class: on ? 'on' : bad ? 'bad' : '' }, on ? 'Selected' : bad ? 'Breaks a rule' : x.note)), tags(x.c), bars(x.c, all))); return { x, e, words: [x.c.name, ...robotTags(x.c)].join(' ').toLowerCase() }; });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Lift' }, [['', 'All'] as [string, string], ...kinds.map(k => [k, nice(LIFT_NAMES[k])] as [string, string])].map(([k, t]) => h('button', { 'aria-pressed': String(k === ''), onclick: (e: Event) => { kind = k; for (const b of chips.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); sift(); } }, t)));
  const sift = () => { const w = find.value.toLowerCase().split(/\s+/).filter(Boolean); let n = 0; for (const q of cards) { const fits = (!kind || q.x.c.lift.type === kind) && w.every(t => q.words.includes(t)); q.e.hidden = !fits; if (fits) n++; } none.hidden = n > 0; none.textContent = n ? '' : `No robot matches ${find.value ? `“${find.value}”` : 'this lift'}.`; };
  const d = h('dialog', { class: 'bots', 'aria-label': o.title }, h('div', { class: 'dialog-head' }, h('h2', {}, o.title), h('div', { class: 'btns' }, o.make && h('button', { class: 'act', onclick: () => { shut(); o.make![1](); } }, icon('plus'), o.make[0]), h('button', { class: 'act', onclick: shut }, 'Back'))), h('div', { class: 'bot-find' }, find, kinds.length > 1 && chips), h('div', { class: 'dialog-body' }, box, none));
  box.append(...cards.map(q => q.e)); const from = document.activeElement as HTMLElement | null, name = from?.getAttribute('aria-label') ?? from?.textContent;
  box.addEventListener('keydown', e => { const l = cards.filter(q => !q.e.hidden).map(q => q.e), i = l.indexOf(document.activeElement as HTMLButtonElement); if (i < 0) return; const wide = l.length > 1 && l[1].offsetTop === l[0].offsetTop ? 2 : 1, to = { ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - wide, ArrowDown: i + wide, Home: 0, End: l.length - 1 }[e.key]; if (to === undefined) return; e.preventDefault(); l[to]?.focus(); });
  d.addEventListener('click', e => { if (e.target === d) shut(); }); d.addEventListener('close', () => { d.remove(); setTimeout(() => { if (document.activeElement === document.body) [...document.querySelectorAll<HTMLElement>('.panel button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === name)?.focus({ preventScroll: true }); }); });
  document.body.append(d); d.showModal(); const on = cards.find(q => q.x.id === o.now)?.e; (on ?? find).focus({ preventScroll: true }); on?.scrollIntoView({ block: 'nearest' }); return d;
}
