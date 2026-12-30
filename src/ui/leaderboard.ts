// The lists of best Skills scores and ratings, watching the runs on them, and sending one's own.
import { account, cloud, CloudError, cloudUrl } from '../net/cloud.ts';
import { GAMES as IDS, LIMITS, nameKey, type Class, type Game, type Kind } from '../../cloud/src/rules.ts';
import { ownErrors, ownField } from '../games/numbers.ts';
import { driftProblem } from '../core/drift.ts';
import type { RobotConfig } from '../core/robot.ts';
import type { Setup } from '../worker/protocol.ts';
import { gameOf } from '../games/index.ts';
import { cadOf } from './cad.ts';
import { h, row, select, type Kid } from './dom.ts';
import { dialog } from './exchange.ts';
import { decodeReplay, encodeReplay, ReplayError, type CadData, type Replay } from './replay-file.ts';
import type { Store } from './store.ts';
import { CLASSES, day, fill, KINDS, nth, says, sure, type People } from './account.ts';

export interface BoardHost {
  store(): Store; warn(t: string): void; info(t: string): void; /** Why no replay can be shown now, or null. */ busy(): string | null; show(r: Replay, cad: CadData[]): Promise<boolean>;
  /** The match that was just played on this computer. Null for a replay from a file and for a match on the server. `slow`: part of it ran in slow motion. */ run(): { replay: Replay; slow: boolean } | null;
}
interface Row { id: number; name: string; team: string; score: number; robot: string; at: number }
interface Rated { name: string; team: string; rating: number; won: number; lost: number; tied: number }

// ---------- which list a run belongs to ----------
/** A tank that can slide: omni wheels, or so little rubber that the motors still push it sideways. Sensors do not matter here. */
export const isDrift = (c: RobotConfig) => { const p = driftProblem(c); return p === null || p === 'sensor'; };
export const kindOf = (u: Setup): Kind | null => (u.kind === 'skills-driver' ? 'driver' : u.kind === 'skills-auton' ? 'auton' : null);
/** What a replay ends with, by its own account. */
export const endOf = (r: Replay) => r.clip.look(r.clip.length - 1)?.red ?? 0;
/** What does not fit between a line of a list and its replay, or null. */
export function mismatch(b: { score: number; game: Game; kind: Kind }, r: Replay): string | null {
  const end = endOf(r), g = r.setup.game ?? 'override', k = kindOf(r.setup); if (g !== b.game || k !== b.kind) return `This replay is ${k ? `${gameOf(g).name}, ${KINDS[k].toLowerCase()} Skills` : 'not a Skills run'}, not what the list says.`; if (end === b.score) return ownField(gameOf(g), r.setup.objects) || r.setup.robots.some(q => ownErrors(q.config)) ? 'This run did not use the standard field and sensor numbers.' : null; return `The list says ${b.score} points. This replay ends with ${end}.`;
}
/** Why a run cannot go on the lists, or null. Slow motion makes driving easier; a routine drives the same at any speed. */
export function notSent(u: Setup, slow: boolean): string | null {
  if (slow && u.kind === 'skills-driver') return 'Runs in slow motion cannot go on the leaderboard.'; if (ownField(gameOf(u.game), u.objects)) return 'Runs with changed field numbers cannot go on the leaderboard.';
  return u.robots.some(r => ownErrors(r.config)) ? 'Runs with changed sensor error cannot go on the leaderboard.' : null;
}
export const classesOf = (c: RobotConfig): Class[] => (isDrift(c) ? ['open', 'drift'] : ['open']);

