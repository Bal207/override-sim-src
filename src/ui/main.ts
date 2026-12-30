import { ownErrors, ownField } from '../games/numbers.ts';
import '@fontsource-variable/archivo/standard.css';
import '@fontsource/chakra-petch/latin-500.css';
import '@fontsource/chakra-petch/latin-600.css';
import '@fontsource/chakra-petch/latin-700.css';
import './style.css';
import { IN, LOADERS, type Alliance, type MatchKind } from '../core/field.ts';
import { refOf, sensorAt } from '../core/conds.ts';
import { checkRoutine, isTracker, mirrored, say, type Routine } from '../core/routine.ts';
import { driftProblem } from '../core/drift.ts';
import { aiProblem } from '../core/mechs.ts';
import { DRIFT_ROBOT, DRIFT_SENSORS, motorsOf, freePort, holonomic, problems, type RobotConfig } from '../core/robot.ts';
import { LEVELS } from '../core/ai.ts';
import { MIRRORED } from '../games/registry.ts';
import { current, type Turn } from '../worker/turn.ts';
import type { FromWorker, Rehearsal, Setup, Status, ToWorker, Trial } from '../worker/protocol.ts';
import { Builder } from './builder.ts';
import { lendCad, loadCad, packCad, pruneCad, unpackCad } from './cad.ts';
import { check, h, icon, iconButton, number, row, section, select, type Kid } from './dom.ts';
import type { Pad } from '../core/session.ts';
import { broken, Editor } from './editor.ts';
import { showExport, showImport } from './exchange.ts';
import { Tuner } from './tune.ts';
import { ControlsPanel } from './controls-panel.ts';
import { Tutorial } from './tutorial.ts';
import { VIEWS, faceOf, wayOf, type MatchAct } from './controls.ts';
import { actKey, holding, keyAct, keyFree, keyHelp, padActs, readPad, typing, useControls } from './input.ts';
import { RobotPanel } from './robot-panel.ts';
import { chooseRobot, robotCard, robotLine } from './robot-picker.ts';
import { openStudio, retake } from './portrait.ts';
import { giveFeel } from './feel.ts';
import { loadCards } from './load-cards.ts';
import { startMap } from './start-map.ts';
import { cannotStart } from '../core/start.ts';
import { arrive, driverOf, FAN, playPanel, rematch, requeue, type PlayHost } from './play-panel.ts';
import { NetClient, WEB, invited } from '../net/client.ts';
import { Front } from '../net/lead.ts';
import { FieldScene, type View } from './scene.ts';
import { Replays, takeDrops } from './replay-export.ts';
import { People, signedIn } from './account.ts';
import { bareSetup, Clip, statusOf, type Look, type Replay } from './replay-file.ts';
import { drawStacks } from './stacks.ts';
import { awpList, lacks, missing, taskList } from './awp.ts';
import { uiOf } from './games.ts';
import { GAMES, computerBot, gameOf } from '../games/index.ts';
import type { GameId } from '../games/game.ts';
import { defaults, freshName, loadStore, makeSetup, myRobot, myStart, otherRobots, revive, saveStore, sectionOf, setupProblem, switchGame, turned as turnedIn, type Other, type Quick } from './store.ts';
import { isDark, onTheme, setTheme, theme, type Theme } from './theme.ts';
import { Cheers } from './cheer.ts';
import { Demo } from './demo.ts';
import { effectsOn, setEffects } from './effects.ts';
import { quality, setQuality, type Quality } from './look.ts';
import { Inspector } from './inspector.ts';
import { Rehearser, Timeline } from './timeline.ts';
import { Telemetry } from './telemetry.ts';
import { MatchSound } from './match-sound.ts';
import { soundSettings } from './sound-panel.ts';
import { setSound, sound, ui } from './sound.ts';
import { boot, booted, bootFailed, enterFull, homeButton, homeScreen, isFull, leaveFull, matchMenu, screenOf, setWantsFull, Shell, TITLES, wantsFull, type Entry, type Screen } from './shell.ts';
import { DefaultLoadingManager } from 'three';

type Tab = 'match' | 'routine' | 'code' | 'robot';
let S = loadStore(), tab: Tab = 'match', view: View | 'build' = 'driver', status: Status | null = null, setup: Setup | null = null, paused = false, speed = 1, dirty = false, projects: string[] = [];
let code = { id: null as string | null, busy: false, errors: [] as { file: string; line: number; text: string }[], note: '', logs: [] as string[], screen: [] as string[], controller: [] as string[] };
let trials = { running: false, total: 0, list: [] as Trial[], setup: null as Setup | null }, trialWorkers: Worker[] = [], lastDrive: { frames: number[][]; setup: Setup } | null = null;
/** The recording of the match on the field, once it has begun. */ let rec: Replay | null = null, /** what the scene was last built from */ ready: Extract<FromWorker, { t: 'ready' }> | null = null, /** set while the field shows a replay from a file: puts its CAD away */ viewing: (() => void) | null = null;
let scrub: number | null = null, playing = false, path: [number, number][] = [], readyCount = 0, errorCount = 0;
/** Seconds into the rehearsal shown on the field, or null while the live field shows. */
let preview: number | null = null;
const worker = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' });
/** The page came from the server that lets others in. That one has no code tools. */
const SITE = import.meta.env.PROD; if (SITE) S.control = 'builtin';
/** `on` while the field shows a match that runs on the server. Then only sticks and match loads are sent, and nobody can pause, speed up or reset. */
const online = { on: false, /** the multiplayer card is open */ open: (SITE && !WEB) || location.hash === '#friends' || (WEB && !!invited(location.hash)), /** the local field is not set up again yet */ stale: false };
/** Shows your own robot ahead of the delay. */ let front: Front | null = null;
const send = (m: ToWorker) => { if (!online.on) worker.postMessage(m); else if (m.t === 'pad') { net.drive(m.pad); front?.lead.press(m.pad, performance.now()); } else if (m.t === 'sleeve') net.send(m); else if (m.t === 'bring') net.send(m); else if (m.t === 'load') net.send({ ...m, color: m.color as 'any' }); };
const you = () => setup?.you ?? 0;
/** A start position for the other alliance, in the open game. */ const turned = (p: { x: number; y: number; heading: number }) => turnedIn(p, S.game);
/** The strip under the field, of whichever game the shown match is. */
function strip(s: Status) { const u = uiOf(setup?.game); el.goals.setAttribute('aria-label', u?.stripName ?? 'Stacks on each goal'); el.goals.classList.toggle('other', !!u); if (u) u.strip(el.goals, s); else drawStacks(el.goals, s); }
/** Opens another game. What was set up for the one before stays as it is. */
function openGame(id: GameId, /** also when a match is running: an invitation came */ now = false) { if (id === S.game || online.on) return; const room = now ? null : net.lobby?.room, host = !!room?.seats.some(s => s.you && s.host); if (room && !host) return flag('The host chooses the game', 'warn'); if (running() && !now && setup?.kind !== 'practice' && !confirm('Open another game? This match ends here.')) return drawPanel(); if (paused) setPaused(false); status = null; count = null; endCount(); online.stale = true; /* the old field is not told about any more */ endPreview(); switchGame(S, id); if (SITE) S.control = 'builtin'; path = []; lastDrive = null; rival = null; second.forget(); rehearser.forget(); trials.list = []; timeline.time = 0; editor.forget(); bots.forget(); showResult(false); touch(); void openField(); drawPanel(); overlay(); if (shell.at === 'home') home.draw(); if (host) net.send({ t: 'game', game: id }); else if (!now && net.lobby?.queue) net.send({ t: 'leave' }); }

useControls(() => S.controls); giveFeel();
// ---------- frame of the page ----------
const themeButton = h('button', { class: 'icon', onclick: () => setTheme(isDark() ? 'light' : 'dark') });
const el = { line: h('div', { class: 'line-host' }), red: h('span', {}, '0'), blue: h('span', {}, '0'), redNote: h('small'), blueNote: h('small'), time: h('span', {}, '0:00'), phase: h('small', {}, 'Loading'), note: h('small'), goals: h('div', { class: 'goals', role: 'group', 'aria-label': 'Stacks on each goal' }), hud: h('div', { class: 'hud' }), flags: h('div', { class: 'flags', role: 'status' }), run: h('div', { class: 'run' }), panel: h('div', { class: 'panel', role: 'tabpanel', id: 'panel' }), tabs: h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Areas' }), views: h('div', { class: 'views' }), scrub: h('div', { class: 'scrub' }), view: h('div', { class: 'view' }), clock: h('div', { class: 'clock' }) };
const data = new Telemetry({ onClose: () => showData(false) }), dataButton = h('button', { class: 'act data-button', 'aria-pressed': 'false', title: 'Sensors, motors and battery of your robot, live', onclick: () => showData(!data.on) }, 'Data');
const title = h('span', { class: 'page-title' }), loadsButton = h('button', { class: 'act', 'data-tour': 'loads', onclick: () => drawer(!('drawer' in document.body.dataset)) }, 'Loads'), inspector = h('div', { id: 'inspector' }), home = homeScreen({ games: () => gamePicker(), entries: () => entries(), fan: () => FAN() });
el.clock.append(el.time, el.phase); el.scrub.style.display = 'none';
document.getElementById('app')!.append(
  h('header', {}, h('div', { class: 'brand' }, homeButton(() => go('home')), title, h('button', { class: 'act play-bar', onclick: () => openMenu() }, 'Menu'), el.note), h('div', { class: 'board' }, h('div', { class: 'side red', role: 'group', 'aria-label': 'Red score' }, el.red, el.redNote), el.clock, h('div', { class: 'side blue', role: 'group', 'aria-label': 'Blue score' }, el.blue, el.blueNote)), h('div', { class: 'right' }, el.views, dataButton, h('div', { class: 'play-bar' }, loadsButton), themeButton)),
  h('main', { class: 'stage' }, el.view, h('div', { class: 'bench' }, el.line, el.run, el.goals, el.scrub)), h('aside', {}, h('div', { class: 'drawer-close' }, iconButton('close', 'Close', () => drawer(false))), el.tabs, el.panel), inspector, home.el);
const scene = new FieldScene(el.view), noise = new MatchSound(() => scene.ears, () => you()), cover = h('div', { class: 'cover' }, 'Loading the field…');
const blue = () => !S.kind.startsWith('skills') && S.alliance === 'blue', routine = () => S.routines[S.current], myRunner = () => S.control === 'builtin' && S.useRoutine;
const redrawRoutine = () => { drawPanel(); overlay(); timeline.draw(); inspect(); };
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
  const c = myRobot(S), used = routine().steps.filter(s => !s.off), swings = used.some(s => s.t === 'path' && s.mode === 'swing'), taken = (p: number) => motorsOf(c).some(m => Math.abs(m.def.port) === p) || c.sensors.some(q => q.port === p), why = driftProblem(c);
  const want = DRIFT_SENSORS.filter(q => (q.kind === 'distance' ? used.some(s => s.t === 'fix' && s.at.kind === q.kind && s.at.port === q.port) && !sensorAt(c, refOf(q)) : q.yaw ? why === 'sensor' : swings && !c.sensors.some(s => isTracker(s) && s.yaw % 180 === 0)));
  if (why === 'wheels' || why === 'scrub' || want.some(q => q.kind === 'distance' && taken(q.port))) pickDriftTank(); else for (const q of want) c.sensors.push({ ...structuredClone(q), port: taken(q.port) ? freePort(c) : q.port });
  touch(); rehearse(); redrawRoutine();
}
function pickDriftTank() { const fits = (r: RobotConfig) => !driftProblem(r) && DRIFT_SENSORS.every(q => sensorAt(r, refOf(q))); let k = S.robots.findIndex(r => r.name.startsWith(DRIFT_ROBOT.name) && fits(r)); if (k < 0) k = S.robots.push({ ...structuredClone(DRIFT_ROBOT), name: freshName(S, DRIFT_ROBOT.name) }) - 1; S.robot = k; }
const LIMIT = () => (S.kind === 'h2h' ? 15 : S.kind === 'practice' || S.kind === 'skills-driver' ? null : 60), mine = (r: { red: number; blue: number }) => (blue() ? r.blue : r.red);
const timeline = new Timeline({ routine, robot: () => myRobot(S), rehearser, selected: () => editor.selected, pick: i => editor.pick(i), limit: LIMIT, broken: i => broken(rehearser.result, i, routine().steps, myRobot(S), blue() ? -1 : 1, !S.kind.startsWith('skills')), seek: t => seekPreview(t), score: r => `of ${r.time.toFixed(1)} s, scores ${mine(r)}` }); el.line.append(timeline.el);
/** The column beside the field: what the chosen step does, and all kinds of steps to add. */
const insp = new Inspector(inspector, { routine, robot: () => myRobot(S), selected: () => editor.selected, pick: i => editor.pick(i), result: () => rehearser.result, busy: () => rehearser.busy, mine: s => mine(s), blue, override: () => S.game === 'override', play: (a, b) => { if (!running() && !viewing) { if (view !== 'plan') setView('plan'); timeline.part(a, b); } }, palette: () => editor.palette(), close: () => showInspector(false) });
let inspecting = innerWidth > 1180; const inspect = () => { if (tab === 'routine' && inspecting) insp.draw(); else if (inspector.firstChild) inspector.replaceChildren(); }, showInspector = (on: boolean) => { inspecting = on; inspect(); drawPanel(); };
/** The match a routine is tried in: the one set up on the Set up page, with the robot running this routine. */
const routineSetup = (r?: Routine, vary = false) => { const u = makeSetup({ ...S, ...(r ? { routines: [...S.routines, r], current: S.routines.length } : {}), kind: S.kind === 'skills-driver' ? 'practice' : S.kind, control: 'builtin', useRoutine: true, practice: 'auton' }, null, vary); u.robots = u.robots.filter(r => !r.ai); return u; }; // without the computer players, who never do the same thing twice
function rehearse() { if (!routine().steps.length) rehearser.forget(); else rehearser.ask(() => { const u = routineSetup(); return setupProblem(u) ?? u; }); timeline.draw(); }
/** What the sensors read at the moment of the rehearsal that is shown. */
const previewReadings = () => rehearser.result?.look.findLast(l => l.at <= (preview ?? 0) + 0.01)?.status.robots[0]?.sensors;
function seekPreview(t: number) {
  const r = rehearser.result; if (!r || viewing || running() || r.size !== scene.frameSize) return; preview = t; if (scrub !== null) scrub = null; const n = r.frames.length / r.size, x = Math.min(n - 1, t / r.every), i = Math.floor(x), at = (k: number) => r.frames.subarray(k * r.size, (k + 1) * r.size);
  scene.forget(); scene.show(at(i), at(Math.min(n - 1, i + 1)), x - i); scene.showBeams([]); const l = [...r.look].reverse().find(q => q.at <= t + 1e-6) ?? r.look[0]; strip(l.status); el.time.textContent = clockText(t); el.phase.textContent = 'Rehearsal'; drawScore(l.status);
}
function endPreview() { if (preview === null) return; preview = null; timeline.stop(); if (status) { strip(status); drawScore(status); } }
const bots = new RobotPanel({ store: () => S, changed: () => touch(), redraw: () => { if (tab === 'robot') drawPanel(); builder.draw(); }, robot: () => status?.robots[you()], warn: t => flag(t, 'warn') });
const builder = new Builder({ robot: () => myRobot(S), alliance: () => (S.kind.startsWith('skills') ? 'red' : S.alliance), pick: () => bots.pick, select: p => bots.choose(p), matched: () => bots.matched, changed: done => { if (done) bots.commit(); else if (tab === 'robot') drawPanel(); } });
const over = { corner: h('div', { class: 'corner' }), who: h('div', { class: 'who', hidden: true }), win: h('div', { hidden: true }), warn: h('div', { class: 'warning', role: 'status', hidden: true }), keys: h('div', { class: 'keys', hidden: true }), big: h('div', { class: 'big', role: 'status', hidden: true }), card: h('div', { class: 'result-host', hidden: true }) };
over.corner.append(over.who, over.win);
el.view.append(editor.overlay, h('div', { class: 'low' }, over.keys, el.hud), builder.el, over.corner, over.warn, el.flags, over.big, over.card, data.el, cover);

