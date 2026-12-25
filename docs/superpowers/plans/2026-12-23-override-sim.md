# Override Sim Implementation Plan

**Goal:** the design in `../specs/2026-12-23-override-sim-design.md`.
**Architecture:** `src/core` is a DOM-free simulator used by a browser worker, tests and headless runs. `server` serves the app and bridges to a native PROS process built from `runtime`.
**Tech:** TypeScript, MuJoCo wasm 4.2, three.js, Vite, Vitest, clang++.
**Constraints:** rules v2.2; core has no DOM or Node imports; estimates labelled.

## Review focus
1. Robot code that never calls `delay` -> reported, app does not hang.
2. Compile error in user code -> shown in the UI with file and line.
3. Gamepad unplugged mid-match -> sticks go to zero.
4. Object leaves the field -> returned (Head-to-Head) or removed (Skills).
5. Tipped robot -> wheels lose grip, sim stays stable.

## Tasks
- [x] 1 CAD: `tools/export_cad.py` -> `public/models/*.glb`
- [x] 2 Field: `field.ts` (constants, start layout), `model.ts` (MJCF). Tests: counts 63/56; layout settles in place; pin nests at 2.8 mm above cup rim; 3-high stack stands
- [x] 3 Scoring: `scoring.ts` pure function. Tests: manual page 32 table, SC2-2, SC5, SC7 tie, SC8, RSC3
- [x] 4 Robot: `motor.ts`, `robot.ts`, `sim.ts`. Tests: stall torque, free speed, strafe/turn directions, traction limit, grip + place, toggle
- [x] 5 Match: `match.ts` timers, loads, violations
- [x] 6 Routines: `routine.ts` runner + HoloLib export
- [x] 7 PROS: `runtime/*`, `server/*`. Tests: HoloLib builds and drives to (24,24)
- [x] 8 UI: worker, 3D view, panels, editor, replay, reliability
