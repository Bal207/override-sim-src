// Which match an answer of the simulation belongs to. The worker may still talk about the last one when the page has moved on.
/** Added to everything the worker says about a match: the number its `new` came with. */
export interface Turn { run?: number }
/** Whether an answer still counts. Those without a number belong to no match. */
export const current = (m: Turn, wanted: number) => m.run === undefined || m.run === wanted;