onTheme(dark => { scene.theme(dark); builder.theme(dark); themeButton.replaceChildren(icon(dark ? 'sun' : 'moon')); themeButton.title = dark ? 'Switch to light' : 'Switch to dark'; themeButton.setAttribute('aria-label', themeButton.title); });
if (import.meta.env.DEV) Object.assign(window, { __sim: { scene, noise, send, builder, bots, editor, timeline, rehearser, store: () => S } }); // for browser tests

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
let resetting = 0, /** the match whose answers count */ asked = 0;
async function reset(custom?: Setup): Promise<boolean> {
  clearTimeout(resetTimer); if (online.on) { flag('Leave the online match first.', 'warn'); return false; } const mine = ++resetting;
  if (!custom && S.control === 'code' && !(await build())) { if (tab !== 'code') flag('Your code did not build. Open the Code page to see why.', 'warn'); return false; }
  if (mine !== resetting) return false;
  count = null; endCount(); showResult(false); const u = custom ?? makeSetup(S, code.id), bad = setupProblem(u); if (bad) { flag(bad, 'warn'); return false; }
  if (!custom && u.robots.some(r => r.ai)) u.seed = Math.floor(Math.random() * 1e6); // every match against the computer is a new one
  const lost = await loadCad(u.robots.flatMap(r => r.config.cad)); if (mine !== resetting) return false; retake(); if (lost.length) flag(`The CAD file for ${lost.join(', ')} is not stored in this browser. Load a backup that has it.`, 'warn');
  keepReplay(); closeFile(); setup = u; scene.alliance = u.robots[0].alliance; if (view !== 'build') scene.setView(view); dirty = false; rec = null; path = []; scrub = null; playing = false; seenFlags = []; code.logs = []; code.screen = []; code.controller = []; if (paused) setPaused(false); showScrub();
  const n = readyCount, bad0 = errorCount; online.stale = true; send({ t: 'new', setup: u, run: asked = mine }); await new Promise<void>(r => { const w = () => (readyCount > n || errorCount > bad0 || mine !== resetting ? r() : setTimeout(w, 10)); w(); }); if (readyCount === n && errorCount > bad0) { online.stale = false; dirty = true; drawRun(); return false; } drawRun(); drawPanel(); if (preview !== null) seekPreview(preview); return mine === resetting;
}
async function start() {
  if (online.on) return; if (count && status?.phase === 'ready') return; if (shell.at === 'setup' || shell.at === 'home') go('play'); if (shell.at === 'play' && wantsFull()) enterFull(); endPreview(); if (view === 'build') setView('driver'); if (status?.phase === 'pause') { count = null; endCount(); (document.activeElement as HTMLElement)?.blur(); return send({ t: 'resume' }); } if ((dirty || S.control === 'code' || status?.phase === 'done') && !(await reset())) return; (document.activeElement as HTMLElement)?.blur();
  if (setup!.kind === 'practice' || tab === 'routine') return send({ t: 'start' });
  const h2h = setup!.kind === 'h2h', me = setup!.robots[0].alliance; count = { left: 2.4, beat: 0.8, text: h2h ? `You are ${me}. ${setup!.skipAuton ? 'Driver control, 1:45.' : 'Autonomous first, 0:15.'}` : setup!.kind === 'skills-driver' ? 'Driving Skills, 1:00.' : 'Autonomous Skills, 1:00.', then: () => send({ t: 'start' }) }; drawRun(); if (tab === 'match') drawPanel();
}
/** A countdown on the field: before a match, and between autonomous and driver control. */
let count: { left: number; /** seconds per number */ beat: number; text: string; then: () => void } | null = null, shown = '';
function endCount() { shown = ''; over.big.hidden = true; }
function countDown(dt: number) {
  if (!count) return; if (!paused) count.left -= dt; if (count.left <= 0) { const c = count; count = null; endCount(); c.then(); drawRun(); return; }
  const n = String(Math.ceil(count.left / count.beat)), sig = n + count.text; if (sig !== shown) { shown = sig; noise.count(); over.big.replaceChildren(h('b', {}, n), h('span', {}, count.text)); over.big.hidden = false; }
}
/** The recording of a match that partly ran in slow motion. */ let slow: Replay | null = null;
/** What to call a robot in a sentence. */
const nameOf = (i: number) => { const r = setup?.robots[i]; return !r ? 'A robot' : r.player ?? (r.alliance === setup!.robots[you()].alliance ? 'Your partner' : 'Your opponent'); };
const WINS = { red: 'Red', blue: 'Blue' } as const;
/** The card at the end of a match. */
function showResult(on: boolean) {
  const s = status, u = setup; over.card.hidden = !on; if (!on || !s || !u) return; const skills = u.kind.startsWith('skills'), me = u.robots[you()].alliance, tot = s.final ?? s, sides: Alliance[] = skills ? ['red'] : ['red', 'blue'], ai = u.robots.some(r => r.ai);
  const own = (a: Alliance) => 5 * s.goals.reduce((n, g) => n + (skills ? g.red + g.blue : g[a]), 0), yellow = (a: Alliance) => 10 * s.goals.reduce((n, g) => n + ((skills ? g.owner : g.owner === a) ? g.yellow : 0), 0), raw = s.final?.raw ?? { red: tot.red - s.bonus.red, blue: tot.blue - s.bonus.blue }, park = (a: Alliance) => raw[a] - own(a) - yellow(a), cost = (a: Alliance) => tot[a] - s.bonus[a] - raw[a], out = s.final?.dq ?? [];
  const win = s.final ? s.final.winner : tot.red === tot.blue ? null : tot.red > tot.blue ? 'red' : 'blue', rows: [string, (a: Alliance) => number | string, boolean][] = [[skills ? 'Red and blue halves' : 'Halves in own colour', own, true], ['Yellow halves', yellow, true], ['Parked in the Midfield', park, true], ...(s.play?.lines ?? []).map((l): [string, (a: Alliance) => number | string, boolean] => [l.label, a => l[a], !l.quiet || !!l.red || !!l.blue]), ['Autonomous bonus', a => s.bonus[a], !skills && !u.skipAuton], ['Autonomous Win Point (AWP)', a => (s.awp[a] ? '✓ Earned' : 'No'), !skills && !u.skipAuton && u.kind === 'h2h'], ['Disqualified', cost, sides.some(cost)], ['Rules broken', a => s.violations.filter(v => v.alliance === a).length || 'None', true]];
  if (s.play) rows.splice(0, 3); // those are Override's own
  const again = h('button', { class: 'main', onclick: () => { if (!online.on) void start(); } }, skills ? 'Go again' : 'Rematch');
  const foes = u.robots.filter(r => r.alliance !== me).map(r => r.player ?? 'the computer'), room = online.on ? net.lobby?.room : null, btn = (t: string, f: () => void) => h('button', { class: 'act', onclick: () => { showResult(false); f(); } }, t);
  if (online.on) again.onclick = null; if (online.on) again.addEventListener('click', () => { showResult(false); rematch(playHost); openTab('match'); });
  over.card.replaceChildren(h('div', { class: `result ${skills ? '' : win ?? ''}`, role: 'dialog', 'aria-label': 'Result' }, iconButton('close', 'Close result', () => showResult(false)),
    h('h2', {}, skills ? `${tot.red} points` : !win ? 'A tie' : ai || u.robots.length > 1 ? (win === me ? 'You win' : 'You lose') : `${WINS[win]} wins`), online.on ? h('p', {}, `Against ${foes.join(' and ')}.`) : ai && h('p', {}, `Against ${((n, many) => (n ? `${many ? '' : /^[aeiou]/.test(n) ? 'an ' : 'a '}${n}` : 'the') + (many ? ' opponents' : ' opponent'))(LEVELS.find(l => l.id === u.robots.find(r => r.ai && r.alliance !== me)?.ai)?.name.toLowerCase(), u.robots.filter(r => r.alliance !== me).length > 1)}${s.awp[me] ? '. You earned the autonomous win point' : ''}.`),
    online.on && netRated, out.map(d => h('p', { class: 'bad' }, h('b', {}, `${d.robot === you() ? 'You were' : `${nameOf(d.robot)} was`} disqualified. `), `${d.reason} (${d.rule}).`)),
    h('table', {}, h('tbody', {}, !skills && h('tr', { class: 'tot' }, h('th', {}, ''), sides.map(a => h('td', { class: a }, tot[a]))), rows.filter(x => x[2]).map(([t, f]) => h('tr', {}, h('th', {}, t), sides.map(a => h('td', {}, f(a))))))),
    people.boards.offer(),
    h('div', { class: 'btns' }, again, online.on && [room && !room.private && btn('Back to the queue', () => requeue(playHost)), btn('Leave', () => leaveOnline())], !online.on && ai && h('button', { class: 'act', onclick: () => { showResult(false); go('setup'); el.panel.scrollTop = 0; el.panel.querySelector<HTMLElement>('.levels button[aria-pressed=true]')?.focus(); } }, 'Change level'), h('button', { class: 'act', onclick: () => { showResult(false); if (rec) { seekTo(0); playing = true; } } }, 'Watch replay'), !online.on && h('button', { class: 'act', onclick: () => { showResult(false); go('setup'); } }, 'Change setup'), !online.on && h('button', { class: 'act', onclick: () => { showResult(false); go('home'); } }, 'Home'))));
  again.focus({ preventScroll: true });
}
function setPaused(on: boolean) { paused = on; send({ t: 'pause', on }); drawRun(); showScrub(); }
const flag = (text: string, cls: string) => { const f = h('div', { class: `flag ${cls}` }, text); el.flags.append(f); while (el.flags.childElementCount > 5) el.flags.firstElementChild!.remove(); setTimeout(() => f.remove(), 6000); };
let seenFlags: string[] = [];

