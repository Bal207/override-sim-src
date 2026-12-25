// What the page needs from a connection, whatever carries it: a web socket to the server, a worker in this page, or a
// direct line to another browser.
export interface WireEvents { open(): void; data(d: string | ArrayBuffer): void; /** gone, with a code from `CLOSED` when somebody meant it */ close(code: number): void; /** how far opening it is */ step?(text: string): void }
export interface Wire { /** `quick`: better lost than late */ send(text: string, quick?: boolean): void; close(): void; readonly open: boolean; /** quick messages and pictures may get lost */ readonly lossy: boolean }
export type Dial = (on: WireEvents) => Wire;
export const socket = (url: string): Dial => on => { const ws = new WebSocket(url); ws.binaryType = 'arraybuffer'; ws.onopen = () => on.open(); ws.onmessage = e => on.data(e.data); ws.onclose = e => on.close(e.code); return { send: t => { if (ws.readyState === 1) ws.send(t); }, close: () => ws.close(), get open() { return ws.readyState === 1; }, lossy: false }; };
