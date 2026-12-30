// Video made in the browser from pictures drawn one by one, so a slow computer takes longer but drops nothing.
// The browser compresses the pictures (WebCodecs); the file around them, MP4 or WebM, is written here.

export class Stopped extends Error {}
type Parts = BlobPart[];
/** One compressed picture: times in microseconds. */
export interface Shot { size: number; at: number; key: boolean }
const cat = (l: Uint8Array[]) => { const o = new Uint8Array(l.reduce((a, b) => a + b.length, 0)); let n = 0; for (const b of l) { o.set(b, n); n += b.length; } return o; };
const ascii = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0)), be = (n: number, v: number) => { const o = new Uint8Array(n); for (let i = n - 1; i >= 0; i--) { o[i] = v % 256; v = Math.floor(v / 256); } return o; };

// ---------- MP4 ----------
const box = (type: string, ...c: Uint8Array[]) => { const b = cat(c); return cat([be(4, b.length + 8), ascii(type), b]); }, full = (type: string, version: number, flags: number, ...c: Uint8Array[]) => box(type, be(1, version), be(3, flags), ...c), u16 = (v: number) => be(2, v), u32 = (v: number) => be(4, v < 0 ? v + 2 ** 32 : v);
const MATRIX = cat([1 << 16, 0, 0, 0, 1 << 16, 0, 0, 0, 0x40000000].map(u32));
/** Everything of an MP4 before the pictures. They follow in the order of `shots`, each lasting 1/fps seconds. */
export function mp4Head(o: { width: number; height: number; fps: number; avcC: Uint8Array; shots: Shot[] }): Uint8Array {
  const scale = 90000, each = scale / o.fps, n = o.shots.length, length = Math.round(n * each), offs = o.shots.map((s, i) => Math.round((s.at * scale) / 1e6) - Math.round(i * each)), shift = Math.max(0, -offs.reduce((a, b) => Math.min(a, b), 0)), swapped = offs.some(x => Math.abs(x) > 1), PER = o.fps; // one second of pictures lie together
  const total = o.shots.reduce((a, s) => a + s.size, 0), wide = total > 4e9, chunks = Math.ceil(n / PER), left = n % PER;
  const make = (base: number) => {
    const starts: number[] = []; let at = base; o.shots.forEach((s, i) => { if (i % PER === 0) starts.push(at); at += s.size; });
    const entry = box('avc1', new Uint8Array(6), u16(1), new Uint8Array(16), u16(o.width), u16(o.height), u32(72 << 16), u32(72 << 16), u32(0), u16(1), new Uint8Array(32), u16(24), u16(0xffff), box('avcC', o.avcC));
    const stbl = box('stbl', full('stsd', 0, 0, u32(1), entry), full('stts', 0, 0, u32(1), u32(n), u32(each)), ...(swapped ? [full('ctts', 0, 0, u32(n), ...offs.flatMap(x => [u32(1), u32(x + shift)]))] : []), full('stss', 0, 0, u32(o.shots.filter(s => s.key).length), ...o.shots.flatMap((s, i) => (s.key ? [u32(i + 1)] : []))),
      full('stsc', 0, 0, u32(left && chunks > 1 ? 2 : 1), u32(1), u32(Math.min(n, PER)), u32(1), ...(left && chunks > 1 ? [u32(chunks), u32(left), u32(1)] : [])), full('stsz', 0, 0, u32(0), u32(n), ...o.shots.map(s => u32(s.size))), wide ? full('co64', 0, 0, u32(chunks), ...starts.map(x => be(8, x))) : full('stco', 0, 0, u32(chunks), ...starts.map(u32)));
    const mdia = box('mdia', full('mdhd', 0, 0, u32(0), u32(0), u32(scale), u32(length), u16(0x55c4), u16(0)), full('hdlr', 0, 0, u32(0), ascii('vide'), new Uint8Array(12), ascii('Video\0')), box('minf', full('vmhd', 0, 1, new Uint8Array(8)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))), stbl));
    const trak = box('trak', full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(length), new Uint8Array(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(o.width * 65536), u32(o.height * 65536)), ...(swapped && shift ? [box('edts', full('elst', 0, 0, u32(1), u32(length), u32(shift), u16(1), u16(0)))] : []), mdia);
    return cat([box('ftyp', ascii('isom'), u32(512), ascii('isomiso2avc1mp41')), box('moov', full('mvhd', 0, 0, u32(0), u32(0), u32(scale), u32(length), u32(1 << 16), u16(256), new Uint8Array(10), MATRIX, new Uint8Array(24), u32(2)), trak), wide ? cat([u32(1), ascii('mdat'), be(8, total + 16)]) : cat([u32(total + 8), ascii('mdat')])]);
  };
  return make(make(0).length); // the size does not depend on where the pictures start
}