/** The field can be seen. */ const uncover = () => { cover.remove(); booted(); };
worker.onerror = e => { bootFailed(`The simulator could not start: ${e.message}`); cover.textContent = `The simulator could not start: ${e.message}`; cover.hidden = false; };
worker.onmessage = (e: MessageEvent<FromWorker & Turn>) => {
  const m = e.data; if (!current(m, asked)) return; if (online.on || (viewing && m.t !== 'error') || (online.stale && m.t === 'frame')) return; if (m.t === 'ready') online.stale = false;
  if (m.t === 'ready') void scene.loaded.then(() => { if (viewing || online.on || !current(m, asked)) return; ready = m; if (!demo.running) scene.setup(m, setup!.robots, setup!.bare); readyCount++; uncover(); builder.draw(); staging(); });
  else if (m.t === 'frame') onFrame(m);
  else if (m.t === 'note') flag(m.text, 'warn');
  else if (m.t === 'error') { errorCount++; flag(`Simulation error: ${m.text}`, 'warn'); }
  else if (m.t === 'recording') { lastDrive = { frames: m.frames, setup: setup! }; drawPanel(); }
  else if (m.t === 'code') { code.logs.push(...m.logs); code.logs.splice(0, code.logs.length - 400); if (m.screen) code.screen = m.screen; if (m.controller) code.controller = m.controller; for (const l of m.logs) if (/^\[(hang|crash)\]/.test(l)) flag(l.replace(/^\[\w+\] /, ''), 'warn'); drawCodeLive(); }
};
const PHASE: Record<Status['phase'], string> = { ready: 'Ready', auton: 'Autonomous', pause: 'Autonomous over', driver: 'Driver control', settling: 'Settling', done: 'Final score' };
const clockText = (t: number) => `${Math.floor((Math.ceil(t - 0.001)) / 60)}:${String(Math.ceil(t - 0.001) % 60).padStart(2, '0')}`;
function drawScore(s: Status) {
  for (const [a, e] of [['red', el.red], ['blue', el.blue]] as const) if (s[a] > +(e.textContent || 0) && running() && effectsOn()) { e.classList.remove('up'); void e.offsetWidth; e.classList.add('up'); }
  el.red.textContent = String(s.red); el.blue.textContent = String(s.blue);
  el.clock.classList.toggle('late', s.endgame); const extra = (a: Alliance) => [s.bonus[a] ? `+${s.bonus[a]}${s.awp[a] ? '' : ' auton bonus'}` : '', s.awp[a] ? '✓ AWP' : ''].filter(Boolean).join(', '); el.redNote.textContent = extra('red'); el.blueNote.textContent = extra('blue');
}
/** Adds a frame to the recording, about 50 a second. */
function record(m: Extract<FromWorker, { t: 'frame' }>, s: Status, changed: boolean) {
  if (!setup || !ready || s.phase === 'ready') return; if (rec?.clip.length && m.time < rec.clip.time(rec.clip.length - 1)) rec = null; // the clock went back: another match
  const turns = m.buf.length - ready.nbody * 7; if (turns < 0) return; if (!rec) rec = { setup: structuredClone(bareSetup(setup)), ready, date: new Date().toISOString(), clip: new Clip(ready.nbody, turns) };
  const c = rec.clip; if (changed || !c.length || m.time - c.time(c.length - 1) >= 0.0195) c.add(m.time, setup.kind === 'practice' ? Math.floor(s.elapsed) : s.clock, PHASE[s.phase] ?? s.phase, m.buf); c.note(s, changed);
}
function onFrame(m: Extract<FromWorker, { t: 'frame' }>) {
  const before = status?.phase; status = m.status; simTime = m.time; const s = m.status, r = s.robots[you()]; if (scrub === null) noise.frame(m, ready, setup);
  if (scrub === null && preview === null && !demo.running) { scene.push({ t: m.time, clock: m.clock, wall: m.wall, speed: m.speed }, m.buf, S.beams && r && view !== 'build' ? r.beams : []); const l = cheers.look(s, setup?.game ?? 'override', m.time, n => scene.placeOf(n)); if (l.length) { scene.cheer(l); const own = setup?.robots[you()].alliance; if (effectsOn() && l.some(c => c.side === own)) ui('ok'); } }
  if (running() || (before && before !== s.phase)) record(m, s, before !== s.phase);
  if (m.speed < 1 && running() && rec) slow = rec;
  if (r && s.phase !== 'ready' && s.phase !== 'done') { const l = path.at(-1); if (!l || Math.hypot(l[0] - r.x, l[1] - r.y) > 0.3) path.push([r.x, r.y]); }
  if (preview === null && scrub === null) drawScore(s); if (scrub === null && preview === null) { el.time.textContent = s.phase === 'done' ? 'Done' : s.phase === 'ready' && setup?.kind !== 'practice' ? clockText(setup?.kind === 'h2h' ? (setup.skipAuton ? 105 : 15) : 60) : s.phase === 'pause' ? '0:00' : clockText(setup?.kind === 'practice' && s.phase !== 'settling' ? Math.floor(s.elapsed) : s.clock); el.phase.textContent = s.phase === 'ready' && !s.codeReady ? 'Starting your code' : s.endgame ? 'Endgame' : s.phase === 'driver' && setup?.kind === 'practice' ? 'Practice' : PHASE[s.phase]; }
  s.violations.forEach((v, i) => { // an entry can get worse later, and then it is news again
    const sig = `${v.severity === 'major'}`; if (seenFlags[i] === sig) return; const old = i in seenFlags; seenFlags[i] = sig; if (old && s.phase === 'done') return; const who = v.robot === undefined || (setup?.robots.length ?? 1) < 2 ? '' : v.robot === you() ? 'You, ' : `${nameOf(v.robot)}, `;
    flag(`${who}${v.rule}: ${v.text}${v.consequence ? `. ${v.consequence}` : ''}`, v.alliance);
  });
  if (preview === null && scrub === null) strip(s);
  if (preview === null && tab === 'routine' && myRunner() && r?.ran != null && s.phase !== 'ready') timeline.mark(r.ran);
  if (before !== s.phase) {
    drawRun(); if (s.phase === 'done') { keepReplay(); showScrub(); if (setup && setup.kind !== 'practice' && tab !== 'routine') showResult(true); } if (s.phase === 'done' || tab === 'match') drawPanel();
    if (s.phase === 'pause') { const who = s.bonus.red && s.bonus.blue ? 'Both alliances share the bonus.' : s.bonus.red ? 'Red gets the bonus.' : s.bonus.blue ? 'Blue gets the bonus.' : 'No bonus.', got = (['red', 'blue'] as Alliance[]).filter(a => s.awp[a]), me = setup!.robots[you()].alliance, c = s.awpNow?.[me], t = s.play?.tasks?.[me]; flag(s.awp[me] ? 'You earned the Autonomous Win Point (AWP).' : `No AWP: ${c ? lacks(c) : t ? missing(t) : 'not all conditions were met'}.`, s.awp[me] ? me : 'warn'); count = { left: 3, beat: 1, text: `Autonomous over. ${who} ${got.length ? `${got.map(a => WINS[a]).join(' and ')} earned the AWP.` : 'Nobody earned the AWP.'} Driver control next.`, then: () => send({ t: 'resume' }) }; }
    else if (count && s.phase !== 'ready') { count = null; endCount(); }
  }
}
let hudAt = 0, simTime = 0;
/** All numbers of your robot are in the Data panel. On the field itself only what needs attention shows. */
function drawHud() {
  const s = status, r = s?.robots[you()], past = scrub !== null || !!viewing; /* a replay knows nothing of motors */
  if (r && setup && !past && data.on) data.update(r, setup.robots[you()].config, simTime);
  const v = (l: string, x: string) => h('span', {}, l, h('b', {}, x)), l = past || !r ? [] : [...(r.tipped ? [v('Robot', 'tipped over')] : []), ...(s!.rate < 0.9 * speed && running() && !paused ? [v('Running at', `${s!.rate.toFixed(1)}×`)] : [])];
  const hide = !l.length || view === 'build' || (tab === 'routine' && view === 'plan'), sig = hide ? 'h' : l.map(x => x.textContent).join('|'); if (sig === hudSig) return; hudSig = sig;
  el.hud.toggleAttribute('hidden', hide); el.hud.replaceChildren(...l);
}
function showData(on: boolean) { data.show(on); dataButton.setAttribute('aria-pressed', String(on)); document.body.toggleAttribute('data-data', on); if (on) drawHud(); }
let padUsed = false, overSig = '';
/** Who is doing what, and the key list. Redrawn only when something changed. */
function drawOver() {
  const s = status, u = setup; if (!s || !u) return; const live = (s.phase === 'auton' || s.phase === 'driver') && preview === null && scrub === null, shows = view !== 'build' && !(tab === 'routine' && view === 'plan');
  const w = live && view !== 'build' ? s.warnings?.filter(x => x.robot === you()).sort((a, b) => b.count / b.of - a.count / a.of)[0] : undefined; over.warn.hidden = !w;
  const win = view !== 'build' && preview === null && scrub === null && (s.phase === 'auton' || s.phase === 'pause') && setup ? s.awpNow?.[setup.robots[you()].alliance] : undefined, todo = shows && live || s.phase === 'pause' ? (s.phase === 'driver' ? null : s.play?.tasks?.[u.robots[you()].alliance]) : null; over.win.hidden = !win && !todo; if (win) over.win.replaceChildren(awpList(win, s.phase === 'pause')); else if (todo) over.win.replaceChildren(taskList(todo, s.phase === 'pause')); if (w) over.warn.replaceChildren(h('b', {}, w.text), h('span', {}, `${Math.min(w.count, w.of).toFixed(1)} of ${w.of} s, ${w.rule}`));
  const me = u.robots[you()].alliance, seats = online.on ? net.lobby?.room?.seats : null, foes = u.robots.filter(r => r.ai && r.alliance !== me).length; let f = 0;
  const who = u.robots.flatMap((r, i) => { const q = seats?.[i]; if (q && i !== you()) return [{ a: r.alliance, name: q.ai ? 'Computer' : q.name ?? '', level: r.alliance === me ? 'Partner' : 'Opponent', doing: q.ai ? (q.name ? driverOf(q) : live ? s.robots[i]?.doing || 'Thinking' : s.phase === 'ready' ? 'Ready' : 'Stopped') : '' }]; if (!r.ai) return []; const foe = r.alliance !== me, name = foe ? `Opponent${foes > 1 ? ` ${++f}` : ''}` : 'Partner'; return [{ a: r.alliance, name, level: LEVELS.find(l => l.id === r.ai)!.name, doing: s.phase === 'ready' ? 'Ready' : live ? s.robots[i]?.doing || 'Thinking' : 'Stopped' }]; }), human = u.kind !== 'skills-auton', list = keyHelp(u.robots[you()].config, !!u.robots[you()].code), keys = shows && tab === 'match' && human && S.keys && s.phase !== 'done' && preview === null, brief = (t: string, by: RegExp) => t.split(by)[0];
  const cam = camera(), steer = !u.robots[you()].code && holonomic(u.robots[you()].config) ? S.controls.steer[cam] : null;
  const sig = JSON.stringify([who, s.phase === 'done', live, padUsed, keys, shows, !!u.robots[0].code, tab, keys && list, keys && actKey('help'), keys && steer && [steer, cam]]); if (sig === overSig) return; overSig = sig;
  over.who.hidden = !who.length || !shows || s.phase === 'done'; over.who.replaceChildren(...who.map(w => h('div', {}, h('i', { class: w.a }), h('b', {}, w.name), h('small', {}, w.level), w.doing && h('span', {}, w.doing[0].toUpperCase() + w.doing.slice(1)))));
  over.keys.classList.toggle('live', live); over.keys.hidden = !keys; if (keys) over.keys.replaceChildren(h('div', { class: 'keys-head' }, h('b', {}, padUsed ? padWord() : 'Keys'), h('button', { class: 'text', title: actKey('help') ? `Hide the key list (${actKey('help')})` : 'Hide the key list', onclick: toggleKeys }, actKey('help') ? `Hide (${actKey('help')})` : 'Hide')), h('dl', {}, list.filter(r => !padUsed || r[1]).slice(0, 8).map(r => h('div', {}, h('dt', {}, brief(r[padUsed ? 1 : 0], /, or /)), h('dd', {}, brief(r[2], /[:.]/))))), ...(steer ? [h('p', {}, h('b', {}, steer === 'field' ? 'Field-centric' : 'Robot-relative'), `Forward is ${wayOf(cam, steer)}`)] : []), h('small', {}, 'More actions under Controls in Settings'));

}
/** The key list stays on the field for the whole match. The help key or its Hide button turns it off and on. */
const toggleKeys = () => { S.keys = !S.keys; saveStore(S); overSig = ''; drawOver(); if (tab === 'match') drawPanel(); };
// ---------- controls under the field ----------
function drawRun() {
  if (online.on) return void el.run.replaceChildren(h('div', { class: 'line' }, h('button', { class: 'act', onclick: () => leaveOnline(true) }, status?.phase === 'done' ? 'Leave' : 'Leave the match')));
  const p = status?.phase ?? 'ready', act = running(), soon = !!count && p === 'ready', stops = soon || (act && p !== 'pause'); // yellow is for the way forward, and only where the panel has no yellow button of its own
  swap(el.run, h('div', { class: 'line' },
    h('button', { class: stops ? 'act' : tab === 'robot' || (p === 'pause' && tab !== 'match') ? 'main' : 'act start', title: stops ? undefined : 'Starts what is set up on the Set up page', disabled: code.busy, onclick: () => void (soon ? cancelCount() : act && p !== 'pause' ? send({ t: 'stop' }) : start()) }, code.busy ? 'Building…' : soon ? 'Cancel' : p === 'pause' ? 'Go on' : act ? 'End now' : p === 'done' ? 'Run again' : 'Start'),
    h('button', { class: 'act', onclick: () => void reset() }, 'Reset'), ...(act || soon ? [h('button', { class: 'act', onclick: () => setPaused(!paused) }, paused ? 'Continue' : 'Pause')] : [])), // last, so that no other button slides under the pointer when it goes
    h('div', { class: 'line' }, h('span', { class: 'lab' }, 'Speed'), h('div', { class: 'seg' }, [0.25, 0.5, 1, 2].map(v => h('button', { 'aria-pressed': String(speed === v), onclick: () => { speed = v; send({ t: 'speed', v }); drawRun(); } }, `${v}×`)))), ...(dirty && act ? [h('div', { class: 'line' }, h('span', { class: 'est' }, 'Reset to use your new settings'))] : []));
}
/** Rebuilds a bar of buttons without losing the place of somebody who uses the keyboard. */
function swap(host: HTMLElement, ...c: Node[]) { const at = document.activeElement, old = [...host.querySelectorAll('button')], i = at?.matches(':focus-visible') ? old.indexOf(at as HTMLButtonElement) : -1; host.replaceChildren(...c); if (i >= 0) { const l = [...host.querySelectorAll('button')]; (l.find(b => b.textContent === at!.textContent) ?? (i === 0 || l.length === old.length ? l[i] : undefined))?.focus({ preventScroll: true }); } /* a button that is gone hands its place to no other */ }
const cancelCount = () => { count = null; endCount(); drawRun(); if (tab === 'match') drawPanel(); };
let replayButton: HTMLElement | null = null, seekTo: (i: number, /** it plays: tell what happens */ news?: boolean) => void = () => {}, told = 0;
/** The replay under the field: the slider and what can be done with it. */
function showScrub() {
  const c = rec?.clip, on = !!c && c.length > 10 && setup !== null, done = status?.phase === 'done'; el.scrub.style.display = on && (done || paused) ? '' : 'none'; if (!on) return;
  if (!done) { if (paused) el.scrub.replaceChildren(h('b', {}, 'Replay'), h('span', { class: 'grow' }, 'The match so far can be saved now. Watch it here when the match is over.'), h('button', { class: 'act', onclick: () => void replays.save() }, 'Save replay')); return; }
  const n = c.length - 1, slider = h('input', { type: 'range', min: 0, max: n, step: 'any', value: String(scrub ?? n), 'aria-label': 'Replay position', oninput: () => { playing = false; endPreview(); seek(+slider.value); } });
  const seek = (i: number, news = false) => {
    i = Math.max(0, Math.min(n, i)); scrub = i; const f = Math.floor(i), l = c.look(f); scene.forget(); scene.show(c.at(f), c.at(Math.min(n, f + 1)), i % 1); scene.showBeams([]); if (news) noise.replay(c, f, speed, l?.violations.length ?? 0, ready, setup); el.time.textContent = clockText(c.clock(f)); el.phase.textContent = `Replay, ${c.phase(f).toLowerCase()}`; slider.value = String(i); slider.setAttribute('aria-valuetext', `${c.when(i).toFixed(1)} seconds`);
    if (!l) return; const q = statusOf(l, 'done'); drawScore(q); try { strip(q); } catch { el.goals.replaceChildren(); } if (news) for (const v of l.violations.slice(told)) flag(`${v.robot === undefined || rec!.setup.robots.length < 2 ? '' : `${nameOf(v.robot)}, `}${v.rule}: ${v.text}`, v.alliance); told = l.violations.length;
  }; seekTo = seek;
  replayButton = h('button', { class: 'act replay', onclick: () => { endPreview(); if (scrub === null || scrub >= n) seek(0); playing = !playing; } }, 'Play');
  el.scrub.replaceChildren(h('b', { title: c.cut ? 'The recording became too long. Its beginning is gone.' : undefined }, c.cut ? `Replay, last ${Math.round(c.seconds / 60)} min` : 'Replay'), replayButton, slider, h('div', { class: 'scrub-acts' }, h('button', { class: 'act', title: 'A file you can open here again, on any computer', onclick: () => void replays.save() }, 'Save replay'), h('button', { class: 'act', onclick: () => { endPreview(); replays.video(); } }, 'Save video'), viewing ? h('button', { class: 'act', onclick: () => void reset() }, 'Close replay') : h('button', { class: 'act', onclick: () => replays.pick() }, 'Open replay')));
}
/** Puts the match on the list of the last few before it goes. A replay from a file is on somebody's disk already. */
const keepReplay = () => { if (!viewing) void replays.keep(rec); };
const closeFile = () => { viewing?.(); viewing = null; };
const replays = new Replays({
  scene, replay: () => rec, view: () => (view === 'build' ? 'driver' : view), clock: clockText, seek: i => seekTo(i), warn: t => flag(t, 'warn'), info: t => flag(t, 'info'), changed: () => { if (tab === 'match' && !running() && !count && !typing()) drawPanel(); },
  hold: () => { playing = false; const at = scrub ?? (rec?.clip.length ?? 1) - 1; seekTo(at); return at; },
  show: async (r, cad) => {
    const no = (t: string) => { flag(t, 'warn'); return false; }; if (online.on) return no('Leave the online match first, then open the replay.'); if (running() || count) return no('End the match first, then open the replay.'); await scene.loaded; if (online.on || running() || count) return false;
    keepReplay(); closeFile(); clearTimeout(resetTimer); resetting++; endPreview(); showResult(false); online.stale = true; viewing = lendCad(cad); rec = r; setup = r.setup; path = []; seenFlags = []; playing = false; scrub = null; told = 0; if (paused) setPaused(false);
    try { status = statusOf(r.clip.look(r.clip.length - 1) as Look, 'done'); scene.alliance = setup.robots[you()].alliance; ready = r.ready; if (shell.at !== 'setup') go('setup'); /* the start screen and the workspaces hide the field or the slider */ scene.setup(r.ready, setup.robots, setup.bare, you()); uncover(); setView(view === 'build' ? 'driver' : view); showScrub(); seekTo(0); drawRun(); drawPanel(); return true; }
    catch { rec = null; status = null; closeFile(); void reset(); return no('This replay file is damaged. Copy or download it again.'); }
  },
}); takeDrops(replays);
/** Profile, leaderboards and saving in the profile. Shows nothing when the page has no server. */
const people = new People({
  store: () => S, load: s => { S = s; if (SITE) S.control = 'builtin'; editor.forget(); bots.forget(); touch(); drawPanel(); overlay(); }, warn: t => flag(t, 'warn'), info: t => flag(t, 'info'), show: async (r, cad) => { const on = await replays.show(r, cad); if (on) playing = true; return on; },
  busy: () => (online.on ? 'Leave the online match first, then open the replay.' : running() || count ? 'End the match first, then open the replay.' : null), run: () => (online.on || viewing || !rec || status?.phase !== 'done' ? null : { replay: rec, slow: slow === rec }),
}, themeButton);
function setView(v: View | 'build') { view = v; scene.hidden = v === 'build'; if (v !== 'build') scene.setView(v); builder.show(v === 'build'); swap(el.views, h('div', { class: 'seg', role: 'group', 'aria-label': 'Camera' }, [...(tab === 'robot' ? [['build', 'Build'] as [View | 'build', string]] : []), ...VIEWS].map(([k, t]) => h('button', { 'aria-pressed': String(k === v), onclick: () => setView(k) }, t)))); overlay(); }
function overlay() { el.line.toggleAttribute('hidden', tab !== 'routine'); const on = tab === 'routine' && view === 'plan'; editor.overlay.toggleAttribute('hidden', !on); if (on) editor.draw(); }

