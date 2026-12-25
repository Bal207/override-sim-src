// A match on a Node thread, for the server.
import { parentPort, workerData } from 'node:worker_threads';
import load from '@mujoco/mujoco';
import type { Setup } from '../../src/worker/protocol.ts';
import { runField } from './field-run.ts';

const port = parentPort!; void runField(await load(), workerData as Setup, { post: (m, tr = []) => port.postMessage(m, tr), hear: f => port.on('message', f) }).catch(e => { setTimeout(() => { throw e; }); });
