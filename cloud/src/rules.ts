// What the server accepts. The page uses these too, so both say the same.
export const NAME = { least: 3, most: 16 }, TEAM = /^[0-9]{1,5}[A-Z]?$/;
export const LIMITS = { replay: 1_800_000, save: 900_000, robot: 40, /** new profiles a day from one address: a school shares one */ profiles: 40, /** tries to sign in a day from one address */ logins: 60, /** tries to sign in by name a day for one nickname: the recovery code is not counted this way */ name: 20, /** scores a day by one player */ scores: 200, saves: 500, results: 200, flags: 20, /** rated matches a day between the same two players */ rated: 5, /** boards a day that somebody at one address may enter for the first time, since every one takes room */ boards: 120, /** places on a board that are counted */ places: 200 };
/** Relayed matches share the daily limits of the free plan with everything else, so they get a part of them. Relaying is handed out in pieces: each lasts for `messages` or `seconds`, whichever ends first. */
export const RELAY = { pieces: 50, /** for one address */ each: 20, messages: 12000, seconds: 300 };
/** Why the server closed a web socket. Browsers do not show the page why one was refused, so it is opened and closed with one of these. */
export const CLOSE = { pace: 1008, size: 1009, nonsense: 1007, /** this server is full */ full: 4020, /** no relaying left today */ used: 4021, /** two are connected already */ taken: 4022, /** nobody came, or it was open too long */ late: 4023, /** the other side left */ left: 4024 } as const;
/** Who an address belongs to. With IPv6 one person has 2^64 of them, so only the first half counts. */
export function household(ip: string) { if (!ip.includes(':')) return ip; const [a, b] = ip.toLowerCase().split('::'), l = a ? a.split(':') : [], r = b ? b.split(':') : []; const all = b === undefined ? l : [...l, ...Array(Math.max(0, 8 - l.length - r.length)).fill('0'), ...r]; return all.slice(0, 4).map(x => x.replace(/^0+(?=.)/, '')).join(':'); }
export type Kind = 'driver' | 'auton'; export type Class = 'open' | 'drift';
export const GAMES = ['override', 'pushback', 'highstakes'] as const; export type Game = (typeof GAMES)[number];
/** No skills run comes near these. A higher number is a mistake or made up. */
export const HIGHEST: Record<Game, number> = { override: 400, pushback: 250, highstakes: 150 };
/** Refused wherever they stand in a word, and refused only as a word of their own ("Grape" and "Badminton" are fine). */
const NEVER = /fuck|nigger|nigga|faggot|hitler|bitch|pussy|(?<!s)cunt/, ALONE = /^(shit|shitty|bullshit|rape|rapist|raper|porn|porno|nazis?|penis|vagina|whore|slut|dick|cock|admin|administrator|moderator|fag|kkk)$/;
/** Two names that look the same are the same. */
export const nameKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const plain = (w: string) => w.toLowerCase().replace(/[013457]/g, c => ({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't' })[c]!);
/** The words of a name, and letters that stand apart put together: "f u c k". */
const words = (s: string) => { const l = s.split(/[ _-]+/); return [...l, l.filter(w => w.length === 1).join('')].flatMap(w => [w, w.replace(/[0-9]+$/, '')]).map(plain); };
/** What is wrong with a nickname, or null. */
export function nameProblem(s: string): string | null {
  if (s.length < NAME.least || s.length > NAME.most) return `Use ${NAME.least} to ${NAME.most} characters.`;
  if (!/^[A-Za-z0-9][A-Za-z0-9 _-]*[A-Za-z0-9]$/.test(s) || / {2}/.test(s) || nameKey(s).length < NAME.least) return 'Use letters, numbers, spaces, - and _.';
  return words(s).some(w => NEVER.test(w) || ALONE.test(w)) ? 'Pick another username.' : null;
}
/** Rating after a match. `score` is 1 for a win, 0.5 for a tie. */
export const gain = (mine: number, theirs: number, score: number, games: number) => (games < 10 ? 48 : 24) * (score - 1 / (1 + 10 ** ((theirs - mine) / 400)));
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
/** The least a password may be. */
export const PASSWORD = { least: 8 };
/** Turns a password into the key the server checks: slow in the browser on purpose, and the password itself never leaves it. */
export const passKey = async (password: string, name: string): Promise<string> => {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode('override-sim|' + nameKey(name)), iterations: 600_000 }, material, 256);
  return hex(bits);
};
