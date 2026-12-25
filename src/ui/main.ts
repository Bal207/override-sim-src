import '@fontsource-variable/archivo/standard.css';
import './style.css';
import { IN, LOADERS, type Alliance, type MatchKind } from '../core/field.ts';
import { refOf, sensorAt } from '../core/conds.ts';
import { checkRoutine, isTracker, mirrored, say, type Routine } from '../core/routine.ts';
import { driftProblem } from '../core/drift.ts';
import { aiProblem } from '../core/mechs.ts';
import { DRIFT_ROBOT, DRIFT_SENSORS, motorsOf, freePort, hasClaw, holonomic, problems, type RobotConfig } from '../core/robot.ts';
import { LEVELS } from '../core/ai.ts';
import type { FromWorker, Rehearsal, Setup, Status, ToWorker, Trial } from '../worker/protocol.ts';
import { Builder } from './builder.ts';
import { loadCad, packCad, pruneCad, unpackCad } from './cad.ts';
import { check, h, icon, iconButton, number, row, section, select } from './dom.ts';
import { broken, Editor } from './editor.ts';
import { showExport, showImport } from './exchange.ts';
import { Tuner } from './tune.ts';
import { ControlsPanel } from './controls-panel.ts';
import { VIEWS, faceOf, wayOf, type MatchAct } from './controls.ts';
import { actKey, holding, keyAct, keyHelp, padActs, readPad, typing, useControls } from './input.ts';
import { RobotPanel } from './robot-panel.ts';
import { arrive, driverOf, FAN, playPanel, rematch, requeue, type PlayHost } from './play-panel.ts';
import { NetClient, WEB, invited } from '../net/client.ts';
import { Front } from '../net/lead.ts';
import { FieldScene, type View } from './scene.ts';
import { drawStacks } from './stacks.ts';
import { awpList, lacks } from './awp.ts';
import { freshName, inPair, isSkills, loadStore, makeSetup, myRobot, myStart, otherRobots, revive, saveStore, setUpPair, setUpSkills, setupProblem, turned, type Other, type Quick } from './store.ts';
import { isDark, onTheme, setTheme } from './theme.ts';
import { Rehearser, Timeline } from './timeline.ts';

type Tab = 'match' | 'routine' | 'code' | 'robot';
let S = loadStore(), tab: Tab = 'match', view: View | 'build' = 'driver', status: Status | null = null, setup: Setup | null = null, paused = false, speed = 1, dirty = false, projects: string[] = [];
let code = { id: null as string | null, busy: false, errors: [] as { file: string; line: number; text: string }[], note: '', logs: [] as string[], screen: [] as string[], controller: [] as string[] };
let trials = { running: false, total: 0, list: [] as Trial[], setup: null as Setup | null }, trialWorkers: Worker[] = [], lastDrive: { frames: number[][]; setup: Setup } | null = null;
let frames: { time: number; buf: Float32Array; clock: number; phase: string }[] = [], scrub: number | null = null, playing = false, path: [number, number][] = [], readyCount = 0;
/** Seconds into the rehearsal shown on the field, or null while the live field shows. */
let preview: number | null = null;
const worker = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' });
/** The page came from the server that lets others in. That one has no code tools. */
const SITE = import.meta.env.PROD; if (SITE) S.control = 'builtin';
/** `on` while the field shows a match that runs on the server. Then only sticks and match loads are sent, and nobody can pause, speed up or reset. */
const online = { on: false, /** the multiplayer card is open */ open: (SITE && !WEB) || location.hash === '#friends' || (WEB && !!invited(location.hash)), /** the local field is not set up again yet */ stale: false };
/** Shows your own robot ahead of the delay. */ let front: Front | null = null;
const send = (m: ToWorker) => { if (!online.on) worker.postMessage(m); else if (m.t === 'pad') { net.drive(m.pad); front?.lead.press(m.pad, performance.now()); } else if (m.t === 'sleeve') net.send(m); else if (m.t === 'load') net.send({ ...m, color: m.color as 'any' }); };
const you = () => setup?.you ?? 0;

