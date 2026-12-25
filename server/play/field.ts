// Starts a match on its own thread of this server.
import { Worker } from 'node:worker_threads';
import type { Field, FieldEvents, Player } from './lobby.ts';
import type { Setup } from '../../src/worker/protocol.ts';
import { relay, type Out } from './relay.ts';

export const openField = (setup: Setup, sitting: (Player | null)[], on: FieldEvents, out: Out, load?: (share: number, late: number) => void): Field => relay((hear, fail) => {
  const w = new Worker(new URL('./field.worker.ts', import.meta.url), { workerData: setup, execArgv: ['--import', 'tsx'], resourceLimits: { maxOldGenerationSizeMb: 1024 } }); w.on('message', hear);
  w.on('error', e => { console.error('Match stopped:', e); fail('the simulation had a problem.'); }); w.on('exit', () => fail('the simulation ended.')); return { send: m => w.postMessage(m), stop: () => void w.terminate() };
}, sitting, on, out, load);