// ---------- WebM ----------
const el = (id: number, ...c: Uint8Array[]) => { const b = cat(c), i = id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1; return cat([be(i, id), size8(b.length), b]); }, size8 = (n: number) => { const b = be(8, n); b[0] = 1; return b; };
const uint = (id: number, v: number) => el(id, be(v > 0xffffffff ? 8 : v > 0xffff ? 4 : v > 255 ? 2 : 1, v)), text = (id: number, s: string) => el(id, ascii(s)), float = (id: number, v: number) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return el(id, b); };
/** The pieces of a WebM around the pictures: `head`, then before every picture `before[i]`, then `tail` with the places to jump to. */
export function webmFrame(o: { width: number; height: number; fps: number; codec: 'V_VP8' | 'V_VP9'; shots: Shot[] }): { head: Uint8Array; before: Uint8Array[]; tail: Uint8Array } {
  const ms = (s: Shot) => Math.round(s.at / 1000), info = el(0x1549a966, uint(0x2ad7b1, 1e6), float(0x4489, (o.shots.length * 1000) / o.fps), text(0x4d80, 'sim'), text(0x5741, 'sim'));
  const tracks = el(0x1654ae6b, el(0xae, uint(0xd7, 1), uint(0x73c5, 1), uint(0x83, 1), uint(0x9c, 0), text(0x86, o.codec), uint(0x23e383, Math.round(1e9 / o.fps)), el(0xe0, uint(0xb0, o.width), uint(0xba, o.height)))), start = cat([info, tracks]);
  const before: Uint8Array[] = [], cues: [number, number][] = []; let at = start.length, base = 0;
  for (let i = 0; i < o.shots.length; ) { // a cluster begins with a picture that needs no other
    let e = i + 1; while (e < o.shots.length && !o.shots[e].key && ms(o.shots[e]) - ms(o.shots[i]) < 30000) e++; base = ms(o.shots[i]); const time = uint(0xe7, base); let n = time.length; const heads: Uint8Array[] = [];
    for (let k = i; k < e; k++) { const s = o.shots[k], h = cat([be(1, 0xa3), size8(s.size + 4), be(1, 0x81), u16(ms(s) - base), be(1, s.key ? 0x80 : 0)]); heads.push(h); n += h.length + s.size; }
    if (o.shots[i].key) cues.push([base, at]); const open = cat([be(4, 0x1f43b675), size8(n), time]); heads[0] = cat([open, heads[0]]); before.push(...heads); at += open.length - time.length + n; i = e;
  }
  const tail = el(0x1c53bb6b, ...cues.map(([t, p]) => el(0xbb, uint(0xb3, t), el(0xb7, uint(0xf7, 1), uint(0xf1, p))))), ebml = el(0x1a45dfa3, uint(0x4286, 1), uint(0x42f7, 1), uint(0x42f2, 4), uint(0x42f3, 8), text(0x4282, 'webm'), uint(0x4287, 4), uint(0x4285, 2));
  return { head: cat([ebml, be(4, 0x18538067), size8(at + tail.length), start]), before, tail };
}

// ---------- making one ----------
export interface VideoJob {
  width: number; height: number; fps: number; frames: number; /** draws picture `i` and returns the canvas it is on */ draw(i: number): HTMLCanvasElement;
  progress(done: number): void; stop: AbortSignal;
}
export interface Video { blob: Blob; ext: 'mp4' | 'webm' }
/** Lets the page do its own work. Unlike a timer this is not slowed down while the tab is in the background. */
const turn = () => new Promise<void>(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
/** Bits a second for a picture that stays sharp while robots move. */
export const bitrate = (w: number, h: number, fps: number) => Math.round(w * h * fps * (fps > 30 ? 0.09 : 0.13));
interface Kind { codec: string; ext: 'mp4' | 'webm'; mark?: 'V_VP8' | 'V_VP9' }
const KINDS: Kind[] = [...['64002a', '640028', '4d002a', '4d0028', '42002a', '420028', '42001f'].map((c): Kind => ({ codec: `avc1.${c}`, ext: 'mp4' })), { codec: 'vp09.00.41.08', ext: 'webm', mark: 'V_VP9' }, { codec: 'vp8', ext: 'webm', mark: 'V_VP8' }];
const config = (k: Kind, o: { width: number; height: number; fps: number }): VideoEncoderConfig => ({ codec: k.codec, width: o.width, height: o.height, framerate: o.fps, bitrate: bitrate(o.width, o.height, o.fps), latencyMode: 'quality', ...(k.ext === 'mp4' ? { avc: { format: 'avc' as const } } : {}) });
/** What this browser can make, best first. */
async function kinds(o: { width: number; height: number; fps: number }) { const out: Kind[] = []; if (typeof VideoEncoder !== 'function') return out; for (const k of KINDS) { if (out.some(q => q.ext === k.ext)) continue; const s = await VideoEncoder.isConfigSupported(config(k, o)).catch(() => null); if (s?.supported) out.push(k); } return out; }
const recorderType = () => (typeof MediaRecorder !== 'function' || !HTMLCanvasElement.prototype.captureStream ? null : ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) ?? null);
/** How a video will be made here, or null when this browser cannot make any. `live`: it takes at least as long as the video lasts. */
export async function videoKind(o: { width: number; height: number; fps: number }): Promise<{ ext: 'mp4' | 'webm'; live: boolean } | null> { const k = (await kinds(o))[0]; if (k) return { ext: k.ext, live: false }; const t = recorderType(); return t ? { ext: t.includes('mp4') ? 'mp4' : 'webm', live: true } : null; }