useControls(() => S.controls);
// ---------- frame of the page ----------
const themeButton = h('button', { class: 'icon', onclick: () => setTheme(isDark() ? 'light' : 'dark') });
const el = { line: h('div', { class: 'line-host' }), red: h('span', {}, '0'), blue: h('span', {}, '0'), redNote: h('small'), blueNote: h('small'), time: h('span', {}, '0:00'), phase: h('small', {}, 'Loading'), note: h('small'), goals: h('div', { class: 'goals', role: 'group', 'aria-label': 'Stacks on each goal' }), hud: h('div', { class: 'hud' }), flags: h('div', { class: 'flags', role: 'status' }), run: h('div', { class: 'run' }), panel: h('div', { class: 'panel', role: 'tabpanel', id: 'panel' }), tabs: h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Areas' }), views: h('div', { class: 'views' }), scrub: h('div', { class: 'scrub' }), view: h('div', { class: 'view' }), clock: h('div', { class: 'clock' }) };
el.clock.append(el.time, el.phase); el.scrub.style.display = 'none';
document.getElementById('app')!.append(
  h('header', {}, h('div', { class: 'brand' }, 'Override Sim', el.note), h('div', { class: 'board' }, h('div', { class: 'side red', role: 'group', 'aria-label': 'Red score' }, el.red, el.redNote), el.clock, h('div', { class: 'side blue', role: 'group', 'aria-label': 'Blue score' }, el.blue, el.blueNote)), h('div', { class: 'right' }, el.views, themeButton)),
  h('main', { class: 'stage' }, el.view, h('div', { class: 'bench' }, el.line, el.run, el.goals, el.scrub)), h('aside', {}, el.tabs, el.panel));
const scene = new FieldScene(el.view), cover = h('div', { class: 'cover' }, 'Loading the field…');
const blue = () => !S.kind.startsWith('skills') && S.alliance === 'blue', routine = () => S.routines[S.current], myRunner = () => S.control === 'builtin' && S.useRoutine;
const redrawRoutine = () => { drawPanel(); overlay(); timeline.draw(); };
const rehearser = new Rehearser(() => { if (preview !== null && !running()) seekPreview(preview); if (tab === 'routine') redrawRoutine(); });
const editor = new Editor({ routine, robot: () => myRobot(S), changed: s => { touch(); if (s) { rehearse(); redrawRoutine(); } }, picked: redrawRoutine, scale: () => scene.planScale, path: () => (preview === null ? path : []), ends: () => trials.list, active: () => (myRunner() && preview === null ? status?.robots[0]?.step ?? -2 : -2), size: () => { const f = myRobot(S).frame; return [f.widthIn, f.lengthIn]; },
  turned: blue, rehearsal: () => (rehearser.busy ? null : rehearser.result), issues: () => checkRoutine(routine(), myRobot(S)), line: () => !S.kind.startsWith('skills'), pieces: t => { const R = rehearser.result, k = R && t !== undefined ? Math.min(R.frames.length / R.size - 1, Math.round(t / R.every)) : -1; return scene.pieces(k < 0 ? undefined : R!.frames.subarray(k * R!.size, (k + 1) * R!.size)).map(p => ({ name: p.name, x: p.x / IN, y: p.y / IN, z: p.z / IN })); }, warn: t => flag(t, 'warn'), fitDrift, ghost: () => rival?.result ?? null, tune: i => { opened.add('tune'); tuner.open(i); drawPanel(); document.getElementById('tune')?.scrollIntoView({ block: 'start' }); }, readings: () => (preview !== null ? previewReadings() : status?.robots[0]?.sensors) ?? [] });
/** Another run to hold the open routine against: an earlier version of it, or another routine. */
let rival: { of: string; own: Routine | null; result: Rehearsal | null } | null = null; const second = new Rehearser(() => { if (rival && !rival.result) rival.result = second.result; if (tab === 'routine') redrawRoutine(); });
const tuner = new Tuner({ routine, robot: () => myRobot(S), chosen: () => editor.selected, setup: r => { const u = routineSetup(r, true); return setupProblem(u) ?? u; }, warn: t => flag(t, 'warn'), redraw: () => { if (tab === 'routine') drawPanel(); }, edit: f => editor.edit(f) });
function against(v: string) {
  rival = null; second.forget(); if (v === 'now') rival = { of: `${routine().name}, earlier`, own: structuredClone(routine()), result: rehearser.result }; else if (v) { const r = S.routines[+v.slice(2)]; rival = { of: r.name, own: null, result: null }; second.ask(() => { const u = routineSetup(r); return setupProblem(u) ?? u; }); } redrawRoutine();
}
/** Gives the robot the sensors it needs to drift and that this routine reads, or picks the drift tank when its wheels cannot slide. */
function fitDrift() {
  if (inPair(routine())) return pairUp();
  const c = myRobot(S), used = routine().steps.filter(s => !s.off), swings = used.some(s => s.t === 'path' && s.mode === 'swing'), taken = (p: number) => motorsOf(c).some(m => Math.abs(m.def.port) === p) || c.sensors.some(q => q.port === p), why = driftProblem(c);
  const want = DRIFT_SENSORS.filter(q => (q.kind === 'distance' ? used.some(s => s.t === 'fix' && s.at.kind === q.kind && s.at.port === q.port) && !sensorAt(c, refOf(q)) : q.yaw ? why === 'sensor' : swings && !c.sensors.some(s => isTracker(s) && s.yaw % 180 === 0)));
  if (why === 'wheels' || why === 'scrub' || want.some(q => q.kind === 'distance' && taken(q.port))) pickDriftTank(); else for (const q of want) c.sensors.push({ ...structuredClone(q), port: taken(q.port) ? freePort(c) : q.port });
  touch(); rehearse(); redrawRoutine();
}
/** Both drift tanks of the 100-point pair, ready to start. */
function pairUp() { setUpPair(S); editor.forget(); bots.forget(); path = []; endPreview(); rehearser.forget(); touch(); rehearse(); drawPanel(); overlay(); flag(`Two drift tanks are set up. Yours takes the ${blue() ? 'east' : 'west'} side, its partner the ${blue() ? 'north' : 'south'} side.`, 'info'); }
/** The ready-made Autonomous Coding Skills run with its robot. */
function skillsUp() { setUpSkills(S); editor.forget(); bots.forget(); path = []; endPreview(); rehearser.forget(); touch(); rehearse(); drawPanel(); overlay(); flag('The skills robot and its routine are set up. The drive team fills the loader again by itself.', 'info'); }
function pickDriftTank() { const fits = (r: RobotConfig) => !driftProblem(r) && DRIFT_SENSORS.every(q => sensorAt(r, refOf(q))); let k = S.robots.findIndex(r => r.name.startsWith(DRIFT_ROBOT.name) && fits(r)); if (k < 0) k = S.robots.push({ ...structuredClone(DRIFT_ROBOT), name: freshName(S, DRIFT_ROBOT.name) }) - 1; S.robot = k; }
const LIMIT = () => (S.kind === 'h2h' ? 15 : S.kind === 'practice' || S.kind === 'skills-driver' ? null : 60), mine = (r: { red: number; blue: number }) => (blue() ? r.blue : r.red);
const timeline = new Timeline({ routine, robot: () => myRobot(S), rehearser, selected: () => editor.selected, pick: i => editor.pick(i), limit: LIMIT, broken: i => broken(rehearser.result, i, routine().steps, myRobot(S), blue() ? -1 : 1, !S.kind.startsWith('skills')), seek: t => seekPreview(t), score: r => `of ${r.time.toFixed(1)} s, scores ${mine(r)}` }); el.line.append(timeline.el);
/** The match a routine is tried in: the one set up on the Match tab, with the robot running this routine. */
const routineSetup = (r?: Routine, vary = false) => { const u = makeSetup({ ...S, ...(r ? { routines: [...S.routines, r], current: S.routines.length } : {}), kind: S.kind === 'skills-driver' ? 'practice' : S.kind, control: 'builtin', useRoutine: true, practice: 'auton' }, null, vary); u.robots = u.robots.filter(r => !r.ai); return u; }; // without the computer players, who never do the same thing twice
function rehearse() { if (!routine().steps.length) rehearser.forget(); else rehearser.ask(() => { const u = routineSetup(); return setupProblem(u) ?? u; }); timeline.draw(); }
/** What the sensors read at the moment of the rehearsal that is shown. */
const previewReadings = () => rehearser.result?.look.findLast(l => l.at <= (preview ?? 0) + 0.01)?.status.robots[0]?.sensors;
function seekPreview(t: number) {
  const r = rehearser.result; if (!r || running() || r.size !== scene.frameSize) return; preview = t; if (scrub !== null) scrub = null; const n = r.frames.length / r.size, x = Math.min(n - 1, t / r.every), i = Math.floor(x), at = (k: number) => r.frames.subarray(k * r.size, (k + 1) * r.size);
  scene.forget(); scene.show(at(i), at(Math.min(n - 1, i + 1)), x - i); scene.showBeams([]); const l = [...r.look].reverse().find(q => q.at <= t + 1e-6) ?? r.look[0]; drawStacks(el.goals, l.status); el.time.textContent = clockText(t); el.phase.textContent = 'Rehearsal'; drawScore(l.status);
}
function endPreview() { if (preview === null) return; preview = null; timeline.stop(); if (status) { drawStacks(el.goals, status); drawScore(status); } }
const bots = new RobotPanel({ store: () => S, changed: () => touch(), redraw: () => { if (tab === 'robot') drawPanel(); builder.draw(); }, robot: () => status?.robots[you()], warn: t => flag(t, 'warn') });
const builder = new Builder({ robot: () => myRobot(S), alliance: () => (S.kind.startsWith('skills') ? 'red' : S.alliance), pick: () => bots.pick, select: p => bots.choose(p), matched: () => bots.matched, changed: done => { if (done) bots.commit(); else if (tab === 'robot') drawPanel(); }, files: f => void bots.importFiles(f) });
const over = { corner: h('div', { class: 'corner' }), who: h('div', { class: 'who', hidden: true }), win: h('div', { hidden: true }), warn: h('div', { class: 'warning', role: 'status', hidden: true }), keys: h('div', { class: 'keys', hidden: true }), big: h('div', { class: 'big', role: 'status', hidden: true }), card: h('div', { class: 'result-host', hidden: true }) };
over.corner.append(over.who, over.win);
el.view.append(editor.overlay, el.hud, builder.el, over.corner, over.keys, over.warn, el.flags, over.big, over.card, cover);

onTheme(dark => { scene.theme(dark); builder.theme(dark); themeButton.replaceChildren(icon(dark ? 'sun' : 'moon')); themeButton.title = dark ? 'Switch to light' : 'Switch to dark'; themeButton.setAttribute('aria-label', themeButton.title); });
if (import.meta.env.DEV) Object.assign(window, { __sim: { scene, send, builder, bots, editor, timeline, rehearser, store: () => S } }); // for browser tests

// ---------- match control ----------
const running = () => status && !['ready', 'done'].includes(status.phase);
function touch() { saveStore(S); dirty = true; if (!running()) queueReset(); else drawRun(); }
let resetTimer = 0; const queueReset = () => { clearTimeout(resetTimer); resetTimer = window.setTimeout(() => { if (!online.on) void reset(); }, 250); };
async function api(url: string, body?: object) { const r = await fetch(url, body ? { method: 'POST', body: JSON.stringify(body) } : undefined), j = await r.json(); if (!r.ok) throw new Error(j.error ?? 'The local server had a problem.'); return j; }
async function build() {
  if (!S.project) { code.note = 'Choose a PROS project first.'; code.errors = []; return false; }
  code.busy = true; drawPanel(); drawRun();
  try { const r = await api('/api/build', { dir: S.project }); code.id = r.ok ? r.id : null; code.errors = r.errors; code.note = r.ok ? `Built in ${(r.ms / 1000).toFixed(1)} s` : `${r.errors.length} error${r.errors.length === 1 ? '' : 's'}. Fix and build again.`; }
  catch { code.id = null; code.errors = []; code.note = 'Cannot reach the local server. Is "npm start" still running in Terminal?'; }
  code.busy = false; drawPanel(); drawRun(); return !!code.id;
}
let resetting = 0;
async function reset(custom?: Setup): Promise<boolean> {
  clearTimeout(resetTimer); if (online.on) { flag('Leave the online match first.', 'warn'); return false; } const mine = ++resetting;
  if (!custom && S.control === 'code' && !(await build())) { if (tab !== 'code') flag('Your code did not build. Open the Code tab to see why.', 'warn'); return false; }
  if (mine !== resetting) return false;
  count = null; endCount(); showResult(false); const u = custom ?? makeSetup(S, code.id), bad = setupProblem(u); if (bad) { flag(bad, 'warn'); return false; }
  if (!custom && u.robots.some(r => r.ai)) u.seed = Math.floor(Math.random() * 1e6); // every match against the computer is a new one
  const lost = await loadCad(u.robots.flatMap(r => r.config.cad)); if (mine !== resetting) return false; if (lost.length) flag(`The CAD file for ${lost.join(', ')} is not stored in this browser. Import it again, or load a backup.`, 'warn');
  setup = u; scene.alliance = u.robots[0].alliance; if (view !== 'build') scene.setView(view); dirty = false; frames = []; path = []; scrub = null; playing = false; seenFlags = []; code.logs = []; code.screen = []; code.controller = []; if (paused) setPaused(false); showScrub();
  const n = readyCount; send({ t: 'new', setup: u }); await new Promise<void>(r => { const w = () => (readyCount > n || mine !== resetting ? r() : setTimeout(w, 10)); w(); }); drawRun(); drawPanel(); if (preview !== null) seekPreview(preview); return mine === resetting;
}
async function start() {
  if (online.on) return; if (count && status?.phase === 'ready') return; endPreview(); if (view === 'build') setView('driver'); if (status?.phase === 'pause') { count = null; endCount(); return send({ t: 'resume' }); } if ((dirty || S.control === 'code' || status?.phase === 'done') && !(await reset())) return; (document.activeElement as HTMLElement)?.blur();
  if (setup!.kind === 'practice' || tab === 'routine') return send({ t: 'start' });
  const h2h = setup!.kind === 'h2h', me = setup!.robots[0].alliance; count = { left: 2.4, beat: 0.8, text: h2h ? `You are ${me}. ${setup!.skipAuton ? 'Driver control, 1:45.' : 'Autonomous first, 0:15.'}` : setup!.kind === 'skills-driver' ? 'Driving Skills, 1:00.' : 'Autonomous Skills, 1:00.', then: () => send({ t: 'start' }) }; drawRun(); if (tab === 'match') drawPanel();
}
/** A countdown on the field: before a match, and between autonomous and driver control. */
let count: { left: number; /** seconds per number */ beat: number; text: string; then: () => void } | null = null, shown = '';
function endCount() { shown = ''; over.big.hidden = true; }
function countDown(dt: number) {
  if (!count) return; if (!paused) count.left -= dt; if (count.left <= 0) { const c = count; count = null; endCount(); c.then(); drawRun(); return; }
  const n = String(Math.ceil(count.left / count.beat)), sig = n + count.text; if (sig !== shown) { shown = sig; over.big.replaceChildren(h('b', {}, n), h('span', {}, count.text)); over.big.hidden = false; }
}
/** What to call a robot in a sentence. */
const nameOf = (i: number) => { const r = setup?.robots[i]; return !r ? 'A robot' : r.player ?? (r.alliance === setup!.robots[you()].alliance ? 'Your partner' : 'Your opponent'); };
const WINS = { red: 'Red', blue: 'Blue' } as const;
/** The card at the end of a match. */
function showResult(on: boolean) {
  const s = status, u = setup; over.card.hidden = !on; if (!on || !s || !u) return; const skills = u.kind.startsWith('skills'), me = u.robots[you()].alliance, tot = s.final ?? s, sides: Alliance[] = skills ? ['red'] : ['red', 'blue'], ai = u.robots.some(r => r.ai);
  const own = (a: Alliance) => 5 * s.goals.reduce((n, g) => n + (skills ? g.red + g.blue : g[a]), 0), yellow = (a: Alliance) => 10 * s.goals.reduce((n, g) => n + ((skills ? g.owner : g.owner === a) ? g.yellow : 0), 0), raw = s.final?.raw ?? { red: tot.red - s.bonus.red, blue: tot.blue - s.bonus.blue }, park = (a: Alliance) => raw[a] - own(a) - yellow(a), cost = (a: Alliance) => tot[a] - s.bonus[a] - raw[a], out = s.final?.dq ?? [];
  const win = s.final ? s.final.winner : tot.red === tot.blue ? null : tot.red > tot.blue ? 'red' : 'blue', rows: [string, (a: Alliance) => number | string, boolean][] = [[skills ? 'Red and blue halves' : 'Halves in own colour', own, true], ['Yellow halves', yellow, true], ['Parked in the Midfield', park, true], ['Autonomous bonus', a => s.bonus[a], !skills && !u.skipAuton], ['Autonomous Win Point (AWP)', a => (s.awp[a] ? '✓ Earned' : 'No'), !skills && !u.skipAuton && u.kind === 'h2h'], ['Disqualified', cost, sides.some(cost)], ['Rules broken', a => s.violations.filter(v => v.alliance === a).length || 'None', true]];
  const again = h('button', { class: 'main', onclick: () => { if (!online.on) void start(); } }, skills ? 'Go again' : 'Rematch');
  const foes = u.robots.filter(r => r.alliance !== me).map(r => r.player ?? 'the computer'), room = online.on ? net.lobby?.room : null, btn = (t: string, f: () => void) => h('button', { class: 'act', onclick: () => { showResult(false); f(); } }, t);
  if (online.on) again.onclick = null; if (online.on) again.addEventListener('click', () => { showResult(false); rematch(playHost); openTab('match'); });
  over.card.replaceChildren(h('div', { class: `result ${skills ? '' : win ?? ''}`, role: 'dialog', 'aria-label': 'Result' }, iconButton('close', 'Close result', () => showResult(false)),
    h('h2', {}, skills ? `${tot.red} points` : !win ? 'A tie' : ai || u.robots.length > 1 ? (win === me ? 'You win' : 'You lose') : `${WINS[win]} wins`), online.on ? h('p', {}, `Against ${foes.join(' and ')}.`) : ai && h('p', {}, `Against ${((n, many) => (n ? `${many ? '' : /^[aeiou]/.test(n) ? 'an ' : 'a '}${n}` : 'the') + (many ? ' opponents' : ' opponent'))(LEVELS.find(l => l.id === u.robots.find(r => r.ai && r.alliance !== me)?.ai)?.name.toLowerCase(), u.robots.filter(r => r.alliance !== me).length > 1)}${s.awp[me] ? '. You earned the autonomous win point' : ''}.`),
    out.map(d => h('p', { class: 'bad' }, h('b', {}, `${d.robot === you() ? 'You were' : `${nameOf(d.robot)} was`} disqualified. `), `${d.reason} (${d.rule}).`)),
    h('table', {}, h('tbody', {}, !skills && h('tr', { class: 'tot' }, h('th', {}, ''), sides.map(a => h('td', { class: a }, tot[a]))), rows.filter(x => x[2]).map(([t, f]) => h('tr', {}, h('th', {}, t), sides.map(a => h('td', {}, f(a))))))),
    h('div', { class: 'btns' }, again, online.on && [room && !room.private && btn('Back to the queue', () => requeue(playHost)), btn('Leave', () => leaveOnline())], !online.on && ai && h('button', { class: 'act', onclick: () => { showResult(false); if (tab !== 'match') openTab('match'); el.panel.scrollTop = 0; el.panel.querySelector<HTMLElement>('.levels button[aria-pressed=true]')?.focus(); } }, 'Change level'), h('button', { class: 'act', onclick: () => { showResult(false); if (frames.length) { seekTo(0); playing = true; } } }, 'Watch replay'))));
  again.focus({ preventScroll: true });
}
function setPaused(on: boolean) { paused = on; send({ t: 'pause', on }); drawRun(); }
const flag = (text: string, cls: string) => { const f = h('div', { class: `flag ${cls}` }, text); el.flags.append(f); while (el.flags.childElementCount > 5) el.flags.firstElementChild!.remove(); setTimeout(() => f.remove(), 6000); };
let seenFlags: string[] = [];

worker.onerror = e => { cover.textContent = `The simulator could not start: ${e.message}`; cover.hidden = false; };
worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const m = e.data; if (online.on || (online.stale && m.t === 'frame')) return; if (m.t === 'ready') online.stale = false;
  if (m.t === 'ready') void scene.loaded.then(() => { scene.setup(m, setup!.robots, setup!.bare); readyCount++; cover.remove(); builder.draw(); });
  else if (m.t === 'frame') onFrame(m);
  else if (m.t === 'note') flag(m.text, 'warn');
  else if (m.t === 'error') { flag(`Simulation error: ${m.text}`, 'warn'); }
  else if (m.t === 'recording') { lastDrive = { frames: m.frames, setup: setup! }; drawPanel(); }
  else if (m.t === 'code') { code.logs.push(...m.logs); code.logs.splice(0, code.logs.length - 400); if (m.screen) code.screen = m.screen; if (m.controller) code.controller = m.controller; for (const l of m.logs) if (/^\[(hang|crash)\]/.test(l)) flag(l.replace(/^\[\w+\] /, ''), 'warn'); drawCodeLive(); }
};
const PHASE: Record<Status['phase'], string> = { ready: 'Ready', auton: 'Autonomous', pause: 'Autonomous over', driver: 'Driver control', settling: 'Settling', done: 'Final score' };
const clockText = (t: number) => `${Math.floor((Math.ceil(t - 0.001)) / 60)}:${String(Math.ceil(t - 0.001) % 60).padStart(2, '0')}`;
function drawScore(s: Status) {
  el.red.textContent = String(s.red); el.blue.textContent = String(s.blue);
  el.clock.classList.toggle('late', s.endgame); const extra = (a: Alliance) => [s.bonus[a] ? `+${s.bonus[a]}${s.awp[a] ? '' : ' auton bonus'}` : '', s.awp[a] ? '✓ AWP' : ''].filter(Boolean).join(', '); el.redNote.textContent = extra('red'); el.blueNote.textContent = extra('blue');
}
function onFrame(m: Extract<FromWorker, { t: 'frame' }>) {
  const before = status?.phase; status = m.status; const s = m.status, r = s.robots[you()];
  if (scrub === null && preview === null) scene.push({ t: m.time, clock: m.clock, wall: m.wall, speed: m.speed }, m.buf, S.beams && r && view !== 'build' ? r.beams : []);
  if (running() || (before && before !== s.phase)) { const f = frames.at(-1); if (!f || m.time - f.time >= 0.0195) frames.push({ time: m.time, buf: m.buf, clock: setup?.kind === 'practice' ? Math.floor(s.elapsed) : s.clock, phase: PHASE[s.phase] }); if (frames.length > 9000) frames.splice(0, 1000); }
  if (r && s.phase !== 'ready' && s.phase !== 'done') { const l = path.at(-1); if (!l || Math.hypot(l[0] - r.x, l[1] - r.y) > 0.3) path.push([r.x, r.y]); }
  if (preview === null) drawScore(s); if (scrub === null && preview === null) { el.time.textContent = s.phase === 'done' ? 'Done' : s.phase === 'ready' && setup?.kind !== 'practice' ? clockText(setup?.kind === 'h2h' ? (setup.skipAuton ? 105 : 15) : 60) : s.phase === 'pause' ? '0:00' : clockText(setup?.kind === 'practice' && s.phase !== 'settling' ? Math.floor(s.elapsed) : s.clock); el.phase.textContent = s.phase === 'ready' && !s.codeReady ? 'Starting your code' : s.endgame ? 'Endgame' : s.phase === 'driver' && setup?.kind === 'practice' ? 'Practice' : PHASE[s.phase]; }
  s.violations.forEach((v, i) => { // an entry can get worse later, and then it is news again
    const sig = `${v.severity === 'major'}`; if (seenFlags[i] === sig) return; const old = i in seenFlags; seenFlags[i] = sig; if (old && s.phase === 'done') return; const who = v.robot === undefined || (setup?.robots.length ?? 1) < 2 ? '' : v.robot === you() ? 'You, ' : `${nameOf(v.robot)}, `;
    flag(`${who}${v.rule}: ${v.text}${v.consequence ? `. ${v.consequence}` : ''}`, v.alliance);
  });
  if (preview === null) drawStacks(el.goals, s);
  if (preview === null && tab === 'routine' && myRunner() && r?.ran != null && s.phase !== 'ready') timeline.mark(r.ran);
  if (before !== s.phase) {
    drawRun(); if (s.phase === 'done') { showScrub(); if (setup && setup.kind !== 'practice' && tab !== 'routine') showResult(true); } if (s.phase === 'done' || tab === 'match') drawPanel();
    if (s.phase === 'pause') { const who = s.bonus.red && s.bonus.blue ? 'Both alliances share the bonus.' : s.bonus.red ? 'Red gets the bonus.' : s.bonus.blue ? 'Blue gets the bonus.' : 'No bonus.', got = (['red', 'blue'] as Alliance[]).filter(a => s.awp[a]), me = setup!.robots[you()].alliance, c = s.awpNow?.[me]; flag(s.awp[me] ? 'You earned the Autonomous Win Point (AWP).' : `No AWP: ${c ? lacks(c) : 'not all conditions were met'}.`, s.awp[me] ? me : 'warn'); count = { left: 3, beat: 1, text: `Autonomous over. ${who} ${got.length ? `${got.map(a => WINS[a]).join(' and ')} earned the AWP.` : 'Nobody earned the AWP.'} Driver control next.`, then: () => send({ t: 'resume' }) }; }
    else if (count && s.phase !== 'ready') { count = null; endCount(); }
  }
}
let hudAt = 0;
function drawHud() {
  const s = status, r = s?.robots[you()]; if (!r?.motors.length) return; const hot = r.motors.reduce((a, b) => (b.temp > a.temp ? b : a)), v = (l: string, x: string) => h('span', {}, l, h('b', {}, x));
  el.hud.replaceChildren(v('Lift', `${Math.max(0, r.lift).toFixed(1)} in`), v('Speed', `${r.speed.toFixed(0)} in/s`), ...(setup && !hasClaw(setup.robots[you()].config) ? [] : [v('Claw', r.claw ? 'closed' : 'open')]), ...(r.mechs ?? []).map(([n, x]) => v(n, x)), v('Battery', `${r.volts.toFixed(1)} V`), v('Hottest motor', `${hot.temp.toFixed(0)} °C`), ...(r.tipped ? [v('Robot', 'tipped over')] : []), ...(s!.rate < 0.9 * speed && running() && !paused ? [v('Running at', `${(s!.rate).toFixed(1)}×`)] : []));
}
let padUsed = false, overSig = '';
/** Who is doing what, and the key list. Redrawn only when something changed. */
function drawOver() {
  const s = status, u = setup; if (!s || !u) return; const live = (s.phase === 'auton' || s.phase === 'driver') && preview === null && scrub === null, shows = view !== 'build' && !(tab === 'routine' && view === 'plan');
  const w = live && view !== 'build' ? s.warnings?.filter(x => x.robot === you()).sort((a, b) => b.count / b.of - a.count / a.of)[0] : undefined; over.warn.hidden = !w;
  const win = view !== 'build' && preview === null && scrub === null && (s.phase === 'auton' || s.phase === 'pause') && setup ? s.awpNow?.[setup.robots[you()].alliance] : undefined; over.win.hidden = !win; if (win) over.win.replaceChildren(awpList(win, s.phase === 'pause')); if (w) over.warn.replaceChildren(h('b', {}, w.text), h('span', {}, `${Math.min(w.count, w.of).toFixed(1)} of ${w.of} s, ${w.rule}`));
  const me = u.robots[you()].alliance, seats = online.on ? net.lobby?.room?.seats : null, foes = u.robots.filter(r => r.ai && r.alliance !== me).length; let f = 0;
  const who = u.robots.flatMap((r, i) => { const q = seats?.[i]; if (q && i !== you()) return [{ a: r.alliance, name: q.ai ? 'Computer' : q.name ?? '', level: r.alliance === me ? 'Partner' : 'Opponent', doing: q.ai ? (q.name ? driverOf(q) : live ? s.robots[i]?.doing || 'Thinking' : s.phase === 'ready' ? 'Ready' : 'Stopped') : '' }]; if (!r.ai) return []; const foe = r.alliance !== me, name = foe ? `Opponent${foes > 1 ? ` ${++f}` : ''}` : 'Partner'; return [{ a: r.alliance, name, level: LEVELS.find(l => l.id === r.ai)!.name, doing: s.phase === 'ready' ? 'Ready' : live ? s.robots[i]?.doing || 'Thinking' : 'Stopped' }]; }), human = u.kind !== 'skills-auton', list = keyHelp(u.robots[you()].config, !!u.robots[you()].code), keys = shows && tab === 'match' && human && S.keys && s.phase !== 'done' && preview === null, brief = (t: string, by: RegExp) => t.split(by)[0];
  const cam = camera(), steer = !u.robots[you()].code && holonomic(u.robots[you()].config) ? S.controls.steer[cam] : null;
  const sig = JSON.stringify([who, s.phase === 'done', live, padUsed, keys, shows, !!u.robots[0].code, tab, keys && list, keys && actKey('help'), keys && steer && [steer, cam]]); if (sig === overSig) return; overSig = sig;
  over.who.hidden = !who.length || !shows || s.phase === 'done'; over.who.replaceChildren(...who.map(w => h('div', {}, h('i', { class: w.a }), h('b', {}, w.name), h('small', {}, w.level), w.doing && h('span', {}, w.doing))));
  over.keys.classList.toggle('live', live); over.keys.hidden = !keys; if (keys) over.keys.replaceChildren(h('div', { class: 'keys-head' }, h('b', {}, padUsed ? 'Gamepad' : 'Keys'), h('button', { class: 'text', title: actKey('help') ? `${actKey('help')} shows it again` : 'Controls shows it again', onclick: toggleKeys }, actKey('help') ? `Hide (${actKey('help')})` : 'Hide')), h('dl', {}, list.filter(r => !padUsed || r[1]).slice(0, 6).map(r => [h('dt', {}, brief(r[padUsed ? 1 : 0], /, or /)), h('dd', {}, brief(r[2], /[:.]/))])), ...(steer ? [h('p', {}, h('b', {}, steer === 'field' ? 'Field-centric' : 'Robot-relative'), `Forward is ${wayOf(cam, steer)}`)] : []), h('small', {}, 'The rest are under Controls'));

}
const toggleKeys = () => { S.keys = !S.keys; saveStore(S); drawOver(); if (tab === 'match') drawPanel(); };
// ---------- controls under the field ----------
function drawRun() {
  if (online.on) return void el.run.replaceChildren(h('div', { class: 'line' }, h('button', { class: 'act', onclick: () => leaveOnline(true) }, status?.phase === 'done' ? 'Leave' : 'Leave the match'), netInfo));
  const p = status?.phase ?? 'ready', act = running(), soon = !!count && p === 'ready', stops = soon || (act && p !== 'pause'); // yellow is for the way forward, and only where the panel has no yellow button of its own
  swap(el.run, h('div', { class: 'line' },
    h('button', { class: stops ? 'act' : tab === 'robot' || p === 'pause' ? 'main' : 'act start', title: stops ? undefined : 'Starts what is set up on the Match tab', disabled: code.busy, onclick: () => void (soon ? cancelCount() : act && p !== 'pause' ? send({ t: 'stop' }) : start()) }, code.busy ? 'Building…' : soon ? 'Cancel' : p === 'pause' ? 'Go on' : act ? 'End now' : p === 'done' ? 'Run again' : 'Start'),
    h('button', { class: 'act', disabled: !act && !soon, onclick: () => setPaused(!paused) }, paused ? 'Continue' : 'Pause'), h('button', { class: 'act', onclick: () => void reset() }, 'Reset')),
    h('div', { class: 'line' }, h('span', { class: 'lab' }, 'Speed'), h('div', { class: 'seg' }, [0.25, 0.5, 1, 2].map(v => h('button', { 'aria-pressed': String(speed === v), onclick: () => { speed = v; send({ t: 'speed', v }); drawRun(); } }, `${v}×`)))), ...(dirty && act ? [h('div', { class: 'line' }, h('span', { class: 'est' }, 'Reset to use your new settings'))] : []));
}
/** Rebuilds a bar of buttons without losing the place of somebody who uses the keyboard. */
function swap(host: HTMLElement, ...c: Node[]) { const at = document.activeElement, i = at?.matches(':focus-visible') && host.contains(at) ? [...host.querySelectorAll('button')].indexOf(at as HTMLButtonElement) : -1; host.replaceChildren(...c); if (i >= 0) { const l = host.querySelectorAll('button'); l[Math.min(i, l.length - 1)]?.focus({ preventScroll: true }); } }
const cancelCount = () => { count = null; endCount(); drawRun(); if (tab === 'match') drawPanel(); };
let replayButton: HTMLElement | null = null;
function showScrub() {
  const on = status?.phase === 'done' && frames.length > 10 && setup !== null && !resettingNow(); el.scrub.style.display = on ? '' : 'none'; if (!on) return;
  const slider = h('input', { type: 'range', min: 0, max: frames.length - 1, step: 'any', value: String(scrub ?? frames.length - 1), 'aria-label': 'Replay position', oninput: () => { playing = false; endPreview(); seek(+slider.value); } });
  const seek = (i: number) => { scrub = i; const f = frames[Math.floor(i)]; scene.forget(); scene.show(f.buf, frames[Math.min(frames.length - 1, Math.floor(i) + 1)].buf, i % 1); scene.showBeams([]); el.time.textContent = clockText(f.clock); el.phase.textContent = `Replay, ${f.phase.toLowerCase()}`; slider.value = String(i); }; seekTo = seek;
  replayButton = h('button', { class: 'act replay', onclick: () => { endPreview(); if (scrub === null || scrub >= frames.length - 1) seek(0); playing = !playing; } }, 'Play'); el.scrub.replaceChildren(h('b', {}, 'Replay'), replayButton, slider);
}
let seekTo: (i: number) => void = () => {}; const resettingNow = () => frames.length === 0;
function setView(v: View | 'build') { view = v; scene.hidden = v === 'build'; if (v !== 'build') scene.setView(v); builder.show(v === 'build'); swap(el.views, h('div', { class: 'seg', role: 'group', 'aria-label': 'Camera' }, [...(tab === 'robot' ? [['build', 'Build'] as [View | 'build', string]] : []), ...VIEWS].map(([k, t]) => h('button', { 'aria-pressed': String(k === v), onclick: () => setView(k) }, t)))); overlay(); tellSteer(); }
function overlay() { el.line.toggleAttribute('hidden', tab !== 'routine'); const on = tab === 'routine' && view === 'plan'; editor.overlay.toggleAttribute('hidden', !on); el.hud.toggleAttribute('hidden', on || view === 'build'); if (on) editor.draw(); }

