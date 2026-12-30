import { defineConfig } from 'vitest/config';
// The files end in .check.mts, so that the tests of the page do not collect them.
export default defineConfig({ root: import.meta.dirname, test: { include: ['test/*.check.mts'], testTimeout: 30000, hookTimeout: 30000, maxWorkers: 4 } });
