// The multiplayer part of the Set up page: the queue, private rooms and who sits where.
import { LEVELS, type Level } from '../core/ai.ts';
import type { Alliance } from '../core/field.ts';
import { aiProblem } from '../core/mechs.ts';
import { problems, type RobotConfig } from '../core/robot.ts';
import { robotLine } from './robot-picker.ts';
import { account, cloudUrl } from '../net/cloud.ts';
import { WEB, invited, waysIn, type NetClient } from '../net/client.ts';
import { STAND_IN, slim, tooLong, tooManySensors, type Plan, type RoomView, type SeatView } from '../net/messages.ts';
import { cannotStart } from '../core/start.ts';
import { GAMES, gameOf } from '../games/index.ts';
import type { GameId } from '../games/game.ts';
import { check, h, row, section, select } from './dom.ts';
import { gamepads } from './input.ts';
import type { PlanKind, Store } from './store.ts';

export interface PlayHost { net: NetClient; store(): Store; robot(): RobotConfig; save(): void; redraw(): void; warn(t: string): void; /** the page runs on the host's own computer, next to the code tools */ home: boolean; /** opens the window with all robots */ pickRobot(): void; openGame(id: GameId): void; leave(): void }
const levelName = (l: Level) => LEVELS.find(x => x.id === l)!.name.toLowerCase(), SIDES: Alliance[] = ['red', 'blue'];
/** CAD stays at home: it changes little in a match and can be large. */
export const sent = (r: RobotConfig): RobotConfig => ({ ...r, cad: [], hideBuiltin: false });
/** What keeps this robot out of an online match, or undefined. */
const illegal = (r: RobotConfig): string | undefined => tooManySensors(r) ?? problems(sent(r))[0];
const routine = (o: PlayHost) => { const s = o.store(); return s.routines[s.current]; };
/** Why the chosen routine cannot be used online, or null. */
const unfit = (o: PlayHost) => { const r = routine(o), bad = cannotStart({ start: r.start, config: o.robot(), alliance: 'red' }, o.store().game); return bad ? `${r.name} cannot be used: ${bad}.` : tooLong(slim(r)) ? `${r.name} is too long for an online match.` : null; };
const plan = (o: PlayHost): Plan => { const by = o.store().net.plan; return by === 'routine' ? { by, routine: slim(routine(o)) } : { by }; };
/** Says that you are ready, with your robot and what it does in autonomous. */
function ready(o: PlayHost, on = true) { const bad = on && o.net.lobby?.room?.auton && o.store().net.plan === 'routine' ? unfit(o) : null; if (bad) return o.warn(bad); o.net.send({ t: 'ready', on, robot: sent(o.robot()), plan: o.net.lobby?.room?.auton ? plan(o) : { by: 'computer' } }); }
/** Copies also where the browser has no clipboard for the page: over plain http in the local network. */
async function copyText(text: string) { try { await navigator.clipboard.writeText(text); return true; } catch { const t = h('textarea', { style: 'position:fixed;opacity:0' }); t.value = text; document.body.append(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok; } }
const copy = (text: string, what: string, cls = 'text') => h('button', { class: cls, onclick: (e: Event) => { const b = e.currentTarget as HTMLElement; void copyText(text).then(ok => { b.textContent = ok ? 'Copied' : 'Select the text and copy it'; }); } }, what);
const ways = (o: PlayHost, room = '') => WEB ? [`${location.origin}${location.pathname}#room=${room}`] : waysIn({ home: o.home, origin: location.origin, secret: o.net.secret }, o.net.lobby?.links ?? [], room);
const ALONE = () => h('p', {}, 'Now only tabs on this computer can join. To play with friends, stop the simulator in Terminal and start it with ', h('code', {}, 'npm run friends'), '.');
/** Goes to the room of the invite link. Call when the page has reached the server. */
export function arrive(o: PlayHost) {
  if (WEB) return enter(o);
  const to = invited(location.hash), v = o.net.lobby; if (!to || o.net.state !== 'on' || !v) return; if (v.room?.phase === 'play') return; history.replaceState(null, '', location.pathname + location.hash.replace(/[#&]room=[A-Za-z]*/, '').replace(/^&/, '#')); code = to;
  if (illegal(o.robot())) return o.warn(`Your robot cannot play yet, so you are not in room ${to}. Choose another robot and press Join.`); if (v.room?.code !== to) o.net.send({ t: 'join', code: to, robot: sent(o.robot()) });
}
let code = '';
/** Without a server the page belongs to one room. Asks to be let in, once on each connection. Whoever made the room sets it up first. */
function enter(o: PlayHost) {
  const { net } = o, v = net.lobby, p = net.place, n = o.store().net; if (net.state !== 'on' || !v || !p) return; if (invited(location.hash) === p.code) history.replaceState(null, '', location.pathname + location.search); if (v.room || net.entered) return; net.entered = true;
  const bad = illegal(o.robot()); if (bad) { net.said = `This robot cannot play against others yet. ${bad} Choose another one.`; return o.redraw(); } const robot = sent(o.robot()); net.send(p.role === 'host' ? { t: 'create', game: o.store().game, size: n.size, fill: n.fill, auton: n.auton, robot } : { t: 'join', code: p.code, robot });
}
/** Goes to the room of a friend, or with no code makes a new one. */
function move(o: PlayHost, to: string | null) { if (!to) { history.replaceState(null, '', location.pathname + location.search); o.net.quit(); return o.net.connect(o.store().net.name); } if (to.length < 5) return o.warn('Type the five letters of the room code.'); location.hash = `room=${to}`; }
const codeField = (join: () => void) => h('input', { type: 'text', class: 'code', value: code, maxlength: 5, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'ABCDE', 'aria-label': 'Room code', oninput: (e: Event) => { const i = e.target as HTMLInputElement; code = i.value = i.value.toUpperCase().replace(/[^A-Z]/g, ''); }, onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') join(); } });
const joinOther = (o: PlayHost) => { const go = () => move(o, code); return section('Join with a code', h('div', { class: 'link' }, codeField(go), h('button', { class: 'act', onclick: go }, 'Join room'))); };
const gameRow = (now: GameId, pick: (id: GameId) => void) => row('Game', select(now, GAMES.map(g => [g.id, g.name] as [GameId, string]), pick, 'Game'));
/** Rooms of other people that anybody can join. */
function openRooms(o: PlayHost) {
  const l = o.net.rooms, bad = !!illegal(o.robot()), go = (code: string) => (WEB ? o.net.pick(code) : o.net.send({ t: 'join', code, robot: sent(o.robot()) }));
  return section('Open games', l.length ? h('ul', { class: 'rooms' }, l.map(r => h('li', {}, h('span', { class: 'dots', role: 'img', 'aria-label': `${r.people} of ${r.size * 2} players` }, Array.from({ length: r.size * 2 }, (_, i) => h('i', { class: i < r.people ? 'on' : '' }))), h('span', { class: 'host' }, h('b', {}, r.name), h('small', {}, [gameOf(r.game).name, `${r.size} v ${r.size}`, r.rating !== null && `rating ${r.rating}`].filter(Boolean).join(' · '))), h('button', { class: 'act', disabled: bad, 'aria-label': `Join ${r.name}`, onclick: () => go(r.code) }, 'Join')))) : h('p', { role: 'status' }, 'No open games right now.'));
}
const anybody = (o: PlayHost) => cloudUrl() ? strangers(o) : section('Find a match', h('p', { role: 'status' }, o.net.calling ? 'The next person who looks for a match joins this room. You can practise until then.' : 'Plays somebody who is looking right now. You connect directly, so each browser learns the other’s internet address.'), h('div', { class: 'btns' }, h('button', { class: 'act', onclick: () => o.net.findAnybody(!o.net.calling) }, o.net.calling ? 'Stop looking' : 'Find somebody')));
/** The same with our server: how many are looking, and a room that anybody may join. */
function strangers({ net }: PlayHost) {
  const n = (net.looking ?? 0) - (net.calling ? 1 : 0), many = n > 0 ? `${n} ${net.calling ? 'more ' : ''}${n === 1 ? 'person is' : 'people are'} looking for a match right now.` : net.looking === null ? '' : `Nobody${net.calling ? ' else' : ''} is looking for a match right now.`;
  return section('Find a match', h('p', { role: 'status' }, net.calling ? `Looking for an opponent… ${many} You can practise while you wait.` : `${many} You usually connect directly, so each browser learns the other’s internet address.`),
    h('div', { class: 'btns' }, h('button', { class: 'act', onclick: () => net.findAnybody(!net.calling) }, net.calling ? 'Stop looking' : 'Find somebody')));
}
const DIRECT = 'You connect directly, so you can see each other’s internet address.';
export const FAN = () => h('p', { class: 'fan' }, h('small', {}, 'A fan project, not affiliated with VEX Robotics or the RECF.'));
/** Everything before you are in a room, where rooms run in browsers. */
function webPanel(o: PlayHost, robot: HTMLElement | false): (HTMLElement | null)[] {
  const { net } = o, guest = net.place?.role === 'guest', title = guest ? `Room ${net.place!.code}` : 'Play with friends', btn = (cls: string, text: string, f: () => void) => h('button', { class: cls, onclick: f }, text);
  if (net.state === 'closed') return [section(title, h('p', { class: 'bad', role: 'alert' }, net.why), h('div', { class: 'btns' }, btn('main', guest ? 'Try again' : 'Open a new room', () => (guest ? net.connect(o.store().net.name) : move(o, null))), guest && btn('act', 'Make my own room', () => move(o, null)))), joinOther(o)];
  if (net.state === 'on' && net.lobby && net.entered && net.said) return [section(title, h('p', { class: 'bad', role: 'alert' }, net.said), guest ? h('p', {}, 'This page keeps trying.') : null, robot, h('div', { class: 'btns' }, !guest && btn('main', 'Open the room', () => { net.entered = false; net.said = ''; enter(o); }), guest && btn('act', 'Make my own room', () => move(o, null))))];
  if (net.state === 'retry' && net.lobby) return [section(title, h('p', { class: 'bad', role: 'status' }, 'The connection was lost. Trying again…'), net.lobby.room?.phase === 'play' ? h('p', {}, 'If the room is still there, the computer drives your robot until you are back.') : null, h('div', { class: 'btns' }, btn('act', 'Give up', o.leave)))];
  return [section(title, h('p', { role: 'status' }, guest ? (net.state === 'on' ? 'Asking for a place…' : net.step || 'Connecting…') : 'Opening your room…'), h('p', {}, DIRECT), h('div', { class: 'btns' }, btn('act', 'Cancel', o.leave)))];
}
/** Who drives this seat, in words. */
export const driverOf = (s: SeatView) => (s.ai ? (s.name ? `Computer drives for ${s.name}` : `Computer, ${levelName(s.ai)}`) : s.name ?? 'Free');
export function playPanel(o: PlayHost): (HTMLElement | null)[] {
  const { net } = o, S = o.store(), n = S.net, v = net.lobby, fillPick = (value: Level | null, set: (l: Level | null) => void) => select(value ?? '', [['', 'Wait for people'], ...LEVELS.map(l => [l.id, `Computer, ${l.name.toLowerCase()}`] as [string, string])], x => set((x || null) as Level | null), 'Empty places');
  const robot = S.robots.length > 1 && robotLine('Your robot', o.robot(), v?.room?.seats.find(s => s.you)?.side ?? 'red', o.pickRobot), fault = illegal(o.robot()), legal = !fault;
  if (WEB && !(net.state === 'on' && v?.room)) return webPanel(o, robot);
  if (net.state === 'closed') return [section('Multiplayer', h('p', { class: 'bad' }, net.why), h('div', { class: 'btns' }, h('button', { class: 'main', onclick: () => net.connect(n.name) }, 'Connect again')))];
  if (net.state === 'retry') return [section('Multiplayer', h('p', { class: 'bad' }, 'The connection was lost. Trying again…'), v?.room?.phase === 'play' ? h('p', {}, 'The computer drives your robot until you are back.') : null, h('div', { class: 'btns' }, h('button', { class: 'act', onclick: o.leave }, 'Give up')))];
  if (net.state !== 'on' || !v) return [section('Multiplayer', h('p', {}, 'Connecting…'))];
  if (v.room) {
    const r = v.room, alone = r.seats.filter(s => s.name).length < 2, open = WEB && net.place?.role === 'host' && (r.phase === 'wait' || (r.phase === 'over' && !!cloudUrl())) && r.seats.some(s => !s.name);
    return [open && alone && cloudUrl() ? openRooms(o) : null, open && alone ? anybody(o) : null, room(o, r, robot, fault, fillPick), open && alone ? joinOther(o) : null, open && !alone ? anybody(o) : null, WEB && r.phase !== 'play' ? FAN() : null];
  }
  if (v.queue) {
    const q = v.queue, need = q.size * 2 - q.waiting;
    return [section(`In the queue: ${gameOf(q.game).name}, ${q.size} v ${q.size}`, h('div', { class: 'place', role: 'status' }, h('b', {}, q.place), h('span', {}, q.place === 1 ? 'You are first' : `${q.place - 1} ${q.place === 2 ? 'person is' : 'people are'} before you`)),
      h('p', {}, need > 0 ? `Waiting for ${need} more ${need === 1 ? 'player' : 'players'}.` : 'Enough players are here. The next match forms now.', q.fillIn !== null && ` The computer fills the empty places in ${q.fillIn} s.`), h('p', {}, 'You can practise while you wait. The match takes over when it is ready.'), h('div', { class: 'btns' }, h('button', { class: 'act', onclick: () => net.send({ t: 'leave' }) }, 'Leave the queue')))];
  }
  const size = (k: 1 | 2) => h('button', { 'aria-pressed': String(n.size === k), onclick: () => { n.size = k; o.save(); o.redraw(); } }, `${k} v ${k}`), join = () => { if (code.length < 5) return o.warn('Type the five letters of the room code.'); net.refused = ''; net.send({ t: 'join', code, robot: sent(o.robot()) }); };
  return [openRooms(o), section('Join with a code', net.refused && h('p', { class: 'bad', role: 'alert' }, net.refused), h('div', { class: 'link' }, codeField(join), h('button', { class: 'act', disabled: !legal, onclick: join }, 'Join room'))),
    h('section', { class: 'quick' }, h('h2', {}, 'New game'), bare(), name(o, v.name), gameRow(S.game, o.openGame), robot, row('Match', h('div', { class: 'seg' }, size(1), size(2))), row('Empty places', fillPick(n.fill, l => { n.fill = l; o.save(); o.redraw(); })), check(n.auton, 'Start with autonomous, 15 seconds', on => { n.auton = on; o.save(); o.redraw(); }),
    !legal && h('p', { class: 'bad' }, `This robot cannot play against others yet. ${fault}`),
    h('button', { class: 'main big-start', disabled: !legal, onclick: () => net.send({ t: 'create', game: S.game, size: n.size, fill: n.fill, auton: n.auton, robot: sent(o.robot()) }) }, 'Create a room')),
    section('Play whoever is here', h('p', {}, `${v.online === 1 ? 'Nobody else is' : `${v.online - 1} other${v.online === 2 ? ' is' : 's are'}`} online. ${v.waiting[n.size]} in the queue for ${n.size} v ${n.size}.${n.auton ? ' A match has autonomous when everybody in it wants it.' : ''}`), h('div', { class: 'btns' }, h('button', { class: 'act', disabled: !legal, onclick: () => net.send({ t: 'queue', game: S.game, size: n.size, fill: n.fill, auton: n.auton, robot: sent(o.robot()) }) }, 'Join the queue'))), invite(o)];
}
/** Whoever is signed in plays under the nickname of the profile. */
const name = (o: PlayHost, now: string) => { if (cloudUrl() && account.get()) return false; const n = o.store().net; return row('Your name', h('input', { type: 'text', value: n.name, maxlength: 20, placeholder: now, 'aria-label': 'Your name', oninput: (e: Event) => { n.name = (e.target as HTMLInputElement).value; o.save(); }, onchange: () => o.net.send({ t: 'name', name: n.name }) })); };
/** Phones and tablets show the match, but the robot needs keys or sticks. */
const bare = () => matchMedia('(hover: none) and (pointer: coarse)').matches && !gamepads().length && h('p', { class: 'bad' }, 'You drive with a keyboard or a gamepad, and this device seems to have neither.');
const linkList = (l: string[]) => l.map((x, i) => h('div', { class: 'link' }, h('code', {}, x), copy(x, 'Copy link', i ? 'text' : 'act')));
function invite(o: PlayHost) {
  const l = ways(o); return l.length ? section('Let others in', h('p', {}, l.length > 1 ? 'They open this link in a browser. If the first does not work, try the next.' : 'They open this link in a browser.'), linkList(l)) : section('Let others in', ALONE());
}
function room(o: PlayHost, r: RoomView, robot: HTMLElement | false, fault: string | undefined, fillPick: (v: Level | null, set: (l: Level | null) => void) => HTMLElement) {
  const { net } = o, legal = !fault, me = r.seats.find(s => s.you)!, play = r.phase === 'play', over = r.phase === 'over', free = r.seats.filter(s => !s.name).length, want = r.seats.filter(s => !s.name && !s.bot).length, iAmHost = r.seats.some(s => s.you && s.host), other: Alliance = me.side === 'red' ? 'blue' : 'red', wait = r.seats.filter(s => s.name && !s.ready && !s.you);
  const alone = WEB && r.seats.filter(s => s.name).length < 2, host = WEB && net.place?.role === 'host', keep = (f: () => void) => { if (iAmHost) { f(); o.save(); } }; // the same again after a reload
  if (r.private && !WEB) code = r.code; // still there after leaving by mistake
  const again = r.seats.flatMap(s => (s.name && s.ready && !s.you ? [s.name] : [])), links = r.private ? ways(o, r.code) : [], n = o.store().net, bad = r.auton && n.plan === 'routine' ? unfit(o) : null, state = (s: SeatView) => (play ? (s.ai ? '' : 'Driving') : !s.name ? '' : !s.online ? 'Away' : s.ready ? 'Ready' : 'Not ready');
  const say = r.busy ? 'All fields are in use. Your match starts as soon as one is free.' : free && !r.fill && over && !r.private ? 'Somebody left, so there is no rematch. Go back to the queue for a new match.' : want && !r.fill ? `Waiting for ${want} more ${want === 1 ? 'player' : 'players'} to join.${r.private && iAmHost ? ' Or put a computer on one of the empty seats.' : ''}` : !me.ready && !wait.length && r.seats.some(s => s.name && !s.you) && r.left === null && !over ? 'Everybody else is ready. Press Ready to start.' : !me.ready ? (r.left !== null ? `Press Ready within ${r.left} s, or you lose your place.` : over ? (again.length ? `${again.join(' and ')} ${again.length > 1 ? 'want' : 'wants'} a rematch.` : 'Everybody has to agree to play again.') : 'The match starts when everybody is ready.') : wait.length ? `Waiting for ${wait.map(s => (s.online ? s.name : `${s.name}, who lost the connection`)).join(' and ')}${wait.every(s => s.online) ? ' to press Ready' : ''}.` : 'Starting…';
  return section(play ? 'Match running' : over ? 'Play again?' : r.private ? (alone && host ? 'Your room' : `${r.seats.find(s => s.host)?.name ?? 'Private'}’s room`) : 'Match found',
    host && !net.house?.found && !play && h('p', { class: 'bad', role: 'status' }, 'Friends cannot find the room yet, because the meeting point does not answer. Trying again… Check your internet connection if this stays.'),
    r.private && !play && h('div', { class: 'link' }, h('b', { class: 'room-code' }, r.code), copy(r.code, 'Copy code')), r.private && !play && free > 0 && !(over && r.fill) && (links.length ? [h('p', {}, WEB ? 'Send your friends this link. It opens this room in their browser.' : 'Send your friends this link. It leads straight into this room.'), alone ? [h('div', { class: 'btns' }, copy(links[0], 'Copy the link for friends', 'main')), h('div', { class: 'link' }, h('code', {}, links[0]))] : linkList(links.slice(0, 2)), host && h('p', {}, `Keep this page open. The match runs in it. ${DIRECT}`)] : ALONE()),
    h('div', { class: 'teams' }, SIDES.map(a => h('div', { class: a }, h('h3', {}, a === 'red' ? 'Red' : 'Blue'), r.seats.map((s, i) => ({ s, i })).filter(x => x.s.side === a).map(({ s, i }) => h('div', { class: `seat${s.you ? ' you' : ''}${s.ready && !play ? ' ok' : ''}` }, h('b', {}, driverOf(s), s.you && !s.ai && ' (you)'), [s.host && 'Host', s.name && s.robot, state(s)].filter(Boolean).map(t => h('small', {}, t)), iAmHost && r.private && !play && !s.name ? select(String(s.bot ?? ''), [['', 'No computer'], ...LEVELS.map(l => [l.id, `Computer, ${l.name.toLowerCase()}`] as [string, string])], x => net.send({ t: 'bot', seat: i, level: (x || null) as Level | null }), 'Computer for this seat') : iAmHost && r.private && s.name && !s.you ? h('button', { class: 'text kick', 'aria-label': `Remove ${s.name}`, onclick: () => { if (!play || confirm(`Remove ${s.name}? The computer drives the robot from here on.`)) net.send({ t: 'kick', seat: i }); } }, 'Remove') : null))))),
    play && r.private && r.seats.some(s => s.ai && s.name) && links.length > 0 && [h('p', {}, 'Whoever dropped out can come back with this link.'), linkList(links.slice(0, 1))],
    !play && [h('p', { role: 'status', class: 'say' }, say), bare(), !me.ready && name(o, me.name!), !me.ready && robot, r.private && (iAmHost ? gameRow(r.game, o.openGame) : h('p', {}, `Game: ${gameOf(r.game).name}`)), r.private && iAmHost && row('Match', h('div', { class: 'seg' }, ([1, 2] as const).map(k => h('button', { 'aria-pressed': String(r.size === k), onclick: () => { keep(() => { n.size = k; }); if (r.size !== k) net.send({ t: 'size', size: k }); } }, `${k} v ${k}`)))), r.private && iAmHost && row('Empty places', fillPick(r.fill, l => { keep(() => { n.fill = l; }); net.send({ t: 'fill', fill: l }); })), r.private && iAmHost && (!WEB || !!cloudUrl()) && check(WEB ? net.listed : r.listed, 'Show in open games', on => (WEB ? net.list(on) : net.send({ t: 'list', on }))),
      r.private ? (iAmHost ? check(r.auton, 'Start with autonomous, 15 seconds', on => { keep(() => { n.auton = on; }); net.send({ t: 'auton', on }); }) : h('p', {}, r.auton ? 'The match starts with 15 seconds of autonomous.' : 'The match starts with driver control.')) : h('p', {}, r.auton ? 'The match starts with 15 seconds of autonomous.' : n.auton ? 'No autonomous this time, because not everybody chose it.' : 'The match starts with driver control.'),
      r.auton && !me.ready && row('In autonomous', select(n.plan, [['computer', `Computer drives my robot, ${levelName(r.fill ?? STAND_IN)}`], ['routine', `Run ${routine(o).name}`], ['still', 'My robot stands still']], v => { n.plan = v as PlanKind; o.save(); o.redraw(); }, 'In autonomous')), r.auton && !me.ready && n.plan === 'computer' && r.game === 'override' && aiProblem(o.robot()) && h('p', {}, aiProblem(o.robot())!), bad && !me.ready && h('p', { class: 'bad' }, bad), !legal && h('p', { class: 'bad' }, `Your robot cannot play yet. ${fault}`),
      h('button', { class: me.ready || (alone && !r.fill) ? 'act big-start' : 'main big-start', disabled: !legal || (!!bad && !me.ready) || (over && !r.private && free > 0 && !r.fill), onclick: () => ready(o, !me.ready) }, me.ready ? 'Not ready after all' : over ? 'Rematch' : 'Ready')],
    h('div', { class: 'btns' }, !play && r.seats.some(s => s.side === other && !s.name) && h('button', { class: 'act', onclick: () => net.send({ t: 'side', side: other }) }, `Switch to ${other}`), over && !r.private && h('button', { class: 'act', onclick: () => requeue(o) }, 'Back to the queue'), !play && h('button', { class: 'act', onclick: o.leave }, 'Leave')));
}
/** Leaves the room and waits for new opponents. */
export function requeue(o: PlayHost) { const n = o.store().net, r = o.net.lobby?.room; o.net.send({ t: 'queue', game: r?.game ?? o.store().game, size: r?.size ?? n.size, fill: n.fill, auton: n.auton, robot: sent(o.robot()) }); }
export const rematch = (o: PlayHost) => ready(o);
