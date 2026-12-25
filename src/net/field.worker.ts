// A match on a thread of the browser that made the room.
import loadMujoco, { type MainModule } from '@mujoco/mujoco';
import wasmUrl from '@mujoco/mujoco/mujoco.wasm?url';
import { runField, type FromField, type ToField } from '../../server/play/field-run.ts';
import type { Setup } from '../worker/protocol.ts';

const me = self as unknown as Worker, booted = (loadMujoco as unknown as (o: object) => Promise<MainModule>)({ locateFile: () => wasmUrl });
const wait: ToField[] = []; let hear = (m: ToField) => { wait.push(m); };
me.onmessage = (e: MessageEvent<{ setup: Setup } | ToField>) => {
  if (!('setup' in e.data)) return hear(e.data);
  const { setup } = e.data; void booted.then(mj => runField(mj, setup, { post: (m: FromField, tr = []) => me.postMessage(m, tr), hear: f => { hear = f; for (const m of wait.splice(0)) f(m); } }, true)).catch(e => { setTimeout(() => { throw e; }); });
};
