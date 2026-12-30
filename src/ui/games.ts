// What the page draws for the games other than Override. Each game brings one `GameUi` (src/games/<game>/ui.ts) and is listed
// here. Override keeps its own drawing in scene.ts and stacks.ts, and is not in the list.
import type * as THREE from 'three';
import type { GameId } from '../games/game.ts';
import type { FromWorker, Status } from '../worker/protocol.ts';
import { HIGH_STAKES_UI } from '../games/highstakes/ui.ts';
import { PUSH_BACK_UI } from '../games/pushback/ui.ts';

export type Ready = Extract<FromWorker, { t: 'ready' }>;
export type Piece = NonNullable<Ready['pieces']>[number];
/** Where a game puts its moving objects when a match is set up. Everything added here is removed again at the next one. */
export interface Stage {
  ready: Ready; bare: boolean; /** loose pieces, of one kind if given */ pieces(kind?: string): Piece[]; /** number of a body in the model, by name */ body(name: string): number;
  /** The object goes wherever this body goes, and vanishes while the piece waits beside the field. */ follow(body: number, o: THREE.Object3D): void;
  /** One shape drawn for many bodies at once, each in its own colour if given. The shape is freed with the match. */ many(shape: THREE.BufferGeometry, look: THREE.Material, bodies: number[], colors?: string[]): THREE.InstancedMesh;
}
export interface GameUi {
  id: GameId; /** Floor lines, stakes, ladders: whatever never moves. Built once. The floor and the field wall are there already. */ field(): THREE.Object3D; /** Everything that moves, but the robots. */ setup(t: Stage): void;
  /** Fills the strip under the field, and again when the score changes. It draws nothing when nothing changed. */ strip(host: HTMLElement, s: Status): void; /** what the strip shows, for screen readers */ stripName: string;
  /** What to call a loose piece, such as 'red ring'. */ noun(p: { kind: string; color?: string }): string; /** the practice switch that takes the pieces away */ clearFloor: string; /** a hint above the steps of a routine */ steps: string;
  /** Match loads, when this game has any: rows for the panel. `ask` sends the request to the match. */ loads?(side: 'red' | 'blue', s: Status | null, ask: (q: { at: number; item?: string }) => void): (Node | false | null)[];
}
export const UIS: GameUi[] = [HIGH_STAKES_UI, PUSH_BACK_UI];
export const uiOf = (id: GameId | string | undefined): GameUi | null => UIS.find(u => u.id === id) ?? null;