// ---------- side panels ----------
function drawTabs() { swap(el.tabs, ...([['match', 'Match'], ['routine', 'Routine'], ['code', 'Code'], ['robot', 'Robot']] as [Tab, string][]).filter(([k]) => !SITE || k !== 'code').map(([k, t]) => h('button', { role: 'tab', 'aria-selected': String(tab === k), 'aria-controls': 'panel', tabindex: tab === k ? 0 : -1, onclick: () => openTab(k) }, t))); }
el.tabs.addEventListener('keydown', e => { const l = [...el.tabs.querySelectorAll('button')], i = l.indexOf(document.activeElement as HTMLButtonElement), to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: l.length - 1 }[e.key]; if (i < 0 || to === undefined) return; e.preventDefault(); e.stopPropagation(); l[(to + l.length) % l.length].click(); el.tabs.querySelector<HTMLElement>('[aria-selected=true]')?.focus(); });
function showTab(k: Tab) { const was = tab; tab = k; inspect(); if (k !== 'routine') { endPreview(); if (scrub !== null) seekTo(scrub); } else if (was !== k) rehearse(); drawTabs(); drawPanel(); drawRun(); el.panel.scrollTop = 0; setView(k === 'routine' ? 'plan' : k === 'robot' ? (running() || online.on ? (view as View) : 'build') : view === 'plan' || view === 'build' ? 'driver' : view); if (k === 'code') void listProjects(); }
// Editing a field and then pressing Tab or a button redraws the panel in the middle of that press. Keep the press working.
let pressing = false, owed = false, lastFocus: HTMLElement | null = null; const settle = () => { pressing = false; if (owed) { owed = false; drawPanel(); } };
el.panel.addEventListener('focusin', e => { lastFocus = e.target as HTMLElement; }); el.panel.addEventListener('pointerdown', () => { pressing = true; }, true); for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => setTimeout(settle), true);
el.panel.addEventListener('change', e => { if (e.target instanceof HTMLSelectElement) pressing = false; }, true); addEventListener('blur', () => settle());
let tabbed = 0; addEventListener('keydown', e => { tabbed = e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : 0; }, true); addEventListener('pointerdown', () => { tabbed = 0; }, true);
function drawPanel() {
  if (pressing) { owed = true; return; }
  const top = el.panel.scrollTop, stops = () => [...el.panel.querySelectorAll<HTMLElement>('input,select,button')], from = document.activeElement === document.body && tabbed ? lastFocus : (document.activeElement as HTMLElement), was = stops().indexOf(from!), name = from?.getAttribute('aria-label');
  const p = { match: () => (shell.at === 'settings' ? settingsPanel() : online.open ? onlinePanel() : matchPanel()), routine: routinePanel, code: codePanel, robot: () => bots.draw() }[tab]();
  el.panel.replaceChildren(...[p].flat().filter((x): x is HTMLElement => !!x)); el.panel.scrollTop = top; if (tab === 'robot') bots.live();
  if (was >= 0 && !(from!.matches('.big-start') && !el.panel.querySelector('.big-start'))) { /* a start button that is gone leaves the keys free for driving */ const l = stops(), same = l[was]?.getAttribute('aria-label') === name ? l[was] : l.find(x => name && x.getAttribute('aria-label') === name); (same ?? l[Math.min(was, l.length - 1)])?.focus({ preventScroll: true });
    if (tabbed) { const d = tabbed; setTimeout(() => { const at = document.activeElement, n = stops(); if (at === document.body || n.indexOf(at as HTMLElement) === was) n[was + d]?.focus(); }); } } // Tab was already on its way to a control that has just been replaced
}
const set = (f: () => void) => () => { f(); touch(); drawPanel(); };
const KINDS: [MatchKind, string][] = [['practice', 'Free practice, no clock'], ['h2h', 'Head-to-Head match'], ['skills-driver', 'Driving Skills'], ['skills-auton', 'Autonomous Skills']];
const opened = new Set<string>();
/** A section that stays folded until wanted. */
const fold = (id: string, title: string, ...c: Parameters<typeof section>[1][]) => h('details', { open: opened.has(id), ontoggle: (e: Event) => { if ((e.target as HTMLDetailsElement).open) opened.add(id); else opened.delete(id); } }, h('summary', {}, title), c);
/** The camera view that decides how the robot drives. The builder has no camera of its own. */
const camera = (): View => (view === 'build' ? 'driver' : view);
const padWord = () => (padName?.startsWith('V5') ? 'V5 controller' : 'Gamepad');
const controlsFold = () => fold('controls', 'Controls', ...controlsParts());
const controlsParts = () => [h('p', {}, S.control === 'code' ? 'Your opcontrol() decides what each button does.' : 'Keyboard, any gamepad or a V5 controller.'), h('div', { class: 'btns' }, h('button', { class: 'act', onclick: () => controls.open() }, 'Change controls')), check(S.keys, 'Show the keys on the field', () => toggleKeys()), h('table', {}, h('tbody', {}, h('tr', {}, ['Keyboard', S.control === 'code' ? 'Controller' : padWord(), 'Action'].map(t => h('th', {}, t))), keyHelp(myRobot(S), S.control === 'code').map(r => h('tr', {}, h('td', {}, h('kbd', {}, r[0])), h('td', {}, r[1]), h('td', {}, r[2])))))];
function loadsFold(side: Alliance, wide = false) {
  const ui = uiOf(online.on ? setup?.game : S.game); if (ui) { const l = ui.loads?.(side, status, q => send({ t: 'bring', q: { ...q, by: side } })); return !l ? null : wide ? section('Match loads', l) : fold('loads', 'Match loads', l); }
  const mine = LOADERS.map((l, i) => ({ ...l, i })).filter(l => l.alliance === side), inv = status?.loads[side];
  const box = (...c: Parameters<typeof section>[1][]) => (wide ? section('Match loads', c) : fold('loads', 'Match loads', c));
  return box(loadCards(S.load, inv, v => { S.load = v; saveStore(S); drawPanel(); }), inv && h('p', { class: 'cups-left' }, `${inv.cups} ${inv.cups === 1 ? 'cup' : 'cups'} left`),
      h('div', { class: 'btns two' }, mine.map((l, k) => [h('button', { class: 'act', onclick: () => load(l.i) }, `Load ${k ? 'upper' : 'lower'}`), holdButton(`Raise ${k ? 'upper' : 'lower'}`, l.i)])));
}
// ---------- matches over the network ----------
const netInfo = h('span', { class: 'delay' }), /** the rating after an online match. It comes when the other side has reported too */ netRated = h('p', { role: 'status', hidden: true });
const net: NetClient = new NetClient({
  changed: () => {
    const v = net.lobby, r = v?.room; if (r && r.game !== S.game && !r.seats.some(s => s.you && s.host)) openGame(r.game, true); const sig = JSON.stringify([net.state, !!v?.queue, r?.phase, r?.code, r?.game]), news = sig !== netSig; if (news && r && r.phase === 'wait' && !r.private && r.left !== null && !JSON.parse(netSig || '[]')[2]) { flag('Match found. Press Ready.', 'warn'); online.open = true; openTab('match'); } netSig = sig;
    if (online.on && (net.state === 'closed' || net.state === 'off' || (net.state === 'on' && v && (!r || r.phase === 'wait')))) endOnline(); if (news && online.on) drawRun(); if (news && (r ?? v?.queue) && r?.phase !== 'play') toPanel(); arrive(playHost);
    if (tab === 'match' && online.open && (news || !typing())) drawPanel();
  },
  match: m => void scene.loaded.then(() => { if (net.state === 'on' && net.lobby?.room != null) beginOnline(m); }), frame: m => { if (!online.on) return; front?.frame(m.time, m.buf); onFrame(m); }, note: t => flag(t, 'warn'),
  delay: () => { netInfo.textContent = `Delay ${Math.round(net.rtt)} ms`; netInfo.title = `The time a message takes to the ${WEB ? 'page that runs the match' : 'server'} and back`; },
  rated: t => { netRated.textContent = t; netRated.hidden = false; },
}), playHost: PlayHost = { net, store: () => S, robot: () => myRobot(S), save: () => saveStore(S), redraw: () => drawPanel(), warn: t => flag(t, 'warn'), home: !SITE, pickRobot: () => pickMine(), openGame: id => openGame(id), leave: () => leaveOnline(true) };
loadsButton.before(netInfo); let netSig = ''; addEventListener('hashchange', () => { if (/room=|join=/.test(location.hash)) { online.open = true; openTab('match'); if (net.state === 'on' && !WEB) arrive(playHost); else openOnline(); } });
function openOnline() { online.open = true; net.connect(S.net.name); }
/** In a narrow window the panel is below the field, out of sight. */
const toPanel = (on = true) => { if (innerWidth <= 820) (on ? el.tabs : document.body).scrollIntoView({ block: 'start' }); };
/** The match behind the menu, and the points that were just made. */
const cheers = new Cheers(), demo: Demo = new Demo({ ready: (m, s) => { cheers.clear(); scene.staged = true; scene.setup(m, s.robots, false, Math.floor(Math.random() * s.robots.length)); }, frame: m => { if (scene.weak) return staging(); scene.push({ t: m.time, clock: m.clock, wall: m.wall, speed: m.speed }, m.buf, []); scene.cheer(cheers.look(m.status, demo.game ?? 'override', m.time, n => scene.placeOf(n))); } });
/** Starts or ends the match behind the menu, whichever fits what is on the screen. */
function staging() {
  if (shell.at === 'home' && ready && !online.on && !viewing && !scene.calm && !scene.weak && quality() !== 'low') { if (!paused) worker.postMessage({ t: 'pause', on: true } satisfies ToWorker); demo.start(S.game); return; }
  if (!demo.running && !scene.staged) return; demo.stop(); scene.staged = false; cheers.clear(); if (online.on || viewing) return; if (ready && setup) scene.setup(ready, setup.robots, setup.bare); worker.postMessage({ t: 'pause', on: paused } satisfies ToWorker);
}
/** Shows the match that the server has set up. */
function beginOnline(m: { setup: Setup; ready: Extract<FromWorker, { t: 'ready' }>; startsIn: number }) {
  netRated.hidden = true; if (!online.on) worker.postMessage({ t: 'pause', on: true } satisfies ToWorker); clearTimeout(resetTimer); resetting++; endPreview(); online.on = online.open = true; paused = false; count = null; endCount(); showResult(false); playing = false; scrub = null; keepReplay(); closeFile(); rec = null; ready = m.ready; path = []; seenFlags = []; status = null; setup = m.setup; lastPad = null; staging(); el.flags.replaceChildren();
  scene.alliance = setup.robots[you()].alliance; scene.setup(m.ready, setup.robots, setup.bare, you()); uncover(); const f = (front = new Front(setup, m.ready, you())); scene.bend = (b, time, dt) => f.bend(b, time, performance.now(), dt, { delay: net.rtt, trail: net.clock.trail }, status, !net.lobby?.room?.seats.find(s => s.you)?.ai && net.state === 'on'); showScrub(); go('play'); setView(view === 'build' || view === 'plan' ? 'driver' : view); (document.activeElement as HTMLElement)?.blur();
  if (m.startsIn > 0.3) count = { left: m.startsIn, beat: m.startsIn / 3, text: `You are ${setup.robots[you()].alliance}. ${setup.skipAuton ? 'Driver control, 1:45.' : 'Autonomous first, 0:15.'}`, then: () => {} }; drawRun(); drawPanel(); toPanel(false);
}
/** Back to the field of this page. */
function endOnline() { online.on = false; netInfo.textContent = ''; menu?.close(); front = scene.bend = null; online.stale = true; status = null; count = null; endCount(); showResult(false); keepReplay(); rec = null; scrub = null; playing = false; lastPad = null; showScrub(); worker.postMessage({ t: 'pause', on: false } satisfies ToWorker); drawRun(); void reset(); setTimeout(() => { if (shell.at === 'play' && !online.on) go(online.open ? 'online' : 'home'); }); }
function leaveOnline(ask = false) { if (ask && net.lobby?.room?.phase === 'play' && !confirm(net.house?.friends ? 'Leave the match? It runs in this page, so it ends for your friends too.' : 'Leave the match? The computer drives your robot from here on.')) return; if (net.state === 'on' && !WEB) net.send({ t: 'leave' }); else { net.quit(); online.open = false; drawPanel(); if (shell.at === 'online') go('home'); } }
function onlinePanel() {
  const idle = !net.lobby?.room && !net.lobby?.queue, back = idle && h('button', { class: 'text back', onclick: () => go('home') }, 'Back to single player');
  return [back && h('div', { class: 'links' }, back), ...playPanel(playHost), online.on && setup && loadsFold(setup.robots[you()].alliance, true), controlsFold()].filter(x => !!x) as HTMLElement[];
}
setInterval(() => { if (!online.on) return; if (!document.hidden) net.again(); if (net.state === 'on' && status && status.phase !== 'done' && net.silent > 1000) netInfo.textContent = `Nothing from the ${WEB ? 'room' : 'server'} for ${Math.round(net.silent / 1000)} s`; }, 200);
document.addEventListener('visibilitychange', () => { if (document.hidden && online.on) net.drive({ axes: [0, 0, 0, 0], buttons: 0, face: null }); lastPad = null; });
/** Which game. It comes first on the Set up page, and stays out of the way while a match runs. */
const gamePicker = () => h('section', { class: 'games', role: 'group', 'aria-label': 'Game' }, GAMES.map(g => h('button', { 'aria-pressed': String(g.id === S.game), title: g.about, onclick: () => openGame(g.id) }, h('b', {}, g.name), h('span', {}, g.season))));
const pickMine = () => void chooseRobot({ title: 'Choose a robot', side: blue() ? 'blue' : 'red', list: S.robots.map((c, i) => ({ id: String(i), c })), now: String(S.robot), pick: i => { S.robot = +i; bots.forget(); touch(); drawPanel(); }, make: ['New robot', () => { bots.make(); openTab('robot'); }] });
/** A line for somebody else's robot. An empty name stands for `usual`. */
const anyBot = (label: string, now: string, side: Alliance, usual: RobotConfig, word: string, put: (name: string) => void) => { const pick = () => void chooseRobot({ title: label === 'Robot' ? 'Choose its robot' : `Choose a robot: ${label.toLowerCase()}`, side, list: [{ id: '', c: usual, note: word }, ...S.robots.map(c => ({ id: c.name, c }))], now, pick: put }); return robotLine(label, S.robots.find(r => r.name === now) ?? usual, side, pick, now ? '' : word === usual.name ? '' : word); };
const sizeOf = (c: RobotConfig) => ({ length: c.frame.lengthIn, width: c.frame.widthIn });
/** What kind of match is set up. */
const choose = (k: Quick | 'own' | 'free' | 'skills' | 'net') => set(() => { if (k === 'net') { openOnline(); return; } if (k === 'free') S.kind = 'practice'; else if (k === 'skills') { if (!S.kind.startsWith('skills')) S.kind = 'skills-driver'; } else { if (!S.quick || S.kind !== 'h2h') S.skipAuton = S.control === 'builtin' && !S.useRoutine && !S.autonAi; S.kind = 'h2h'; S.quick = k === 'own' ? '' : k; } });
function matchPanel() {
  const skills = S.kind.startsWith('skills'), side = skills ? 'red' : S.alliance;
  const pose = (p: { x: number; y: number; heading: number }) => [number(p.x, v => { p.x = v; touch(); }, { min: -63.5, max: 63.5, label: 'x' }), number(p.y, v => { p.y = v; touch(); }, { min: -63.5, max: 63.5, label: 'y' }), number(p.heading, v => { p.heading = v; touch(); }, { label: 'heading' })];
  const vs = S.kind === 'h2h', card = vs ? S.quick || 'own' : S.kind === 'practice' ? 'free' : 'skills', team = otherRobots(S), busy = running() || !!count, level = LEVELS.find(l => l.id === S.level)!;
  if (busy && setup && setup.kind !== 'practice') { // nothing that sets up a match can change it now, so only what helps while driving is left
    const me = setup.robots[you()], pause = status?.phase === 'pause', foe = setup.robots.find(r => r.ai && r.alliance !== me.alliance)?.ai, mates = setup.robots.filter(r => r.alliance === me.alliance).length, them = setup.robots.length - mates;
    return [h('section', { class: 'quick' }, h('div', { class: 'live-head' }, h('h2', {}, setup.kind !== 'h2h' ? KINDS.find(k => k[0] === setup!.kind)![1] : them ? `${mates} v ${them}${foe ? `, ${LEVELS.find(l => l.id === foe)!.name.toLowerCase()}` : ''}` : 'Head-to-Head match'), setup.kind === 'h2h' && h('span', { class: me.alliance }, `You are ${me.alliance}`)), h('p', {}, me.config.name),
      (pause || !running()) && h('button', { class: `${pause ? 'main' : 'act'} big-start`, onclick: () => void (pause ? start() : cancelCount()) }, pause ? 'Start driver control' : 'Cancel')), setup.kind !== 'skills-auton' && loadsFold(me.alliance, true), controlsFold()].filter(x => !!x) as HTMLElement[];
  }
  const cards: [Quick | 'free' | 'skills' | 'net', string, string][] = [['duel', '1 v 1', ''], ['team', '2 v 2', ''], ['free', 'Free practice', ''], ['skills', 'Skills', ''], WEB ? ['net', 'Play with friends', ''] : ['net', 'Multiplayer', '']];
  const G = gameOf(S.game), other = S.game !== 'override', ui = uiOf(S.game), levels = LEVELS.filter(l => G.levels.includes(l.id)), stock = computerBot(S.game).name, pick: [Quick | 'own' | 'free' | 'skills' | 'net', string, string][] = cards.filter(([k]) => (k === 'net' ? true : k === 'free' ? G.kinds.includes('practice') : k === 'skills' ? G.kinds.includes('skills-driver') : levels.length > 0)); if (!levels.length) pick.unshift(['own', 'Match', 'Autonomous, then 1:45 of driving']);
  const moved = myStart(S), auton = S.useRoutine ? 'r' : vs && S.skipAuton ? 's' : vs && S.autonAi ? 'c' : 'n', bot = (k: number, label: string) => anyBot(label, S.robots.some(r => r.name === S.aiRobots[k]) ? S.aiRobots[k] : '', k ? (S.alliance === 'red' ? 'blue' : 'red') : S.alliance, computerBot(S.game), stock, v => set(() => { S.aiRobots[k] = v; })());
  const setupFold = (l: (HTMLElement | false | HTMLElement[])[]) => (l.some(x => x) ? fold('setup', 'Setup', ...l) : null);
  return [ h('section', { class: 'quick' }, vs && h('div', { class: 'cards' }, pick.filter(([k]) => k === 'duel' || k === 'team' || k === 'own').map(([k, t, d]) => h('button', { 'aria-pressed': String(card === k), onclick: choose(k) }, h('b', {}, t), d && h('span', {}, d)))),
      !levels.length && h('p', { class: 'fine' }, `The computer cannot play ${G.name} yet. You can drive alone, and add robots that stand still, run a routine or repeat a drive.`),
      card === 'own' && h('p', {}, `Your own match with ${team.length ? `${team.length} other robot${team.length > 1 ? 's' : ''}` : 'no other robots'}. Set it up below.`),
      skills && h('div', { class: 'seg levels', role: 'group', 'aria-label': 'Skills run' }, KINDS.filter(([k]) => k.startsWith('skills') && G.kinds.includes(k)).map(([k, t]) => h('button', { 'aria-pressed': String(S.kind === k), onclick: set(() => { S.kind = k; }) }, t))),
      (vs && !!S.quick) && [h('div', { class: 'seg levels', role: 'group', 'aria-label': 'Level' }, levels.map(l => h('button', { 'aria-pressed': String(S.level === l.id), onclick: set(() => { S.level = l.id; }) }, l.name))), h('p', { class: 'about' }, G.levelAbout?.[level.id] ?? level.about)],
      !skills && vs && h('div', { class: 'seg sides', role: 'group', 'aria-label': 'You play' }, (['red', 'blue'] as Alliance[]).map(a => h('button', { class: a, 'aria-pressed': String(S.alliance === a), onclick: set(() => { if (S.alliance !== a) S.start = turned(S.start); S.alliance = a; }) }, WINS[a]))),
      skills && (ownField(G, S.objects) || ownErrors(myRobot(S))) && [check(S.ownNumbers, 'Use my own field and sensor numbers', v => set(() => { S.ownNumbers = v; })()), h('p', {}, S.ownNumbers ? 'This run cannot go on the leaderboard.' : 'You changed some under Tuning. This run uses the standard ones.')],
      robotCard(myRobot(S), side, S.robots, h('button', { class: 'act', onclick: pickMine }, 'Change robot'), h('button', { class: 'act', onclick: () => openTab('robot') }, 'Edit')),
      vs && (S.control === 'builtin' ? row('Autonomous', select(auton, [['s', 'Skip it'], ...(levels.length ? [['c', 'Computer drives my robot'] as [string, string]] : []), ['r', `Run ${S.routines[S.current].name}`], ['n', 'My robot stands still']], v => set(() => { S.useRoutine = v === 'r'; S.skipAuton = v === 's'; S.autonAi = v === 'c'; })(), 'Autonomous')) : check(S.skipAuton, 'Skip autonomous', v => set(() => { S.skipAuton = v; })())),
      vs && S.control === 'builtin' && auton === 'c' && !other && aiProblem(myRobot(S)) && h('p', {}, aiProblem(myRobot(S))!),
      moved.bad && h('p', {}, `Your robot cannot start at ${+S.start.x.toFixed(1)}, ${+S.start.y.toFixed(1)}: ${moved.bad}. It starts at ${moved.start.x}, ${moved.start.y} instead.`),
      G.unjudged && vs && h('details', { class: 'how', open: opened.has('unjudged'), ontoggle: (e: Event) => { if ((e.target as HTMLDetailsElement).open) opened.add('unjudged'); else opened.delete('unjudged'); } }, h('summary', {}, 'Rules the referee does not check'), h('p', {}, G.unjudged)),
      problems(myRobot(S)).length > 0 && h('p', { class: 'bad' }, 'This robot breaks a rule or has a port conflict. See the Robots page.'),
      (!running() || status?.phase === 'pause') && h('div', { class: 'start-dock' }, h('button', { class: `${busy && status?.phase !== 'pause' ? 'act' : 'main'} big-start`, disabled: code.busy, onclick: () => void (count && !running() ? cancelCount() : start()) }, busy ? (running() ? 'Start driver control' : 'Cancel') : vs ? 'Start match' : skills ? 'Start skills run' : 'Start practice'))),
    setupFold([
      !skills && !vs && row('Alliance', select(S.alliance, [['red', 'Red'], ['blue', 'Blue']], v => set(() => { if (S.alliance !== v) S.start = turned(S.start); S.alliance = v; })(), 'Alliance')),
      !SITE && row('Robot runs', select(S.control, [['builtin', 'Built-in controls'], ['code', 'My PROS code']], v => set(() => { S.control = v; })(), 'Robot runs')),
      S.control === 'builtin' && !vs && row('Autonomous', select(S.useRoutine ? 'r' : 'n', [['n', 'Nothing'], ['r', `Routine: ${S.routines[S.current].name}`]], v => set(() => { S.useRoutine = v === 'r'; })(), 'Autonomous')),
      S.kind === 'practice' && check(S.bare, ui?.clearFloor ?? 'Clear floor: no goals, pins or cups', v => set(() => { S.bare = v; })()),
      S.control === 'code' && S.kind === 'practice' && row('Code mode', select(S.practice, [['driver', 'opcontrol()'], ['auton', 'autonomous()']], v => set(() => { S.practice = v; })(), 'Code mode')),
      !(S.useRoutine && S.control === 'builtin') && [startMap({ me: { ...sizeOf(myRobot(S)), alliance: side, start: moved.start, label: '' }, others: (skills ? [] : team).map((o, i) => ({ ...sizeOf(S.robots.find(q => q.name === o.robot) ?? myRobot(S)), alliance: o.alliance, start: o.start, label: String(i + 2) })), override: !other, locked: busy, bad: p => cannotStart({ start: p, config: myRobot(S), alliance: side }, S.game), change: p => set(() => { S.start = p; })() }), row('Start x, y, facing', h('div', { class: 'pose3' }, pose(S.start)))]]),
    loadsFold(side),
    lastDrive && status?.phase === 'done' ? section('Last drive', h('p', {}, 'Save it, and another robot can repeat it while you practise.'), h('button', { class: 'act', onclick: set(() => { const r = lastDrive!.setup.robots[0]; S.drives.push({ name: `Drive ${S.drives.length + 1}`, alliance: r.alliance, start: r.start, frames: lastDrive!.frames }); lastDrive = null; }) }, 'Save this drive')) : null,
    vs && S.quick ? fold('others', 'Computer robots', S.quick === 'team' && bot(0, 'Partner'), bot(1, S.quick === 'team' ? 'Opponent 1' : 'Opponent'), S.quick === 'team' && bot(2, 'Opponent 2'), h('button', { class: 'act', onclick: set(() => { if (!S.others.length) S.others = structuredClone(team); S.quick = ''; }) }, 'Set up robots myself'))
    : !skills ? fold('others', 'Other robots', S.others.length ? S.others.map((o, i) => h('div', { class: 'step' }, h('div', { class: 'step-head' }, h('b', {}, `Robot ${i + 2}`), iconButton('close', 'Remove robot', set(() => { S.others.splice(i, 1); }))),
      row('Alliance', select(o.alliance, [['red', 'Red'], ['blue', 'Blue']], v => set(() => { o.alliance = v; o.start = turned(o.start); })(), 'Alliance')),
      (S.robots.length > 1 || o.does === 'ai') && anyBot('Robot', o.robot && S.robots.some(r => r.name === o.robot) ? o.robot : '', o.alliance, o.does === 'ai' ? computerBot(S.game) : myRobot(S), o.does === 'ai' ? stock : 'Same as mine', v => set(() => { o.robot = v; })()),
      row('It will', select(o.does === 'still' ? 'still' : o.does === 'ai' ? `ai:${o.level ?? S.level}` : `${o.does}:${o.name}`, [['still', 'Stand still'], ...levels.map(l => [`ai:${l.id}`, `Play, ${l.name.toLowerCase()}`] as [string, string]), ...S.routines.map(r => [`routine:${r.name}`, `Run ${r.name}`] as [string, string]), ...S.drives.map(d => [`drive:${d.name}`, `Repeat ${d.name}`] as [string, string])], v => set(() => { const k = v.indexOf(':'); o.does = (k < 0 ? 'still' : v.slice(0, k)) as Other['does']; if (o.does === 'ai') { o.level = v.slice(k + 1) as Other['level']; o.name = ''; } else o.name = k < 0 ? '' : v.slice(k + 1); })(), 'Behaviour')),
      (o.does === 'still' || o.does === 'ai') && row('x, y, facing', h('div', { class: 'pose3' }, pose(o.start))))) : h('p', {}, 'None yet.'),
      S.others.length < 3 && h('button', { class: 'act', onclick: set(() => { const spots: Other[] = [{ alliance: 'red', does: 'still', name: '', start: { x: -6, y: -60, heading: 0 } }, { alliance: 'blue', does: 'still', name: '', start: { x: 60, y: 6, heading: 270 } }, { alliance: 'blue', does: 'still', name: '', start: { x: 6, y: 60, heading: 180 } }]; if (other) { const own = S.alliance === 'red' ? S.start : turned(S.start), far = [...G.starts].sort((a, b) => Math.hypot(b.x - own.x, b.y - own.y) - Math.hypot(a.x - own.x, a.y - own.y)); [far[0], turned(G.starts[0]), turned(G.starts[1] ?? G.starts[0])].forEach((p, i) => { spots[i].start = { ...p }; }); } const o = spots[S.others.length]; if (S.alliance === 'blue') { o.alliance = o.alliance === 'red' ? 'blue' : 'red'; o.start = turned(o.start); } S.others.push(o); }) }, icon('plus'), 'Add robot')) : null,
    fold('replays', 'Replays', ...replays.panel()),
  ].filter(x => x !== null) as HTMLElement[];
}
/** Everything that is the same for every match. */
function settingsPanel() {
  /** One group of settings: a heading, a line that says what it is for, and the controls under them. */
  const card = (title: string, note: string, wide: boolean, ...c: Kid[]) => h('section', { class: `set-card${wide ? ' wide' : ''}` }, h('div', { class: 'set-head' }, h('h2', {}, title), h('p', { class: 'set-note' }, note)), ...c);
  const themes: [Theme, string][] = [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], t = theme();
  return [
    h('div', { class: 'set-intro' }, h('h1', {}, 'Settings'), h('p', {}, 'Choose how BSIM looks, sounds and drives. Your choices are saved in this browser.')),
    h('div', { class: 'set-grid' },
      card('Appearance', 'How the field and the pages look.', false,
        row('Theme', h('div', { class: 'seg', role: 'group', 'aria-label': 'Theme' }, themes.map(([k, n]) => h('button', { 'aria-pressed': String(t === k), onclick: () => { setTheme(k); drawPanel(); } }, n)))),
        row('Picture quality', select(quality(), [['auto', 'Automatic'], ['high', 'High'], ['low', 'Low, for slow computers']] as [Quality, string][], v => { setQuality(v); drawPanel(); }, 'Picture quality')),
        h('p', { class: 'set-hint' }, 'Automatic lowers the quality when the picture stutters.'),
        check(effectsOn(), 'Effects when points are made', v => { setEffects(v); drawPanel(); }),
        check(wantsFull(), 'Matches use the full screen', v => { setWantsFull(v); drawPanel(); })),
      card('Sound', 'Sounds of the field, robots and buttons.', false, soundSettings()),
      card('Driving', 'Help behind the wheel.', false,
        check(S.antiTip, 'Anti-tip while driving', v => set(() => { S.antiTip = v; })()),
        h('p', { class: 'set-hint' }, 'Eases acceleration, braking and turning when the robot would tip over, so the driver does not tip it by default. With it off, only the raised-lift easing as before.')),
      card('Backup', 'Take your work to another computer.', false,
        h('p', {}, signedIn() ? 'Routines, drives and robots are saved in this browser and your profile.' : 'Routines, drives and robots are saved in this browser only.'),
        h('div', { class: 'btns' }, h('button', { class: 'act', onclick: async () => save('bsim-backup.json', JSON.stringify({ ...S, cadFiles: await packCad(cadIds()) })) }, 'Save to a file'), h('button', { class: 'act', onclick: () => pickFile(async t => { try { const { cadFiles, ...v } = JSON.parse(t); if (!Array.isArray(v.routines)) throw 0; if (cadFiles) await unpackCad(cadFiles); S = revive(v); editor.forget(); bots.forget(); touch(); drawPanel(); } catch { flag('That file is not a BSIM backup.', 'warn'); } }) }, 'Load from a file'))),
      card('Controls', 'Keyboard, any gamepad or a V5 controller.', true, ...controlsParts()),
      card('Replays', 'What to keep after a match.', true, ...replays.panel()),
    ),
    h('div', { class: 'set-foot' }, FAN()),
  ];
}
const load = (i: number) => { const g = setup?.game; if (g) { const by = setup!.robots[you()].alliance, at = LOADERS.filter(l => l.alliance === by).indexOf(LOADERS[i]); if (gameOf(g).loads) send({ t: 'bring', q: { at: Math.max(0, at), by } }); return; } const l = S.load; send({ t: 'load', loader: i, item: l.item, color: l.color, flip: l.flip, grayUp: l.grayUp }); };
const holdButton = (t: string, i: number) => { const up = (v: boolean) => () => send({ t: 'sleeve', loader: i, up: v }); return h('button', { class: 'act', title: 'Hold to keep it raised', onpointerdown: up(true), onpointerup: up(false), onpointerleave: up(false) }, t); };
const save = (name: string, text: string) => { const a = h('a', { href: URL.createObjectURL(new Blob([text])), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
const pickFile = (f: (t: string) => void) => { const i = h('input', { type: 'file', accept: '.json' }); i.onchange = async () => { const x = i.files?.[0]; if (x) f(await x.text()); }; i.click(); };

const MOD = /Mac|iP/.test(navigator.platform) ? '⌘' : 'Ctrl';
const swapRoutine = (i: number) => { S.current = i; tuner.forget(); rival = null; second.forget(); editor.forget(); path = []; trials.list = []; endPreview(); timeline.time = 0; rehearser.forget(); touch(); rehearse(); drawPanel(); overlay(); };
async function runRoutine(from = 0) { endPreview(); S.control = 'builtin'; S.useRoutine = true; if (S.kind === 'skills-driver') S.kind = 'practice'; saveStore(S); if (await reset()) { send({ t: 'start', from }); (document.activeElement as HTMLElement)?.blur(); } }
function routinePanel() {
  const r = routine(), R = rehearser.result, sel = editor.selected, copy = (x: typeof r, name: string) => { S.routines.push({ ...structuredClone(x), name }); swapRoutine(S.routines.length - 1); }, bring = (l: Routine[]) => { for (const x of l) S.routines.push({ ...x, name: fresh(x.name) }); swapRoutine(S.routines.length - l.length); flag(l.length === 1 ? 'The routine was added.' : `${l.length} routines were added.`, 'info'); }, limit = LIMIT(), late = R && limit && (!R.finished || R.time > limit);
  const rename = () => { const n = prompt('Routine name', r.name)?.trim().slice(0, 60); if (!n || n === r.name) return; if (!S.routines.some(x => x !== r && x.name === n)) { for (const o of S.others) if (o.does === 'routine' && o.name === r.name) o.name = n; r.name = n; } else return flag('Another routine already has that name.', 'warn'); touch(); drawPanel(); };
  const fact = (big: string, small: string) => h('div', {}, h('b', {}, big), h('span', {}, small));
  const off = R ? Math.hypot(R.odom[0] - R.path.at(-1)![0], R.odom[1] - R.path.at(-1)![1]) : 0;
  const aw = R && S.kind === 'h2h' ? R.look.findLast(l => l.at <= 15.01 && l.status.awpNow)?.status.awpNow?.[blue() ? 'blue' : 'red'] : undefined;
  return [section('Routine', h('div', { class: 'bar' }, select(String(S.current), S.routines.map((x, i) => [String(i), x.name]), v => swapRoutine(+v), 'Open routine'), iconButton('undo', 'Undo', () => editor.undo(), !editor.canUndo), iconButton('redo', 'Redo', () => editor.redo(), !editor.canRedo)),
      R && h('div', { class: `sum${rehearser.busy ? ' busy' : ''}` }, fact(`${R.time.toFixed(1)} s`, limit ? `of ${limit} s` : 'to finish'), fact(String(mine(R)), `${mine(R) === 1 ? 'point' : 'points'}${R.red + R.blue - mine(R) > 0 && !S.kind.startsWith('skills') ? `, ${R.red + R.blue - mine(R)} for ${blue() ? 'red' : 'blue'}` : ''}`), aw && fact(aw.ok ? '✓ AWP' : 'No AWP', aw.ok ? 'on its own' : `needs ${aw.needHalves} halves, ${aw.needGoals} goals`), fact(`${off.toFixed(1)} in`, 'odometry error')),
      aw && !aw.ok && h('p', {}, `For the AWP it lacks: ${lacks(aw)}.`), late ? (R.steps[r.steps.findLastIndex(s => !s.off)] && !R.steps.some(l => l?.stop) && R.time <= limit + 0.1 ? h('p', { class: 'fact' }, `The ${limit} s end during its last step. What it scored until then counts.`) : h('p', { class: 'bad' }, `This routine does not finish within ${limit} s.`)) : null, R && R.violations.length > 0 && h('p', { class: 'bad' }, `Breaks ${[...new Set(R.violations.map(v => v.rule))].join(', ')}: ${R.violations[0].text}`),
      h('div', { class: 'btns' }, h('button', { class: 'main', onclick: () => void runRoutine() }, 'Run routine'), sel > 0 && h('button', { class: 'act', title: 'Skips ahead to the chosen step, then runs at normal speed', onclick: () => void runRoutine(sel) }, 'Run from this step'), h('button', { class: 'act', onclick: () => showExport(r, myRobot(S), save) }, 'Export'), !inspecting && h('button', { class: 'act', onclick: () => showInspector(true) }, 'What each step does')),
      h('div', { class: 'links' }, h('button', { class: 'text', onclick: () => copy({ name: '', ...(r.game && { game: r.game }), start: r.start, steps: [] }, fresh('Routine')) }, 'New'), h('button', { class: 'text', title: 'From a file, a LemLib path or code', onclick: () => showImport(r, myRobot(S), bring) }, 'Import'), h('button', { class: 'text', onclick: () => copy(r, fresh(r.name)) }, 'Duplicate'), h('button', { class: 'text', onclick: rename }, 'Rename'), !r.game && h('button', { class: 'text', title: 'Makes a copy for the other half of your side of the field', onclick: () => copy(mirrored(r), fresh(`${r.name} mirrored`)) }, 'Mirror'), h('button', { class: 'text', disabled: S.routines.length < 2, onclick: () => { if (!confirm(`Delete "${r.name}"?`)) return; S.routines.splice(S.current, 1); swapRoutine(Math.max(0, S.current - 1)); } }, 'Delete'))),
    section('Steps', h('p', {}, uiOf(S.game)?.steps ?? 'Click the field to add a point after the chosen step. Click a pin, cup, goal or toggle for what the robot can do with it.', blue() ? ` Coordinates are written for red; blue runs them ${MIRRORED.has(S.game) ? 'mirrored from left to right' : 'turned half way round'}.` : ''),
      h('details', { class: 'how', open: opened.has('how'), ontoggle: (e: Event) => { if ((e.target as HTMLDetailsElement).open) opened.add('how'); else opened.delete('how'); } }, h('summary', {}, 'More ways to edit on the field'), h('dl', {}, [['Drag a point', 'Moves it'], ['Drag its knob', 'Turns the robot'], ['Alt and click a piece', 'Lines the robot up on it'], ['Arrow keys', 'Move the chosen point'], ['Hold Shift', 'Finer steps, or choose several steps'], [`${MOD} ↑ ↓`, 'Choose the step before or after'], ['Alt ↑ ↓', 'Move the chosen step'], [`${MOD} C, X, V, D`, 'Copy, cut, paste, duplicate, also into other routines'], [`${MOD} A`, 'Choose all steps'], ['+', 'Add a step'], [`${MOD} Z`, 'Undo'], ['Delete', 'Removes the chosen steps']].map(([a, b]) => [h('dt', {}, a), h('dd', {}, b)]))),
      editor.list(), editor.dock()), editor.values(), repeatPanel('routine'), fold('tune', 'Try a range of values', h('div', { id: 'tune' }), tuner.draw()), fold('compare', 'Compare with another version', comparePanel())];
}
/** The open routine beside another one, in numbers and as a line on the field. */
function comparePanel() {
  const r = routine(), R = rehearser.result, Q = rival?.result, line = (what: string, a: string, b: string | undefined) => h('tr', {}, h('th', { scope: 'row' }, what), h('td', {}, a), h('td', {}, b ?? '…')), rules = (x: Rehearsal) => [...new Set(x.violations.map(v => v.rule))].join(', ') || 'none', time = (x: Rehearsal) => (x.finished ? `${x.time.toFixed(1)} s` : 'not done'), d = Q && R ? mine(R) - mine(Q) : 0, dt = Q && R ? R.time - Q.time : 0;
  const others = S.routines.map((x, i): [string, string] => [`r:${i}`, x.name]).filter((x, i) => i !== S.current && S.routines[i].steps.length > 0), at = !rival ? '' : rival.own ? 'then' : `r:${S.routines.findIndex(x => x.name === rival!.of)}`;
  return [h('p', {}, 'Keep this version, then change the routine to compare them. The other run is the blue line on the field.'), row('Compare with', select(at, [['', 'Nothing'], ...(rival?.own ? [['then', 'The version you kept'] as [string, string]] : []), ...(R && !rehearser.busy ? [['now', rival?.own ? 'This version, keep it instead' : 'This version, keep it'] as [string, string]] : []), ...others], against, 'Compare with')),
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
    touch(); drawPanel(); if (S.others.length) flag('Other robots are still on the field. Remove them on the Set up page if they stand in the way.', 'warn');
  };
  return [section('PROS project', h('p', {}, 'Runs your project on the simulated robot. Your files are not changed.'),
      row('Project', all.length ? select(S.project, all.map(d => [d, short(d)]), v => { S.project = v; code.id = null; code.errors = []; code.note = ''; touch(); drawPanel(); }, 'Project') : 'None found', h('button', { class: 'text', onclick: async () => { const r = await api('/api/pick', {}).catch(() => null); if (r?.dir) { S.project = r.dir; code.id = null; touch(); drawPanel(); } } }, 'Choose folder')),
      h('div', { class: 'btns' }, h('button', { class: 'main', disabled: code.busy || !S.project, onclick: () => void go('auton') }, 'Run autonomous'), h('button', { class: 'act', disabled: code.busy || !S.project, onclick: () => void go('driver') }, 'Run driver control'), h('button', { class: 'act', disabled: code.busy || !S.project, onclick: () => void build() }, code.busy ? 'Building…' : 'Build')),
      example && !fits && h('div', {}, h('p', {}, 'This example drives an omni-wheel tank on a clear floor.'), h('button', { class: 'act', onclick: fit }, 'Set up robot, start and floor')),
      code.note && h('p', { class: code.errors.length || !code.id ? 'bad' : 'good' }, code.note), code.errors.slice(0, 20).map(e => h('div', { class: 'err' }, e.file && h('b', {}, `${e.file}, line ${e.line}`), e.text))),
    section('Brain screen', live.brain, live.pad), section('Output', live.log), repeatPanel('code'),
    section('Good to know', h('p', {}, 'Start position comes from the Set up page. Ports, wheels and sensors come from the Robots page and must match your code. The SD card, optical gestures and radio links are not simulated; using one shows a message in Output.'))];
}
// ---------- screens ----------
const TAB: Record<Screen, Tab> = { home: 'match', setup: 'match', play: 'match', online: 'match', settings: 'match', routines: 'routine', robots: 'robot', code: 'code' };
/** For everything that asks for one of the four areas by its name. A match that is on stays on the screen. */
function openTab(k: Tab) { go(k === 'routine' ? 'routines' : k === 'robot' ? 'robots' : k === 'code' ? 'code' : online.open && !online.on ? 'online' : shell.at === 'play' && (running() || online.on) ? 'play' : 'setup'); }
const shell: Shell = new Shell({ change: (to, from) => {
  if (from === 'play' && to !== 'play') { tutorial.stop(); if (online.on) { leaveOnline(true); return false; /* endOnline goes on from here */ } else if (running() || count) { if (setup?.kind !== 'practice' && !confirm('Leave this match? It ends here.')) return false; void reset(); } leaveFull(); }
  if (to === 'code' && SITE) return false; if (to === 'online') online.open = true; else if (from === 'online' && to !== 'play' && !online.on && !net.lobby?.room && !net.lobby?.queue) { online.open = false; if (net.state !== 'off') net.quit(); } // a room or a place in the queue stays while you look at something else
  document.body.dataset.screen = to; shell.at = to; drawer(false); title.textContent = to === 'setup' ? (S.kind === 'h2h' ? 'Match' : S.kind === 'practice' ? 'Practice' : 'Skills') : TITLES[to]; scene.attract = to === 'home'; staging();
  if (to === 'home') { playing = false; home.draw(); } showTab(TAB[to]); if (to === 'play' && (view === 'plan' || view === 'build')) setView('driver'); if (to === 'online' && !online.on && net.state === 'off') openOnline(); requestAnimationFrame(() => scene.resize());
} });
const go = (s: Screen) => shell.go(s);
/** The match loads and the keys, beside a match. */
function drawer(on: boolean) { if (on) document.body.dataset.drawer = ''; else delete document.body.dataset.drawer; loadsButton.setAttribute('aria-pressed', String(on)); }
function entries(): Entry[] {
  const G = gameOf(S.game), ready = G.levels.length > 0; const l: (Entry | false)[] = [
    { id: 'play', name: 'Play', run: () => { choose(ready ? (S.quick || 'duel') : 'own')(); go('setup'); } },
    G.kinds.includes('skills-driver') && { id: 'skills', name: 'Skills', run: () => { choose('skills')(); go('setup'); } },
    G.kinds.includes('practice') &&     { id: 'practice', name: 'Practice', run: () => { choose('free')(); go('setup'); } },
    { id: 'tutorial', name: 'Tutorial', about: 'Learn to drive and use the controls', run: () => tutorial.start() },
    { id: 'routines', name: 'Routines', run: () => go('routines') },
    { id: 'robots', name: 'Robots', run: () => go('robots') },
    { id: 'online', name: 'Multiplayer', run: () => { openOnline(); go('online'); } },
    !SITE && { id: 'code', name: 'Code', run: () => go('code') },
    { id: 'settings', name: 'Settings', run: () => go('settings') }]; return l.filter(x => !!x) as Entry[];
}
let menu: HTMLDialogElement | null = null;
function openMenu() {
  if (menu) return; const live = running() || !!count, held = live && !online.on && !paused; if (held) setPaused(true); if (scrub !== null) playing = false;
  menu = matchMenu(online.on ? 'Match' : live ? 'Paused' : 'Menu', [{ name: live ? 'Resume' : 'Back to the field', main: true, run: () => {} }, ...(!online.on ? [{ name: live ? 'Restart' : 'Start again', run: () => { if (paused) setPaused(false); void reset().then(ok => { if (ok) void start(); }); } }, ...(live && setup?.kind !== 'practice' ? [{ name: 'End now and score', run: () => { if (paused) setPaused(false); if (count) cancelCount(); else send({ t: 'stop' }); } }] : []), ...([0.25, 0.5, 1, 2].filter(v => v !== speed).map(v => ({ name: `Speed ${v}×`, main: false, run: () => { speed = v; send({ t: 'speed', v }); drawRun(); if (paused) setPaused(false); } })))] : []),
    { name: 'Controls', stay: true, run: () => controls.open() }, { name: isFull() ? 'Leave full screen' : 'Full screen', stay: true, run: () => (isFull() ? leaveFull() : enterFull()) }, { name: online.on ? 'Leave the match' : 'Leave', run: () => { if (paused) setPaused(false); go(online.on ? 'online' : 'home'); } }],
    goOn => { menu = null; if (goOn && held && paused) setPaused(false); });
}
document.addEventListener('fullscreenchange', () => { if (!isFull() && shell.at === 'play' && running() && !menu) openMenu(); scene.resize(); });
let moved = 0; for (const t of ['pointermove', 'pointerdown'] as const) addEventListener(t, () => { moved = performance.now(); document.body.classList.remove('still'); }); setInterval(() => { if (shell.at === 'play' && performance.now() - moved > 3000 && !document.querySelector('dialog[open]')) document.body.classList.add('still'); }, 500);
DefaultLoadingManager.onProgress = (url, n, of) => boot(`Loading ${/field/.test(url) ? 'the field' : /parts/.test(url) ? 'pins, cups and goals' : /vex/.test(url) ? 'robot parts' : 'the models'}`, 0.15 + 0.6 * n / Math.max(3, of)); void scene.loaded.then(() => boot('Starting the physics', 0.85)).catch(() => {});

// ---------- running ----------
addEventListener('keydown', e => {
  if (typing() || document.querySelector('dialog[open]')) return;
  if (e.metaKey || e.ctrlKey) {
    const k = e.key.toLowerCase(), plain = !getSelection()?.toString(); if ((tab === 'routine' || tab === 'robot') && k === 'z') { e.preventDefault(); const t = tab === 'robot' ? bots : editor; if (e.shiftKey) t.redo(); else t.undo(); }
    else if (tab === 'routine') { if (k === 'd') { e.preventDefault(); editor.duplicate(); } else if (k === 'a') { e.preventDefault(); editor.all(); } else if (k === 'c' && plain) editor.copy(); else if (k === 'x' && plain) { if (editor.copy()) editor.remove(); } else if (k === 'v') { e.preventDefault(); editor.paste(); } else if (k === 'arrowup' || k === 'arrowdown') { e.preventDefault(); editor.step(k === 'arrowup' ? -1 : 1); } } return;
  }
  if (tab === 'routine' && e.altKey && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) { e.preventDefault(); return editor.carry(e.code === 'ArrowUp' ? -1 : 1); }
  if (e.repeat) return; if (e.code === 'Escape' && !over.card.hidden) return showResult(false); if (e.code === 'Escape' && shell.at === 'play') { e.preventDefault(); return 'drawer' in document.body.dataset ? drawer(false) : openMenu(); } const side = online.on ? setup!.robots[you()].alliance : S.kind.startsWith('skills') ? 'red' : S.alliance, mine = LOADERS.map((l, i) => ({ l, i })).filter(x => x.l.alliance === side).map(x => x.i);
  if (tab === 'routine' && (e.key === '+' || e.key === '=')) return editor.toggleAdd();
  if (tab === 'routine' && e.code === 'Escape' && !document.querySelector('dialog[open]')) editor.pick(-1);
  if (tab === 'routine' && view === 'plan' && !running() && /^Arrow/.test(e.code)) { const k = e.shiftKey ? 0.1 : 0.5, d = { ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, k], ArrowDown: [0, -k] }[e.code]!; editor.nudge(d[0], d[1]); }
  else if (keyAct(e.code)) act(keyAct(e.code)!, mine);
  else if (e.code === 'KeyM' && keyFree('KeyM')) { setSound({ on: !sound().on }); flag(sound().on ? 'Sound on' : 'Sound off', 'info'); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && tab === 'routine') editor.remove();
});
/** A match action, from a key or a button of the controller. */
function act(a: MatchAct, mine: number[]) {
  if (a === 'pause' && shell.at === 'play') openMenu(); else if (a === 'pause' && !online.on && (running() || count)) setPaused(!paused); else if (a === 'reset' && !online.on) askReset(); else if (a === 'camera') setView(VIEWS[(VIEWS.findIndex(v => v[0] === view) + 1) % VIEWS.length][0]); else if (a === 'help' && tab === 'match') toggleKeys(); else if (a === 'load1') load(mine[0]); else if (a === 'load2') load(mine[1]);
}
/** The window for changing keys and buttons. A match on this computer waits meanwhile. */
const controls = new ControlsPanel({ controls: () => S.controls, robot: () => (online.on && setup ? setup.robots[you()].config : myRobot(S)), view: camera, code: () => (setup && running() ? !!setup.robots[you()].code : S.control === 'code'), changed: () => { saveStore(S); overSig = ''; }, opened: () => { if (online.on || paused || !(running() || count)) return () => {}; setPaused(true); return () => { if (paused && !online.on) setPaused(false); }; }, closed: () => { if (tab !== 'code') drawPanel(); drawOver(); } });
const tutorial = new Tutorial({
  prepare: () => {
    set(() => {
      const G = gameOf(S.game);
      S.kind = 'practice'; S.quick = ''; S.useRoutine = false; S.autonAi = false; S.control = 'builtin'; S.bare = true; S.alliance = 'red';
      S.start = { ...(G.starts[0] ?? defaults().start) };
    })();
  },
  setup: () => { choose('duel')(); go('setup'); },
  data: on => showData(on), drawer: on => drawer(on),
});
document.body.append(tutorial.el);
let askedAt = -9e9;
/** One slip of the finger must not throw a match away. */
function askReset() { if (running() && setup?.kind !== 'practice' && performance.now() - askedAt > 2000) { askedAt = performance.now(); flag(`Press ${padUsed || !actKey('reset') ? 'the reset button' : actKey('reset')} again to reset the match`, 'warn'); } else { askedAt = -9e9; void reset(); } }
/** What stick-up means in this view, as the user chose. Null for tanks and for the user's own code, which decide by themselves. */
const facing = () => { if (!setup || setup.robots[you()].code || !holonomic(setup.robots[you()].config)) return null; const v = camera(); return faceOf(v, S.controls.steer[v], setup.robots[you()].alliance, v === 'free' ? scene.heading : 0); };
addEventListener('keydown', () => { padUsed = false; });
let last = performance.now(), lastPad: Pad | null = null, up = [false, false], padName: string | null = null, invSig = '', stepNow = -2, mineSide = '', mineIdx: number[] = [], hudSig = '';
/** The value a pad sends to the robot, compared without making text of it every picture. */
const samePad = (a: Pad | null, b: Pad) => !!a && a.buttons === b.buttons && a.face === b.face && a.axes[0] === b.axes[0] && a.axes[1] === b.axes[1] && a.axes[2] === b.axes[2] && a.axes[3] === b.axes[3];
/** The first picture can be stamped earlier than this script ran, so no time is negative here. */
function tick(now: number) {
  const dt = Math.max(0, Math.min(0.1, (now - last) / 1000)); last = now; const code0 = !!setup?.robots[you()].code, { pad, name, used } = readPad(dt, { face: facing(), heading: status?.robots[you()]?.heading, tank: !!setup && !holonomic(setup.robots[you()].config), code: code0, easy: S.controls.driving === 'easy', hold: !online.on /* over a slow line it would steer too late */ }); if (!samePad(lastPad, pad)) { lastPad = pad; send({ t: 'pad', pad }); }
  const side = setup?.robots[you()].alliance ?? 'red'; if (side !== mineSide) { mineSide = side; mineIdx = LOADERS.map((l, i) => ({ l, i })).filter(x => x.l.alliance === side).map(x => x.i); } const mine = mineIdx;
  if (!document.querySelector('dialog[open]')) for (const a of padActs()) act(a, mine); else padActs(); (['sleeve1', 'sleeve2'] as const).forEach((k, i) => { const v = holding(k); if (v !== up[i]) { up[i] = v; send({ t: 'sleeve', loader: mine[i], up: v }); } });
  if (name !== padName) { flag(name ? `Controller connected: ${name}` : 'Controller disconnected. Its sticks now read as centred.', 'warn'); padName = name; if (tab === 'match' && !typing()) drawPanel(); } const note = padName ?? 'Keyboard'; if (el.note.textContent !== note) el.note.textContent = note;
  if (playing && scrub !== null) { const c = rec?.clip, p = c ? c.place(c.when(scrub) + dt * speed) : 0; if (!c || p >= c.length - 1) playing = false; if (c) seekTo(p, true); }
  if (used) padUsed = true; if (!name) padUsed = false;
  if (replayButton && (replayButton.textContent === 'Pause') !== playing) replayButton.textContent = playing ? 'Pause' : 'Play';
  timeline.tick(dt); countDown(dt);
  if (now - hudAt > 100) { hudAt = now; drawHud(); drawOver(); const tr = status?.robots[you()]; tutorial.check({ screen: shell.at, kind: setup?.kind ?? S.kind, live: shell.at === 'play' && setup?.kind === 'practice' && status?.phase === 'driver' && !!tr, x: tr?.x ?? 0, y: tr?.y ?? 0, heading: tr?.heading ?? 0, view: camera(), keys: S.keys, data: data.on, drawer: 'drawer' in document.body.dataset }); if (tab === 'robot') bots.live(); if (tab === 'routine') editor.live(); const inv = JSON.stringify(status?.loads); if (tab === 'match' && inv !== invSig && !typing()) { invSig = inv; drawPanel(); } if (tab === 'routine' && !editor.overlay.hasAttribute('hidden') && running() && !document.querySelector('.overlay:active')) { editor.draw(); const st = status?.robots[0]?.step ?? -2; if (st !== stepNow) { stepNow = st; el.panel.querySelectorAll('.step').forEach(x => x.classList.toggle('now', +(x as HTMLElement).dataset.step! === st)); } } }
  scene.render(dt, now); builder.render(); requestAnimationFrame(tick);
}
new ResizeObserver(() => { scene.resize(); overlay(); }).observe(el.view);
home.draw(); shell.begin(online.open || net.known ? 'online' : screenOf(location.hash)); drawTabs(); { const first = tab as Tab; setView(first === 'routine' ? 'plan' : first === 'robot' ? 'build' : 'driver'); drawPanel(); drawRun(); if (first === 'routine') rehearse(); }
if ((online.open || net.known) && net.state === 'off') openOnline();
/** The first field. Saved settings that cannot start must not keep the page shut: then it opens with the usual field and says what is wrong. */
async function firstField() {
  if (S.control === 'code') uncover(); /* building a project takes a while */ if (await openField()) uncover();
}
/** Sets the field up, with the game's usual match when the saved one cannot start. Then it says so by `true`. */
async function openField() {
  const n = resetting + 1; if (await reset() || resetting !== n || online.on || (setup && (setup.game ?? 'override') === S.game)) return false;
  await reset(makeSetup({ ...defaults(), ...sectionOf(S.game), game: S.game, alliance: S.alliance }, null)); dirty = true; return true;
}
scene.loaded.then(() => { openStudio(); return online.on ? undefined : firstField(); }).catch(e => { cover.textContent = `Could not load the field models: ${(e as Error).message}`; bootFailed(cover.textContent); });
void pruneCad(cadIds()); if (!SITE) void listProjects(); requestAnimationFrame(tick);