async function encode(k: Kind, job: VideoJob): Promise<Video> {
  let failed: Error | null = null, avcC: Uint8Array | null = null, pile: Uint8Array<ArrayBuffer>[] = [], heap = 0; const shots: Shot[] = [], data: Blob[] = [], raw: Uint8Array<ArrayBuffer>[] = [];
  const enc = new VideoEncoder({ error: e => { failed = e; }, output: (c, m) => {
    const b = new Uint8Array(c.byteLength); c.copyTo(b); shots.push({ size: b.length, at: c.timestamp, key: c.type === 'key' }); const d = m?.decoderConfig?.description; if (d && !avcC) avcC = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d as ArrayBuffer).slice();
    if (k.ext === 'webm') { raw.push(b); return; } pile.push(b); heap += b.length; if (heap > 8e6) { data.push(new Blob(pile)); pile = []; heap = 0; } // as a blob the browser may keep it on disk
  } });
  const check = () => { if (job.stop.aborted) throw new Stopped(); if (failed) throw failed; };
  try {
    enc.configure(config(k, job));
    for (let i = 0; i < job.frames; i++) {
      check(); const f = new VideoFrame(job.draw(i), { timestamp: Math.round((i * 1e6) / job.fps), duration: Math.round(1e6 / job.fps) }); try { enc.encode(f, { keyFrame: i % (job.fps * 2) === 0 }); } finally { f.close(); } job.progress(i + 1);
      do { await turn(); check(); } while (enc.encodeQueueSize > 3);
    }
    await enc.flush(); check(); if (shots.length !== job.frames) throw new Error('Some pictures are missing.');
  } finally { if (enc.state !== 'closed') enc.close(); }
  if (k.ext === 'mp4') { if (!avcC) throw new Error('No description of the video.'); return { ext: 'mp4', blob: new Blob([mp4Head({ ...job, avcC, shots }) as Uint8Array<ArrayBuffer>, ...data, ...pile], { type: 'video/mp4' }) }; }
  const w = webmFrame({ ...job, codec: k.mark!, shots }), all: Parts = [w.head as Uint8Array<ArrayBuffer>]; raw.forEach((b, i) => all.push(w.before[i] as Uint8Array<ArrayBuffer>, b)); all.push(w.tail as Uint8Array<ArrayBuffer>); return { ext: 'webm', blob: new Blob(all, { type: 'video/webm' }) };
}
/** For browsers without WebCodecs. The recorder runs on the clock, so it is halted while the next picture is drawn. */
async function record(type: string, job: VideoJob): Promise<Video> {
  const first = job.draw(0), stream = first.captureStream(0), track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack, snap = () => ('requestFrame' in track ? track : (stream as unknown as CanvasCaptureMediaStreamTrack)).requestFrame() /* Firefox has it on the stream */, rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: bitrate(job.width, job.height, job.fps) }), parts: Blob[] = []; let failed = false; rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); }; rec.onerror = () => { failed = true; };
  const ended = new Promise<void>(r => { rec.onstop = () => r(); }), each = 1000 / job.fps; rec.start(1000);
  try { for (let i = 0; i < job.frames; i++) { if (job.stop.aborted) throw new Stopped(); if (failed) throw new Error('The recorder stopped.'); if (i) { rec.pause(); job.draw(i); rec.resume(); } snap(); const t = performance.now(); do await turn(); while (performance.now() - t < each); job.progress(i + 1); } }
  finally { if (rec.state !== 'inactive') rec.stop(); await ended; track.stop(); }
  return { ext: type.includes('mp4') ? 'mp4' : 'webm', blob: new Blob(parts, { type: type.split(';')[0] }) };
}
export async function makeVideo(job: VideoJob): Promise<Video> {
  let last: unknown = null; for (const k of await kinds(job)) { try { return await encode(k, job); } catch (e) { if (e instanceof Stopped) throw e; last = e; } } // a browser may promise a format and then fail at it
  const t = recorderType(); if (t) return record(t, job); throw last ?? new Error('This browser cannot make videos. Use a current version of Chrome, Edge, Firefox or Safari.');
}