// ---------- side panels ----------
function drawTabs() { swap(el.tabs, ...([['match', 'Match'], ['routine', 'Routine'], ['code', 'Code'], ['robot', 'Robot']] as [Tab, string][]).filter(([k]) => !SITE || k !== 'code').map(([k, t]) => h('button', { role: 'tab', 'aria-selected': String(tab === k), 'aria-controls': 'panel', tabindex: tab === k ? 0 : -1, onclick: () => openTab(k) }, t))); }
el.tabs.addEventListener('keydown', e => { const l = [...el.tabs.querySelectorAll('button')], i = l.indexOf(document.activeElement as HTMLButtonElement), to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: l.length - 1 }[e.key]; if (i < 0 || to === undefined) return; e.preventDefault(); e.stopPropagation(); l[(to + l.length) % l.length].click(); el.tabs.querySelector<HTMLElement>('[aria-selected=true]')?.focus(); });
function openTab(k: Tab) { const was = tab; tab = k; if (k !== 'routine') { endPreview(); if (scrub !== null) seekTo(scrub); } else if (was !== k) rehearse(); drawTabs(); drawPanel(); drawRun(); el.panel.scrollTop = 0; setView(k === 'routine' ? 'plan' : k === 'robot' ? (running() || online.on ? (view as View) : 'build') : view === 'plan' || view === 'build' ? 'driver' : view); if (k === 'code') void listProjects(); }
// Editing a field and then pressing Tab or a button redraws the panel in the middle of that press. Keep the press working.
let pressing = false, owed = false, lastFocus: HTMLElement | null = null; const settle = () => { pressing = false; if (owed) { owed = false; drawPanel(); } };
el.panel.addEventListener('focusin', e => { lastFocus = e.target as HTMLElement; }); el.panel.addEventListener('pointerdown', () => { pressing = true; }, true); for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => setTimeout(settle), true);
el.panel.addEventListener('change', e => { if (e.target instanceof HTMLSelectElement) pressing = false; }, true); addEventListener('blur', () => settle());
let tabbed = 0; addEventListener('keydown', e => { tabbed = e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : 0; }, true); addEventListener('pointerdown', () => { tabbed = 0; }, true);
function drawPanel() {
  if (pressing) { owed = true; return; }
  const top = el.panel.scrollTop, stops = () => [...el.panel.querySelectorAll<HTMLElement>('input,select,button')], from = document.activeElement === document.body && tabbed ? lastFocus : (document.activeElement as HTMLElement), was = stops().indexOf(from!), name = from?.getAttribute('aria-label');
  const p = { match: () => (online.open ? onlinePanel() : matchPanel()), routine: routinePanel, code: codePanel, robot: () => bots.draw() }[tab]();
  el.panel.replaceChildren(...[p].flat().filter((x): x is HTMLElement => !!x)); el.panel.scrollTop = top; if (tab === 'robot') bots.live();
  if (was >= 0) { const l = stops(), same = l[was]?.getAttribute('aria-label') === name ? l[was] : l.find(x => name && x.getAttribute('aria-label') === name); (same ?? l[Math.min(was, l.length - 1)])?.focus({ preventScroll: true });
    if (tabbed) { const d = tabbed; setTimeout(() => { const at = document.activeElement, n = stops(); if (at === document.body || n.indexOf(at as HTMLElement) === was) n[was + d]?.focus(); }); } } // Tab was already on its way to a control that has just been replaced
}
const set = (f: () => void) => () => { f(); touch(); drawPanel(); };
const KINDS: [MatchKind, string][] = [['practice', 'Free practice, no clock'], ['h2h', 'Head-to-Head match'], ['skills-driver', 'Driving Skills'], ['skills-auton', 'Autonomous Skills']];
const opened = new Set<string>();
/** A section that stays folded until wanted. */
const fold = (id: string, title: string, ...c: Parameters<typeof section>[1][]) => h('details', { open: opened.has(id), ontoggle: (e: Event) => { if ((e.target as HTMLDetailsElement).open) opened.add(id); else opened.delete(id); } }, h('summary', {}, title), c);
/** The camera view that decides how the robot drives. The builder has no camera of its own. */
const camera = (): View => (view === 'build' ? 'driver' : view);
/** What forward means in this view, for the panel. Empty when it does not depend on the view. */
const steerNote = h('p', { class: 'fine', hidden: true });
function tellSteer() { const on = S.control === 'builtin' && holonomic(myRobot(S)), v = camera(); steerNote.hidden = !on; if (on) steerNote.textContent = `In the ${VIEWS.find(q => q[0] === v)![1]} view, forward is ${wayOf(v, S.controls.steer[v])}. Change controls sets this for each view.`; }
const controlsFold = () => fold('controls', 'Controls', h('p', {}, S.control === 'code' ? 'Your opcontrol() decides what each button does. The keyboard or a gamepad stands in for these V5 controller buttons.' : 'Drive with the keyboard, any gamepad or a V5 controller. Every key and button can be changed.'), h('div', { class: 'btns' }, h('button', { class: 'act', onclick: () => controls.open() }, 'Change controls')), steerNote, check(S.keys, 'Show the keys on the field', () => toggleKeys()), h('table', {}, h('tbody', {}, h('tr', {}, ['Keyboard', S.control === 'code' ? 'Controller' : 'Gamepad', 'Action'].map(t => h('th', {}, t))), keyHelp(myRobot(S), S.control === 'code').map(r => h('tr', {}, h('td', {}, h('kbd', {}, r[0])), h('td', {}, r[1]), h('td', {}, r[2]))))));
function loadsFold(side: Alliance, wide = false) {
  const mine = LOADERS.map((l, i) => ({ ...l, i })).filter(l => l.alliance === side), inv = status?.loads[side];
  const box = (...c: Parameters<typeof section>[1][]) => (wide ? section('Match loads', c) : fold('loads', 'Match loads', c));
  return box(h('p', {}, inv ? `Left for ${side}: ${[[inv.R, 'red pin'], [inv.B, 'blue pin'], [inv.Y, 'yellow pin'], [inv.cups, 'cup']].filter(x => x[0]).map(([n, w]) => `${n} ${w}${n === 1 ? '' : 's'}`).join(', ') || 'nothing'}.` : ''),
      row('Load', select(S.load.item, [['both', 'Cup with a pin on top'], ['pin', 'Pin'], ['cup', 'Cup']], v => { S.load.item = v; saveStore(S); }, 'Load')),
      row('Pin colour', select(S.load.color, [['any', 'Next one'], ['R', 'Red and yellow'], ['B', 'Blue and yellow'], ['Y', 'Yellow']], v => { S.load.color = v; saveStore(S); }, 'Pin colour')),
      check(S.load.flip, 'Yellow half up', v => { S.load.flip = v; saveStore(S); }), check(S.load.grayUp, 'Gray half of the cup up', v => { S.load.grayUp = v; saveStore(S); }),
      h('div', { class: 'btns two' }, mine.map((l, k) => [h('button', { class: 'act', onclick: () => load(l.i) }, `Load ${k ? 'upper' : 'lower'}`), holdButton(`Raise ${k ? 'upper' : 'lower'}`, l.i)])));
}
// ---------- matches over the network ----------
const netInfo = h('span', { class: 'delay' });
const net: NetClient = new NetClient({
  changed: () => {
    const v = net.lobby, r = v?.room, sig = JSON.stringify([net.state, !!v?.queue, r?.phase, r?.code]), news = sig !== netSig; if (news && r && r.phase === 'wait' && !r.private && r.left !== null && !JSON.parse(netSig || '[]')[2]) { flag('Match found. Press Ready.', 'warn'); online.open = true; openTab('match'); } netSig = sig;
    if (online.on && (net.state === 'closed' || net.state === 'off' || (net.state === 'on' && v && (!r || r.phase === 'wait')))) endOnline(); if (news && online.on) drawRun(); if (news && (r ?? v?.queue) && r?.phase !== 'play') toPanel(); arrive(playHost);
    if (tab === 'match' && online.open && (news || !typing())) drawPanel();
  },
  match: m => void scene.loaded.then(() => { if (net.state === 'on' && net.lobby?.room !== null) beginOnline(m); }), frame: m => { if (!online.on) return; front?.frame(m.time, m.buf); onFrame(m); }, note: t => flag(t, 'warn'),
  delay: () => { netInfo.textContent = `Delay ${Math.round(net.rtt)} ms`; netInfo.title = `The time a message takes to the ${WEB ? 'page that runs the match' : 'server'} and back`; },
}), playHost: PlayHost = { net, store: () => S, robot: () => myRobot(S), save: () => saveStore(S), redraw: () => drawPanel(), warn: t => flag(t, 'warn'), home: !SITE, pickRobot: i => { S.robot = i; bots.forget(); touch(); drawPanel(); }, leave: () => leaveOnline(true) };
let netSig = ''; addEventListener('hashchange', () => { if (/room=|join=/.test(location.hash)) { online.open = true; openTab('match'); if (net.state === 'on' && !WEB) arrive(playHost); else net.connect(S.net.name); } });
function openOnline() { online.open = true; net.connect(S.net.name); }
/** In a narrow window the panel is below the field, out of sight. */
const toPanel = (on = true) => { if (innerWidth <= 820) (on ? el.tabs : document.body).scrollIntoView({ block: 'start' }); };
/** Shows the match that the server has set up. */
function beginOnline(m: { setup: Setup; ready: Extract<FromWorker, { t: 'ready' }>; startsIn: number }) {
  if (!online.on) worker.postMessage({ t: 'pause', on: true } satisfies ToWorker); clearTimeout(resetTimer); resetting++; endPreview(); online.on = online.open = true; paused = false; count = null; endCount(); showResult(false); playing = false; scrub = null; frames = []; path = []; seenFlags = []; status = null; setup = m.setup; lastPad = ''; el.flags.replaceChildren();
  scene.alliance = setup.robots[you()].alliance; scene.setup(m.ready, setup.robots, setup.bare, you()); cover.remove(); const f = (front = new Front(setup, m.ready, you())); scene.bend = (b, time, dt) => f.bend(b, time, performance.now(), dt, { delay: net.rtt, trail: net.clock.trail }, status, !net.lobby?.room?.seats.find(s => s.you)?.ai && net.state === 'on'); showScrub(); if (tab !== 'match') openTab('match'); setView(view === 'build' || view === 'plan' ? 'driver' : view); (document.activeElement as HTMLElement)?.blur();
  if (m.startsIn > 0.3) count = { left: m.startsIn, beat: m.startsIn / 3, text: `You are ${setup.robots[you()].alliance}. ${setup.skipAuton ? 'Driver control, 1:45.' : 'Autonomous first, 0:15.'}`, then: () => {} }; drawRun(); drawPanel(); toPanel(false);
}
/** Back to the field of this page. */
function endOnline() { online.on = false; front = scene.bend = null; online.stale = true; status = null; count = null; endCount(); showResult(false); frames = []; scrub = null; playing = false; lastPad = ''; showScrub(); worker.postMessage({ t: 'pause', on: false } satisfies ToWorker); drawRun(); void reset(); }
function leaveOnline(ask = false) { if (ask && net.lobby?.room?.phase === 'play' && !confirm(net.house?.friends ? 'Leave the match? It runs in this page, so it ends for your friends too.' : 'Leave the match? The computer drives your robot from here on.')) return; if (net.state === 'on' && !WEB) net.send({ t: 'leave' }); else { net.quit(); online.open = SITE && !WEB; drawPanel(); } }
function onlinePanel() {
  const idle = !net.lobby?.room && !net.lobby?.queue, back = idle && h('button', { class: 'text back', onclick: () => { net.quit(); online.open = false; drawPanel(); } }, 'Back to single player');
  return [back && h('div', { class: 'links' }, back), ...playPanel(playHost), online.on && setup && loadsFold(setup.robots[you()].alliance, true), controlsFold()].filter(x => !!x) as HTMLElement[];
}
setInterval(() => { if (!online.on) return; if (!document.hidden) net.again(); if (net.state === 'on' && status && status.phase !== 'done' && net.silent > 1000) netInfo.textContent = `Nothing from the ${WEB ? 'room' : 'server'} for ${Math.round(net.silent / 1000)} s`; }, 200);
document.addEventListener('visibilitychange', () => { if (document.hidden && online.on) net.drive({ axes: [0, 0, 0, 0], buttons: 0, face: null }); lastPad = ''; });
function matchPanel() {
  const skills = S.kind.startsWith('skills'), side = skills ? 'red' : S.alliance;
  const pose = (p: { x: number; y: number; heading: number }) => [number(p.x, v => { p.x = v; touch(); }, { min: -63.5, max: 63.5, label: 'x' }), number(p.y, v => { p.y = v; touch(); }, { min: -63.5, max: 63.5, label: 'y' }), number(p.heading, v => { p.heading = v; touch(); }, { label: 'heading' })];
  const vs = S.kind === 'h2h', card = vs ? S.quick || 'own' : S.kind === 'practice' ? 'free' : 'skills', team = otherRobots(S), busy = running() || !!count, level = LEVELS.find(l => l.id === S.level)!;
  if (busy && setup && setup.kind !== 'practice') { // nothing that sets up a match can change it now, so only what helps while driving is left
    const me = setup.robots[you()], pause = status?.phase === 'pause', foe = setup.robots.find(r => r.ai && r.alliance !== me.alliance)?.ai, mates = setup.robots.filter(r => r.alliance === me.alliance).length, them = setup.robots.length - mates;
    return [h('section', { class: 'quick' }, h('div', { class: 'live-head' }, h('h2', {}, setup.kind !== 'h2h' ? KINDS.find(k => k[0] === setup!.kind)![1] : them ? `${mates} v ${them}${foe ? `, ${LEVELS.find(l => l.id === foe)!.name.toLowerCase()}` : ''}` : 'Head-to-Head match'), setup.kind === 'h2h' && h('span', { class: me.alliance }, `You are ${me.alliance}`)), h('p', {}, me.config.name),
      h('button', { class: `${pause ? 'main' : 'act'} big-start`, onclick: () => void (count && !running() ? cancelCount() : pause ? start() : send({ t: 'stop' })) }, !running() ? 'Cancel' : pause ? 'Start driver control' : 'End now')), setup.kind !== 'skills-auton' && loadsFold(me.alliance, true), controlsFold()].filter(x => !!x) as HTMLElement[];
  }
  const choose = (k: Quick | 'free' | 'skills' | 'net') => set(() => { if (k === 'net') { openOnline(); return; } if (k === 'free') S.kind = 'practice'; else if (k === 'skills') S.kind = 'skills-driver'; else { if (!S.quick || S.kind !== 'h2h') S.skipAuton = S.control === 'builtin' && !S.useRoutine && !S.autonAi; S.kind = 'h2h'; S.quick = k; } });
  const cards: [Quick | 'free' | 'skills' | 'net', string, string][] = [['duel', '1 v 1', 'Against the computer'], ['team', '2 v 2', 'With a computer partner'], ['free', 'Free practice', 'No clock, no opponents'], ['skills', 'Skills', 'One minute, best score'], WEB ? ['net', 'Play with friends', 'Send one link. Nothing to install'] : ['net', 'Multiplayer', 'Against other people, over the network']];
  const moved = myStart(S), auton = S.useRoutine ? 'r' : vs && S.skipAuton ? 's' : vs && S.autonAi ? 'c' : 'n', bot = (k: number, label: string) => row(label, select(S.robots.some(r => r.name === S.aiRobots[k]) ? S.aiRobots[k] : '', [['', 'Built-in X-drive'], ...S.robots.map(r => [r.name, r.name] as [string, string])], v => set(() => { S.aiRobots[k] = v; })(), label));
  return [
    h('section', { class: 'quick' }, h('div', { class: 'cards' }, cards.map(([k, t, d]) => h('button', { 'aria-pressed': String(card === k), onclick: choose(k) }, h('b', {}, t), h('span', {}, d)))),
      card === 'own' && h('p', {}, `Your own match with ${team.length ? `${team.length} other robot${team.length > 1 ? 's' : ''}` : 'no other robots'}. Set it up below.`),
      vs && S.control === 'builtin' && h('button', { class: 'text', title: 'Two drift tanks of your alliance, each with its own routine, for up to 100 points', onclick: pairUp }, 'Set up the 100-point autonomous'),
      skills && S.control === 'builtin' && !(S.kind === 'skills-auton' && myRunner() && isSkills(routine())) && h('button', { class: 'text', title: 'A small X-drive and a routine for the whole minute: 18 pins, three toggles and the midfield', onclick: skillsUp }, 'Set up the autonomous run, up to 188 points'),
      (vs && !!S.quick) && [h('div', { class: 'seg levels', role: 'group', 'aria-label': 'Level' }, LEVELS.map(l => h('button', { 'aria-pressed': String(S.level === l.id), onclick: set(() => { S.level = l.id; }) }, l.name))), h('p', { class: 'about' }, level.about)],
      !skills && vs && row('You play', h('div', { class: 'seg sides' }, (['red', 'blue'] as Alliance[]).map(a => h('button', { class: a, 'aria-pressed': String(S.alliance === a), onclick: set(() => { if (S.alliance !== a) S.start = turned(S.start); S.alliance = a; }) }, WINS[a])))),
      S.robots.length > 1 && row('Your robot', select(String(S.robot), S.robots.map((r, i) => [String(i), r.name]), v => { S.robot = +v; bots.forget(); touch(); drawPanel(); }, 'Robot')),
      vs && (S.control === 'builtin' ? row('Autonomous', select(auton, [['s', 'Skip it'], ['c', 'Computer drives my robot'], ['r', `Run ${S.routines[S.current].name}`], ['n', 'My robot stands still']], v => set(() => { S.useRoutine = v === 'r'; S.skipAuton = v === 's'; S.autonAi = v === 'c'; })(), 'Autonomous')) : check(S.skipAuton, 'Skip autonomous', v => set(() => { S.skipAuton = v; })())),
      vs && S.control === 'builtin' && auton === 'c' && aiProblem(myRobot(S)) && h('p', {}, aiProblem(myRobot(S))!),
      moved.bad && h('p', {}, `Your robot cannot start at ${+S.start.x.toFixed(1)}, ${+S.start.y.toFixed(1)}: ${moved.bad}. It starts at ${moved.start.x}, ${moved.start.y} instead.`),
      problems(myRobot(S)).length > 0 && h('p', { class: 'bad' }, 'This robot breaks a rule or has a port conflict. See the Robot tab.'),
      h('button', { class: `${busy && status?.phase !== 'pause' ? 'act' : 'main'} big-start`, disabled: code.busy, onclick: () => void (count && !running() ? cancelCount() : running() && status?.phase !== 'pause' ? send({ t: 'stop' }) : start()) }, busy ? (running() ? (status?.phase === 'pause' ? 'Start driver control' : 'End now') : 'Cancel') : vs ? 'Start match' : skills ? 'Start skills run' : 'Start practice')),
    fold('setup', 'Setup', row('Mode', select(S.kind, KINDS, v => set(() => { S.kind = v; if (v === 'h2h') S.quick = ''; })(), 'Mode')),
      !skills && !vs && row('Alliance', select(S.alliance, [['red', 'Red'], ['blue', 'Blue']], v => set(() => { if (S.alliance !== v) S.start = turned(S.start); S.alliance = v; })(), 'Alliance')),
      !SITE && row('Robot runs', select(S.control, [['builtin', 'Built-in controls'], ['code', 'My PROS code']], v => set(() => { S.control = v; })(), 'Robot runs')),
      S.control === 'builtin' && !vs && row('Autonomous', select(S.useRoutine ? 'r' : 'n', [['n', 'Nothing'], ['r', `Routine: ${S.routines[S.current].name}`]], v => set(() => { S.useRoutine = v === 'r'; })(), 'Autonomous')),
      S.kind === 'practice' && check(S.bare, 'Clear floor: no goals, pins or cups', v => set(() => { S.bare = v; })()),
      S.control === 'code' && S.kind === 'practice' && row('Code mode', select(S.practice, [['driver', 'opcontrol()'], ['auton', 'autonomous()']], v => set(() => { S.practice = v; })(), 'Code mode')),
      !(S.useRoutine && S.control === 'builtin') && row('Start x, y, facing', h('div', { class: 'pose3' }, pose(S.start)))),
    loadsFold(side),
    lastDrive && status?.phase === 'done' ? section('Last drive', h('p', {}, 'Save it, and another robot can repeat it while you practise.'), h('button', { class: 'act', onclick: set(() => { const r = lastDrive!.setup.robots[0]; S.drives.push({ name: `Drive ${S.drives.length + 1}`, alliance: r.alliance, start: r.start, frames: lastDrive!.frames }); lastDrive = null; }) }, 'Save this drive')) : null,
    vs && S.quick ? fold('others', 'Computer robots', S.quick === 'team' && bot(0, 'Partner'), bot(1, S.quick === 'team' ? 'Opponent 1' : 'Opponent'), S.quick === 'team' && bot(2, 'Opponent 2'), h('p', {}, 'For different levels, start positions or robots that run your routines, set them up yourself.'), h('button', { class: 'act', onclick: set(() => { if (!S.others.length) S.others = structuredClone(team); S.quick = ''; }) }, 'Set up robots myself'))
    : !skills ? fold('others', 'Other robots', S.others.length ? S.others.map((o, i) => h('div', { class: 'step' }, h('div', { class: 'step-head' }, h('b', {}, `Robot ${i + 2}`), iconButton('close', 'Remove robot', set(() => { S.others.splice(i, 1); }))),
      row('Alliance', select(o.alliance, [['red', 'Red'], ['blue', 'Blue']], v => set(() => { o.alliance = v; o.start = turned(o.start); })(), 'Alliance')),
      (S.robots.length > 1 || o.does === 'ai') && row('Robot', select(o.robot && S.robots.some(r => r.name === o.robot) ? o.robot : '', [['', o.does === 'ai' ? 'Built-in X-drive' : 'Same as mine'], ...S.robots.map(r => [r.name, r.name] as [string, string])], v => set(() => { o.robot = v; })(), 'Robot')),
      row('It will', select(o.does === 'still' ? 'still' : o.does === 'ai' ? `ai:${o.level ?? S.level}` : `${o.does}:${o.name}`, [['still', 'Stand still'], ...LEVELS.map(l => [`ai:${l.id}`, `Play, ${l.name.toLowerCase()}`] as [string, string]), ...S.routines.map(r => [`routine:${r.name}`, `Run ${r.name}`] as [string, string]), ...S.drives.map(d => [`drive:${d.name}`, `Repeat ${d.name}`] as [string, string])], v => set(() => { const k = v.indexOf(':'); o.does = (k < 0 ? 'still' : v.slice(0, k)) as Other['does']; if (o.does === 'ai') { o.level = v.slice(k + 1) as Other['level']; o.name = ''; } else o.name = k < 0 ? '' : v.slice(k + 1); })(), 'Behaviour')),
      (o.does === 'still' || o.does === 'ai') && row('x, y, facing', h('div', { class: 'pose3' }, pose(o.start))))) : h('p', {}, 'None. Add a partner or opponents to practise around.'),
      S.others.length < 3 && h('button', { class: 'act', onclick: set(() => { const spots: Other[] = [{ alliance: 'red', does: 'still', name: '', start: { x: -6, y: -60, heading: 0 } }, { alliance: 'blue', does: 'still', name: '', start: { x: 60, y: 6, heading: 270 } }, { alliance: 'blue', does: 'still', name: '', start: { x: 6, y: 60, heading: 180 } }]; const o = spots[S.others.length]; if (S.alliance === 'blue') { o.alliance = o.alliance === 'red' ? 'blue' : 'red'; o.start = turned(o.start); } S.others.push(o); }) }, icon('plus'), 'Add robot')) : null,
    controlsFold(),
    fold('backup', 'Backup', h('p', {}, 'Routines, drives, robots and CAD are saved in this browser only.'), h('div', { class: 'btns' }, h('button', { class: 'act', onclick: async () => save('override-sim.json', JSON.stringify({ ...S, cadFiles: await packCad(cadIds()) })) }, 'Save to a file'), h('button', { class: 'act', onclick: () => pickFile(async t => { try { const { cadFiles, ...v } = JSON.parse(t); if (!Array.isArray(v.routines)) throw 0; if (cadFiles) await unpackCad(cadFiles); S = revive(v); editor.forget(); bots.forget(); touch(); drawPanel(); } catch { flag('That file is not an Override Sim backup.', 'warn'); } }) }, 'Load from a file'))),
    FAN(),
  ].filter(x => x !== null) as HTMLElement[];
}
const load = (i: number) => { const l = S.load; send({ t: 'load', loader: i, item: l.item, color: l.color, flip: l.flip, grayUp: l.grayUp }); };
const holdButton = (t: string, i: number) => { const up = (v: boolean) => () => send({ t: 'sleeve', loader: i, up: v }); return h('button', { class: 'act', title: 'Hold to keep it raised', onpointerdown: up(true), onpointerup: up(false), onpointerleave: up(false) }, t); };
const save = (name: string, text: string) => { const a = h('a', { href: URL.createObjectURL(new Blob([text])), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
const pickFile = (f: (t: string) => void) => { const i = h('input', { type: 'file', accept: '.json' }); i.onchange = async () => { const x = i.files?.[0]; if (x) f(await x.text()); }; i.click(); };

const MOD = /Mac|iP/.test(navigator.platform) ? '⌘' : 'Ctrl';
const swapRoutine = (i: number) => { S.current = i; tuner.forget(); rival = null; second.forget(); editor.forget(); path = []; trials.list = []; endPreview(); timeline.time = 0; rehearser.forget(); touch(); rehearse(); drawPanel(); overlay(); };
async function runRoutine(from = 0) { endPreview(); S.control = 'builtin'; S.useRoutine = true; if (S.kind === 'skills-driver') S.kind = 'practice'; saveStore(S); if (await reset()) { send({ t: 'start', from }); (document.activeElement as HTMLElement)?.blur(); } }
function routinePanel() {
  const r = routine(), R = rehearser.result, sel = editor.selected, copy = (x: typeof r, name: string) => { S.routines.push({ ...structuredClone(x), name }); swapRoutine(S.routines.length - 1); }, bring = (l: Routine[]) => { for (const x of l) S.routines.push({ ...x, name: fresh(x.name) }); swapRoutine(S.routines.length - l.length); flag(l.length === 1 ? 'The routine was added.' : `${l.length} routines were added.`, 'info'); }, limit = LIMIT(), late = R && limit && (!R.finished || R.time > limit);
  const rename = (e: Event) => { const n = (e.target as HTMLInputElement).value.trim(); if (n && !S.routines.some(x => x !== r && x.name === n)) { for (const o of S.others) if (o.does === 'routine' && o.name === r.name) o.name = n; r.name = n; } else if (n) flag('Another routine already has that name.', 'warn'); touch(); drawPanel(); };
  const fact = (big: string, small: string) => h('div', {}, h('b', {}, big), h('span', {}, small));
  const off = R ? Math.hypot(R.odom[0] - R.path.at(-1)![0], R.odom[1] - R.path.at(-1)![1]) : 0;
  const aw = R && S.kind === 'h2h' ? R.look.findLast(l => l.at <= 15.01 && l.status.awpNow)?.status.awpNow?.[blue() ? 'blue' : 'red'] : undefined;
  return [section('Routine', h('div', { class: 'bar' }, select(String(S.current), S.routines.map((x, i) => [String(i), x.name]), v => swapRoutine(+v), 'Open routine'), iconButton('undo', 'Undo', () => editor.undo(), !editor.canUndo), iconButton('redo', 'Redo', () => editor.redo(), !editor.canRedo)),
      row('Name', h('input', { type: 'text', value: r.name, maxlength: 60, 'aria-label': 'Name', onchange: rename })),
      R && h('div', { class: `sum${rehearser.busy ? ' busy' : ''}` }, fact(`${R.time.toFixed(1)} s`, limit ? `of ${limit} s` : 'to finish'), fact(String(mine(R)), `${mine(R) === 1 ? 'point' : 'points'}${R.red + R.blue - mine(R) > 0 && !S.kind.startsWith('skills') ? `, ${R.red + R.blue - mine(R)} for ${blue() ? 'red' : 'blue'}` : ''}`), aw && fact(aw.ok ? '✓ AWP' : 'No AWP', aw.ok ? 'on its own' : `needs ${aw.needHalves} halves, ${aw.needGoals} goals`), fact(`${off.toFixed(1)} in`, 'odometry error')),
      aw && !aw.ok && h('p', {}, `For the AWP it lacks: ${lacks(aw)}.`), late ? (R.steps[r.steps.findLastIndex(s => !s.off)] && !R.steps.some(l => l?.stop) && R.time <= limit + 0.1 ? h('p', { class: 'fact' }, `The ${limit} s end during its last step. What it scored until then counts.`) : h('p', { class: 'bad' }, `This routine does not finish within ${limit} s.`)) : null, R && R.violations.length > 0 && h('p', { class: 'bad' }, `Breaks ${[...new Set(R.violations.map(v => v.rule))].join(', ')}: ${R.violations[0].text}`),
      h('div', { class: 'btns' }, h('button', { class: 'main', onclick: () => void runRoutine() }, 'Run routine'), sel > 0 && h('button', { class: 'act', title: 'Skips ahead to the chosen step, then runs at normal speed', onclick: () => void runRoutine(sel) }, 'Run from this step'), h('button', { class: 'act', onclick: () => showExport(r, myRobot(S), save) }, 'Export')),
      h('div', { class: 'links' }, h('button', { class: 'text', onclick: () => copy({ name: '', start: r.start, steps: [] }, fresh('Routine')) }, 'New'), h('button', { class: 'text', title: 'From a file, a LemLib path or code', onclick: () => showImport(r, myRobot(S), bring) }, 'Import'), inPair(r) && h('button', { class: 'text', title: 'Two compact drift tanks of one alliance, one for each routine of the pair', onclick: pairUp }, 'Set up both robots'), isSkills(r) && h('button', { class: 'text', title: 'Picks its robot and Autonomous Skills on the Match tab', onclick: skillsUp }, 'Set up the skills run'), h('button', { class: 'text', onclick: () => copy(r, fresh(r.name)) }, 'Duplicate'), h('button', { class: 'text', title: 'Makes a copy for the other half of your side of the field', onclick: () => copy(mirrored(r), fresh(`${r.name} mirrored`)) }, 'Mirror'), h('button', { class: 'text', disabled: S.routines.length < 2, onclick: () => { if (!confirm(`Delete "${r.name}"?`)) return; S.routines.splice(S.current, 1); swapRoutine(Math.max(0, S.current - 1)); } }, 'Delete'))),
    section('Steps', h('p', {}, 'Click the field to add a point after the chosen step. Click a pin, cup, goal or toggle for what the robot can do with it.', blue() ? ' Coordinates are written for red; blue runs them turned half way round.' : ''),
      h('details', { class: 'how', open: opened.has('how'), ontoggle: (e: Event) => { if ((e.target as HTMLDetailsElement).open) opened.add('how'); else opened.delete('how'); } }, h('summary', {}, 'More ways to edit on the field'), h('dl', {}, [['Drag a point', 'Moves it'], ['Drag its knob', 'Turns the robot'], ['Alt and click a piece', 'Lines the robot up on that pin or cup'], ['Arrow keys', 'Move the chosen point'], ['Hold Shift', 'Finer steps, or choose several steps'], [`${MOD} ↑ ↓`, 'Choose the step before or after'], ['Alt ↑ ↓', 'Move the chosen step'], [`${MOD} C, X, V, D`, 'Copy, cut, paste, duplicate, also into other routines'], [`${MOD} A`, 'Choose all steps'], ['+', 'Add a step'], [`${MOD} Z`, 'Undo'], ['Delete', 'Removes the chosen steps']].map(([a, b]) => [h('dt', {}, a), h('dd', {}, b)]))),
      editor.list(), editor.dock()), editor.values(), repeatPanel('routine'), fold('tune', 'Try a range of values', h('div', { id: 'tune' }), tuner.draw()), fold('compare', 'Compare with another version', comparePanel())];
}
/** The open routine beside another one, in numbers and as a line on the field. */
function comparePanel() {
  const r = routine(), R = rehearser.result, Q = rival?.result, line = (what: string, a: string, b: string | undefined) => h('tr', {}, h('th', { scope: 'row' }, what), h('td', {}, a), h('td', {}, b ?? '…')), rules = (x: Rehearsal) => [...new Set(x.violations.map(v => v.rule))].join(', ') || 'none', time = (x: Rehearsal) => (x.finished ? `${x.time.toFixed(1)} s` : 'not done'), d = Q && R ? mine(R) - mine(Q) : 0, dt = Q && R ? R.time - Q.time : 0;
  const others = S.routines.map((x, i): [string, string] => [`r:${i}`, x.name]).filter((x, i) => i !== S.current && S.routines[i].steps.length > 0), at = !rival ? '' : rival.own ? 'then' : `r:${S.routines.findIndex(x => x.name === rival!.of)}`;
  return [h('p', {}, 'Keep the routine as it is now, change it, and see here what the change did. The other run shows as a blue line on the field.'), row('Compare with', select(at, [['', 'Nothing'], ...(rival?.own ? [['then', 'The version you kept'] as [string, string]] : []), ...(R && !rehearser.busy ? [['now', rival?.own ? 'This version, keep it instead' : 'This version, keep it'] as [string, string]] : []), ...others], against, 'Compare with')),
    rival && R && h('table', { class: 'tries' }, h('thead', {}, h('tr', {}, h('td'), h('th', { scope: 'col' }, 'Now'), h('th', { scope: 'col' }, rival.own ? 'Kept' : rival.of))), h('tbody', {}, line('Points', String(mine(R)), Q ? String(mine(Q)) : undefined), line('Time', time(R), Q ? time(Q) : undefined), line('Rules broken', rules(R), Q ? rules(Q) : undefined))),
    second.error && rival && !Q ? h('p', { class: 'bad' }, second.error) : null, Q && R && h('p', { class: 'good' }, d || Math.abs(dt) >= 0.05 ? `Now ${d ? `${Math.abs(d)} ${Math.abs(d) === 1 ? 'point' : 'points'} ${d > 0 ? 'more' : 'less'}` : 'the same points'}${Math.abs(dt) >= 0.05 ? ` and ${Math.abs(dt).toFixed(1)} s ${dt > 0 ? 'slower' : 'faster'}` : ' in the same time'}.` : 'Both do the same.'),
    rival?.own && JSON.stringify([rival.own.start, rival.own.steps]) !== JSON.stringify([r.start, r.steps]) && h('div', { class: 'btns' }, h('button', { class: 'act', onclick: () => { const { start, steps, vars } = structuredClone(rival!.own!); editor.edit(x => { x.start = start; x.steps = steps; if (vars) x.vars = vars; else delete x.vars; }); editor.pick(-1); } }, 'Go back to the kept version'))];
}
const cadIds = () => new Set(S.robots.flatMap(r => r.cad.map(c => c.id)));
const fresh = (base: string) => { if (!S.routines.some(r => r.name === base)) return base; const b = base.replace(/ \d+$/, ''); let i = 2; while (S.routines.some(r => r.name === `${b} ${i}`)) i++; return `${b} ${i}`; };
const stopTrials = () => { trialWorkers.forEach(w => w.terminate()); trialWorkers = []; trials.running = false; };
function repeatPanel(who: 'routine' | 'code') {
  const v = S.vary, L = trials.list, scores = L.map(t => t.red + t.blue ? (trials.setup!.robots[0].alliance === 'red' ? t.red : t.blue) : 0), mean = scores.reduce((a, b) => a + b, 0) / Math.max(1, scores.length), mode = [...new Set(scores)].sort((a, b) => scores.filter(x => x === b).length - scores.filter(x => x === a).length)[0];
  const mx = L.reduce((a, t) => a + t.x, 0) / Math.max(1, L.length), my = L.reduce((a, t) => a + t.y, 0) / Math.max(1, L.length), spread = Math.max(0, ...L.map(t => Math.hypot(t.x - mx, t.y - my)));
  const go = async () => {
    const was = { control: S.control, use: S.useRoutine, practice: S.practice }; S.control = who === 'code' ? 'code' : 'builtin'; if (who === 'routine') S.useRoutine = true; S.practice = 'auton'; const kind = S.kind; if (kind === 'skills-driver' || (kind === 'practice' && who === 'code')) S.kind = 'skills-auton';
    if (who === 'code' && !(await build())) { S.control = was.control; S.practice = was.practice; S.kind = kind; return; }
    const u = makeSetup(S, code.id, true); if (kind === 'practice') u.bare = S.bare; const bad = setupProblem(u); S.kind = kind; S.control = was.control; S.useRoutine = was.use; S.practice = was.practice; if (bad) return flag(bad, 'warn');
    stopTrials(); trials = { running: true, total: v.runs, list: [], setup: u }; const now = trials;
    // Runs do not depend on each other, so several go at once. Each seed gives the same result wherever it runs. Robot programs stay one at a time.
    const n = who === 'code' ? 1 : Math.min(4, v.runs, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2))); let left = n, first = 0, drawn = 0;
    for (let k = 0; k < n; k++) {
      const w = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' }), count = Math.floor(v.runs / n) + (k < v.runs % n ? 1 : 0); trialWorkers.push(w);
      w.onmessage = (e: MessageEvent<FromWorker>) => { if (trials !== now) return; const m = e.data; if (m.t === 'trial') { trials.list.push(m.trial); trials.list.sort((a, b) => a.seed - b.seed); } else if (m.t === 'trialsDone') { w.terminate(); if (!--left) stopTrials(); } else if (m.t === 'error') flag(m.text, 'warn'); else return; if (trials.running && performance.now() - drawn < 150) return; drawn = performance.now(); drawPanel(); overlay(); };
      w.postMessage({ t: 'trials', setup: u, count, first } satisfies ToWorker); first += count;
    }
    drawPanel();
  };
  const watch = async (t: Trial) => { endPreview(); if (await reset({ ...trials.setup!, seed: t.seed })) { send({ t: 'start' }); if (view === 'plan') overlay(); } };
  const spots = [...new Set(scores)].sort((a, b) => b - a), times = L.map(t => t.time).filter(t => t !== null), slow = new Map<number, number>(); for (const t of L) for (const i of t.late) slow.set(i, (slow.get(i) ?? 0) + 1); const steps = trials.setup?.robots[0].routine?.steps;
  return section('Test reliability', h('p', {}, 'Runs the autonomous many times with small random placement errors.'),
    row('Runs', number(v.runs, x => { v.runs = Math.round(x); saveStore(S); }, { min: 1, max: 200, label: 'Runs' })), row('Robot placement', '±', number(v.inches, x => { v.inches = x; saveStore(S); }, { min: 0, max: 6, label: 'Inches' }), h('span', { class: 'unit' }, 'in  ±'), number(v.deg, x => { v.deg = x; saveStore(S); }, { min: 0, max: 20, label: 'Degrees' }), h('span', { class: 'unit' }, '°')), row('Object placement', '±', number(v.objectsMm, x => { v.objectsMm = x; saveStore(S); }, { min: 0, max: 30, label: 'Millimetres' }), h('span', { class: 'unit' }, 'mm')),
    h('div', { class: 'btns' }, trials.running ? h('button', { class: 'act', onclick: () => { stopTrials(); drawPanel(); } }, `Stop (${L.length} of ${trials.total} done)`) : h('button', { class: 'act', disabled: code.busy, onclick: () => void go() }, 'Run the test')),
    L.length > 0 && [h('p', { class: 'good' }, `Average ${mean.toFixed(1)} points. ${scores.filter(x => x === mode).length} of ${L.length} runs scored ${mode}. The robot ended within ${spread.toFixed(1)} in of its average spot.${who === 'routine' && times.length ? ` It took ${Math.min(...times).toFixed(1)} to ${Math.max(...times).toFixed(1)} s.` : ''}`),
      h('div', { class: 'hist', role: 'img', 'aria-label': 'How many runs reached each score' }, spots.map(p => { const n = scores.filter(x => x === p).length; return h('div', {}, h('span', {}, `${p} points`), h('i', { style: `width:${(n / L.length) * 100}%` }), h('span', {}, n)); })),
      [...slow].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([i, n]) => h('p', { class: 'bad' }, `Step ${i + 1}${steps?.[i] ? ` (${say(steps[i], trials.setup?.robots[0].config)})` : ''} ran out of time in ${n} of ${L.length} runs.`)), h('table', {}, h('tbody', {}, h('tr', {}, ['Run', 'Points', 'Ended at', 'Rules', ''].map(t => h('th', {}, t))), L.map((t, i) => h('tr', { title: t.note }, h('td', {}, i + 1), h('td', {}, scores[i], t.note ? ' !' : ''), h('td', {}, `${t.x.toFixed(1)}, ${t.y.toFixed(1)}`), h('td', {}, t.violations.join(', ')), h('td', {}, h('button', { class: 'text', onclick: () => void watch(t) }, 'Watch'))))))]);
}
async function listProjects() { try { projects = await api('/api/projects'); if (!S.project && projects.length) { S.project = projects[0]; saveStore(S); } } catch { code.note = 'Cannot reach the local server. Is "npm start" still running in Terminal?'; } drawPanel(); }
const live = { brain: h('div', { class: 'brain', role: 'img', 'aria-label': 'V5 Brain screen' }), log: h('pre', { class: 'log' }), pad: h('p') };
let codeAt = 0, codeLater = 0;
function drawCodeLive() { if (tab !== 'code') return; clearTimeout(codeLater); const early = 90 - (performance.now() - codeAt); if (early > 0) { codeLater = window.setTimeout(drawCodeLive, early); return; } codeAt = performance.now(); live.brain.textContent = code.screen.join('\n'); const end = live.log.scrollTop + live.log.clientHeight > live.log.scrollHeight - 30; live.log.textContent = code.logs.join('\n') || 'Anything your code prints appears here.'; if (end) live.log.scrollTop = live.log.scrollHeight; const c = code.controller.filter(Boolean); live.pad.textContent = c.length ? `Controller screen: ${c.join(' / ')}` : ''; }
function codePanel() {
  codeAt = 0; setTimeout(() => { codeAt = 0; drawCodeLive(); }); const short = (d: string) => d.split('/').slice(-2).join('/'), all = [...new Set([S.project, ...projects].filter(Boolean))];
  const go = async (m: 'driver' | 'auton') => { S.control = 'code'; S.kind = 'practice'; S.practice = m; saveStore(S); if (await reset()) { send({ t: 'start' }); (document.activeElement as HTMLElement)?.blur(); } };
  // The example only works with its own robot, start position and an empty floor.
  const example = /[\\/]examples[\\/]drift-mpc$/.test(S.project), fits = example && S.bare && myRobot(S).drive.preset === 'tank4' && S.alliance === 'red' && S.start.x === -48 && S.start.y === -24 && S.start.heading === 90 && !S.others.length;
  const fit = () => {
    pickDriftTank();
    Object.assign(S, { alliance: 'red', start: { x: -48, y: -24, heading: 90 }, kind: 'practice', practice: 'auton', bare: true, control: 'code' });
    touch(); drawPanel(); if (S.others.length) flag('Other robots are still on the field. Remove them in the Match tab if they stand in the way.', 'warn');
  };
  return [section('PROS project', h('p', {}, 'Your project is compiled for this Mac and runs against the simulated motors and sensors. Your files are not changed.'),
      row('Project', all.length ? select(S.project, all.map(d => [d, short(d)]), v => { S.project = v; code.id = null; code.errors = []; code.note = ''; touch(); drawPanel(); }, 'Project') : 'None found', h('button', { class: 'text', onclick: async () => { const r = await api('/api/pick', {}).catch(() => null); if (r?.dir) { S.project = r.dir; code.id = null; touch(); drawPanel(); } } }, 'Choose folder')),
      h('div', { class: 'btns' }, h('button', { class: 'main', disabled: code.busy || !S.project, onclick: () => void go('auton') }, 'Run autonomous'), h('button', { class: 'act', disabled: code.busy || !S.project, onclick: () => void go('driver') }, 'Run driver control'), h('button', { class: 'act', disabled: code.busy || !S.project, onclick: () => void build() }, code.busy ? 'Building…' : 'Build')),
      example && !fits && h('div', {}, h('p', {}, 'This example drives an omni-wheel tank on a clear floor.'), h('button', { class: 'act', onclick: fit }, 'Set up robot, start and floor')),
      code.note && h('p', { class: code.errors.length || !code.id ? 'bad' : 'good' }, code.note), code.errors.slice(0, 20).map(e => h('div', { class: 'err' }, e.file && h('b', {}, `${e.file}, line ${e.line}`), e.text))),
    section('Brain screen', live.brain, live.pad), section('Output', live.log), repeatPanel('code'),
    section('Good to know', h('p', {}, 'Start position comes from the Match tab. Ports, wheels and sensors come from the Robot tab and must match your code. Every V5 and 3-wire sensor is simulated. The SD card, optical gestures and radio links are not; using one shows a message in Output.'))];
}
// ---------- running ----------
addEventListener('keydown', e => {
  if (typing() || document.querySelector('dialog[open]')) return;
  if (e.metaKey || e.ctrlKey) {
    const k = e.key.toLowerCase(), plain = !getSelection()?.toString(); if ((tab === 'routine' || tab === 'robot') && k === 'z') { e.preventDefault(); const t = tab === 'robot' ? bots : editor; if (e.shiftKey) t.redo(); else t.undo(); }
    else if (tab === 'routine') { if (k === 'd') { e.preventDefault(); editor.duplicate(); } else if (k === 'a') { e.preventDefault(); editor.all(); } else if (k === 'c' && plain) editor.copy(); else if (k === 'x' && plain) { if (editor.copy()) editor.remove(); } else if (k === 'v') { e.preventDefault(); editor.paste(); } else if (k === 'arrowup' || k === 'arrowdown') { e.preventDefault(); editor.step(k === 'arrowup' ? -1 : 1); } } return;
  }
  if (tab === 'routine' && e.altKey && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) { e.preventDefault(); return editor.carry(e.code === 'ArrowUp' ? -1 : 1); }
  if (e.repeat) return; if (e.code === 'Escape' && !over.card.hidden) return showResult(false); const side = online.on ? setup!.robots[you()].alliance : S.kind.startsWith('skills') ? 'red' : S.alliance, mine = LOADERS.map((l, i) => ({ l, i })).filter(x => x.l.alliance === side).map(x => x.i);
  if (tab === 'routine' && (e.key === '+' || e.key === '=')) return editor.toggleAdd();
  if (tab === 'routine' && e.code === 'Escape' && !document.querySelector('dialog[open]')) editor.pick(-1);
  if (tab === 'routine' && view === 'plan' && !running() && /^Arrow/.test(e.code)) { const k = e.shiftKey ? 0.1 : 0.5, d = { ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, k], ArrowDown: [0, -k] }[e.code]!; editor.nudge(d[0], d[1]); }
  else if (keyAct(e.code)) act(keyAct(e.code)!, mine);
  else if ((e.key === 'Delete' || e.key === 'Backspace') && tab === 'routine') editor.remove();
});
/** A match action, from a key or a button of the controller. */
function act(a: MatchAct, mine: number[]) {
  if (a === 'pause' && !online.on && (running() || count)) setPaused(!paused); else if (a === 'reset' && !online.on) askReset(); else if (a === 'camera') setView(VIEWS[(VIEWS.findIndex(v => v[0] === view) + 1) % VIEWS.length][0]); else if (a === 'help' && tab === 'match') toggleKeys(); else if (a === 'load1') load(mine[0]); else if (a === 'load2') load(mine[1]);
}
/** The window for changing keys and buttons. A match on this computer waits meanwhile. */
const controls = new ControlsPanel({ controls: () => S.controls, robot: () => (online.on && setup ? setup.robots[you()].config : myRobot(S)), view: camera, code: () => (setup && running() ? !!setup.robots[you()].code : S.control === 'code'), changed: () => { saveStore(S); overSig = ''; tellSteer(); }, opened: () => { if (online.on || paused || !(running() || count)) return () => {}; setPaused(true); return () => { if (paused && !online.on) setPaused(false); }; }, closed: () => { if (tab !== 'code') drawPanel(); drawOver(); } });
let askedAt = -9e9;
/** One slip of the finger must not throw a match away. */
function askReset() { if (running() && setup?.kind !== 'practice' && performance.now() - askedAt > 2000) { askedAt = performance.now(); flag(`Press ${padUsed || !actKey('reset') ? 'the reset button' : actKey('reset')} again to reset the match`, 'warn'); } else { askedAt = -9e9; void reset(); } }
/** What stick-up means in this view, as the user chose. Null for tanks and for the user's own code, which decide by themselves. */
const facing = () => { if (!setup || setup.robots[you()].code || !holonomic(setup.robots[you()].config)) return null; const v = camera(); return faceOf(v, S.controls.steer[v], setup.robots[you()].alliance, v === 'free' ? scene.heading : 0); };
addEventListener('keydown', () => { padUsed = false; });
let last = performance.now(), lastPad = '', up = [false, false], padName: string | null = null, invSig = '', stepNow = -2;
/** The first picture can be stamped earlier than this script ran, so no time is negative here. */
function tick(now: number) {
  const dt = Math.max(0, Math.min(0.1, (now - last) / 1000)); last = now; const code0 = !!setup?.robots[you()].code, { pad, name, used } = readPad(dt, { face: facing(), heading: status?.robots[you()]?.heading, tank: !!setup && !holonomic(setup.robots[you()].config), code: code0 }), sig = JSON.stringify(pad); if (sig !== lastPad) { lastPad = sig; send({ t: 'pad', pad }); }
  const mine = LOADERS.map((l, i) => ({ l, i })).filter(x => x.l.alliance === (setup?.robots[you()].alliance ?? 'red')).map(x => x.i); if (!document.querySelector('dialog[open]')) for (const a of padActs()) act(a, mine); else padActs(); (['sleeve1', 'sleeve2'] as const).forEach((k, i) => { const v = holding(k); if (v !== up[i]) { up[i] = v; send({ t: 'sleeve', loader: mine[i], up: v }); } });
  if (name !== padName) { flag(name ? `Controller connected: ${name}` : 'Controller disconnected. Its sticks now read as centred.', 'warn'); padName = name; } el.note.textContent = padName ?? 'Keyboard';
  if (playing && scrub !== null) { let i = Math.floor(scrub); const gap = (k: number) => frames[k + 1].time - frames[k].time, t = frames[i].time + (i < frames.length - 1 ? (scrub % 1) * gap(i) : 0) + dt * speed; while (i < frames.length - 1 && frames[i + 1].time <= t) i++; if (i >= frames.length - 1) { playing = false; seekTo(frames.length - 1); } else seekTo(i + Math.max(0, Math.min(0.999, (t - frames[i].time) / gap(i)))); }
  if (used) padUsed = true; if (!name) padUsed = false;
  if (replayButton && (replayButton.textContent === 'Pause') !== playing) replayButton.textContent = playing ? 'Pause' : 'Play';
  timeline.tick(dt); countDown(dt);
  if (now - hudAt > 100) { hudAt = now; drawHud(); drawOver(); if (tab === 'robot') bots.live(); if (tab === 'routine') editor.live(); const inv = JSON.stringify(status?.loads); if (tab === 'match' && inv !== invSig && !typing()) { invSig = inv; drawPanel(); } if (tab === 'routine' && !editor.overlay.hasAttribute('hidden') && running() && !document.querySelector('.overlay:active')) { editor.draw(); const st = status?.robots[0]?.step ?? -2; if (st !== stepNow) { stepNow = st; el.panel.querySelectorAll('.step').forEach(x => x.classList.toggle('now', +(x as HTMLElement).dataset.step! === st)); } } }
  scene.render(dt, now); builder.render(); requestAnimationFrame(tick);
}
new ResizeObserver(() => { scene.resize(); overlay(); }).observe(el.view);
drawTabs(); setView('driver'); drawPanel(); drawRun();
if (online.open || net.known) openOnline();
scene.loaded.then(() => (online.on ? true : reset())).catch(e => { cover.textContent = `Could not load the field models: ${(e as Error).message}`; });
void pruneCad(cadIds()); if (!SITE) void listProjects(); requestAnimationFrame(tick);