export class Boards {
  private d: HTMLDialogElement | null = null; private at: { tab: Kind | 'ratings'; game: Game; cls: Class } = { tab: 'driver', game: 'override', cls: 'open' }; private sent = new WeakMap<Replay, string>();
  constructor(private host: BoardHost, private people: People) {}
  show(at?: Partial<Boards['at']>) {
    const s = this.host.store(), k = s.kind === 'skills-auton' ? 'auton' : 'driver'; this.at = { tab: k, game: s.game, cls: 'open', ...at }; if (this.d) this.d.close();
    const top = h('div', { class: 'board-pick' }), list = h('div', { class: 'board-list' }), d = dialog('Leaderboards', [top, list], () => []); d.classList.add('boards'); this.d = d; d.addEventListener('close', () => { if (this.d === d) this.d = null; });
    const seg = <T extends string>(label: string, l: [T, string][], now: T, set: (v: T) => void) => h('div', { class: 'seg fill', role: 'group', 'aria-label': label }, l.map(([v, t]) => h('button', { 'aria-pressed': String(v === now), onclick: () => { set(v); draw(); [...top.querySelectorAll('button')].find(b => b.textContent === t)?.focus(); } }, t)));
    const draw = () => {
      const a = this.at; top.replaceChildren(seg<Kind | 'ratings'>('List', [['driver', 'Driving Skills'], ['auton', 'Autonomous Skills'], ['ratings', 'Ratings']], a.tab, v => { a.tab = v; }), ...(a.tab === 'ratings' ? [] : [row('Game', select<Game>(a.game, IDS.map(g => [g, gameOf(g).name]), v => { a.game = v; draw(); top.querySelector('select')?.focus(); }, 'Game')), row('Robots', seg<Class>('Robots', [['open', CLASSES.open], ['drift', CLASSES.drift]], a.cls, v => { a.cls = v; }))]));
      if (a.tab === 'ratings') void fill(list, async () => (await cloud<{ rows: Rated[] }>('GET', '/ratings')).rows, l => this.ratings(l)); else void fill(list, async () => (await cloud<{ rows: Row[] }>('GET', `/scores?game=${a.game}&kind=${a.tab}&class=${a.cls}`)).rows, l => this.scores(l, { game: a.game, kind: a.tab as Kind }));
    }; draw();
  }
  private isMe = (name: string) => nameKey(name) === nameKey(account.get()?.name ?? ' ');
  private who(name: string) { return h('button', { class: 'text', 'aria-label': `${name}, open profile`, onclick: () => this.people.other(name) }, name); }
  private table(heads: [string, string?][], rows: { mine: boolean; cells: Kid[] }[]) { return h('div', { class: 'wide-table' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map(([t, c]) => (t ? h('th', { scope: 'col', class: c }, t) : h('td', {}))))), h('tbody', {}, rows.map(r => h('tr', { class: r.mine && 'mine' }, r.cells.map((k, i) => h('td', { class: heads[i][1] }, k))))))); }
  private you = (mine: boolean) => mine && h('span', { class: 'tag' }, 'You');
  private ratings(l: Rated[]): Kid { return this.table([['Place', 'n'], ['Username'], ['Team', 'less'], ['Rating', 'n'], ['Won', 'n'], ['Lost', 'n'], ['Tied', 'n']], l.map((r, i) => ({ mine: this.isMe(r.name), cells: [i + 1, [this.who(r.name), this.you(this.isMe(r.name))], r.team, h('b', {}, r.rating), r.won, r.lost, r.tied] }))); }
  private scores(l: Row[], of: { game: Game; kind: Kind }): Kid {
    const err = h('p', { class: 'bad', role: 'alert', hidden: true }), told = h('p', { class: 'fine', role: 'status', hidden: true });
    return [err, told, this.table([['Place', 'n'], ['Username'], ['Team', 'less'], ['Score', 'n'], ['Robot', 'less'], ['Date', 'less'], ['', 'do']], l.map((r, i) => { const mine = this.isMe(r.name); return { mine, cells: [i + 1, [this.who(r.name), this.you(mine)], r.team, h('b', {}, r.score), r.robot, day(r.at), [
      h('button', { class: 'act small', 'aria-label': `Watch ${r.name}, ${r.score} points`, onclick: (e: Event) => void this.watch({ ...r, ...of }, e.currentTarget as HTMLButtonElement, err) }, 'Watch'),
      !mine && !!account.get() && h('button', { class: 'text', 'aria-label': `Report ${r.name}, ${r.score} points`, onclick: (e: Event) => { const b = e.currentTarget as HTMLButtonElement; sure('Report this score', h('p', {}, `Report ${r.name}'s ${r.score} points if the replay does not match or the username is offensive. ${r.name} is not told.`), 'Report', async () => { await cloud('POST', '/flags', { score: r.id }); b.disabled = true; b.textContent = 'Reported'; told.textContent = 'Report sent.'; told.hidden = false; }); } }, 'Report')]] }; }))];
  }
  /** Fetches a replay and plays it on the field. The file is from somebody else, so it goes through the same checks as one from a disk. */
  async watch(b: { id: number; name: string; score: number; game: Game; kind: Kind }, button: HTMLButtonElement, err: HTMLElement) {
    const no = (t: string) => { err.textContent = t; err.hidden = false; err.scrollIntoView({ block: 'nearest' }); }; err.hidden = true; const busy = this.host.busy(); if (busy) return no(busy); button.disabled = true;
    try {
      const { replay, cad } = await decodeReplay(await cloud<Uint8Array>('GET', `/replays/${b.id}`)); if (!button.isConnected) return; const now = this.host.busy(); if (now) return no(now); if (!(await this.host.show(replay, cad))) return no('This replay could not be shown.');
      document.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach(d => d.close()); const bad = mismatch(b, replay); if (bad) this.host.warn(bad); else this.host.info(`${b.name}, ${endOf(replay)} points.`);
    } catch (e) { no(e instanceof ReplayError ? e.message : says(e)); } finally { button.disabled = false; }
  }

  // ---------- sending ----------
  /** The line on the result card after a Skills run. Nothing goes out before the button is pressed. */
  offer(): HTMLElement | null {
    const run = cloudUrl() ? this.host.run() : null, kind = run && kindOf(run.replay.setup); if (!run || !kind) return null; const r = run.replay, score = endOf(r); if (score < 1) return null;
    const box = h('div', { class: 'send', role: 'status' }), line = (t: string) => box.replaceChildren(h('p', { class: 'fine' }, t)), why = notSent(r.setup, run.slow); if (why) { line(why); return box; }
    const game = (r.setup.game ?? 'override') as Game, robot = r.setup.robots[0].config, classes = classesOf(robot), done = this.sent.get(r), list = () => h('button', { class: 'text', onclick: () => this.show({ tab: kind, game, cls: 'open' }) }, 'See the leaderboard'), after = (t: string) => box.replaceChildren(h('p', {}, t), list());
    const draw = () => {
      if (!account.get()) return box.replaceChildren(h('button', { class: 'text', onclick: () => this.people.show() }, 'Sign in to put this score on the leaderboard'));
      this.people.me().then(p => {
        const best = (c: Class) => p.bests.find(b => b.game === game && b.kind === kind && b.class === c)?.score ?? 0, better = classes.filter(c => score > best(c)); if (!better.length) return line(`Your best is ${best('open')}.`);
        const err = h('p', { class: 'bad', role: 'alert', hidden: true }), go = h('button', { class: 'act', onclick: async () => {
          go.disabled = true; go.textContent = 'Sending'; err.hidden = true;
          try {
            let file = await encodeReplay(r, await cadOf(robot.cad)); if (file.length > LIMITS.replay) file = await encodeReplay(r); if (file.length > LIMITS.replay) throw new CloudError(413, 'The replay of this run is too large to send.');
            const places: string[] = []; let sent = false; for (const c of better) { const a = await cloud<{ best: boolean; place?: number | null }>('POST', `/scores?${new URLSearchParams({ game, kind, class: c, score: String(score), robot: robot.name })}`, file); if (a.best) sent = true; if (a.best && a.place) places.push(`${nth(a.place)} ${c === 'open' ? 'of all robots' : 'of the drift tanks'}`); }
            const t = places.length ? `Sent. You are ${places.join(' and ')}.` : sent ? 'Sent.' : 'A better score of yours is already there.'; this.sent.set(r, t); after(t); box.querySelector('button')?.focus(); void this.people.me(true).catch(() => {});
          } catch (e) { if (!account.get()) return draw(); err.textContent = says(e); err.hidden = false; go.disabled = false; go.textContent = 'Send to the leaderboard'; }
        } }, 'Send to the leaderboard'); box.replaceChildren(go, h('p', { class: 'fine' }, 'Everybody can watch the replay there.'), err);
      }, e => { if (!account.get()) return draw(); box.replaceChildren(h('p', { class: 'fine' }, says(e)), h('button', { class: 'text', onclick: draw }, 'Try again')); });
    };
    if (done) after(done); else { draw(); const again = () => { if (!box.isConnected) removeEventListener('account', again); else if (!this.sent.has(r)) draw(); }; addEventListener('account', again); } return box;
  }
}
