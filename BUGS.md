# Bug report — Override Sim

Date: 2026-12-24
Scope: manual review of the project source (TypeScript/Node/browser code, multiplayer server, workers, physics and simulation modules). No sub-agent tool exists in this environment, so the review was done directly. A second pass covered physics and simulation code (findings 18-23).
Status: **no source code was changed for this report**. Only this file was added.

Earlier, before the request not to change anything, two edits were already made in the working tree (they are still uncommitted, see "Already changed in the working tree" at the end).

Legend: **Confirmed** = the defect is visible in the code and the failure path is clear. **Suspected / low** = likely defect or edge case, needs a runtime test.

---

## Confirmed bugs

### 1. Code import runs conditional and looping bodies unconditionally (High)
**File:** `src/core/import.ts:47-48` (`walk` in `readCode`)

When the parser sees `if`, `while`, `else` or `for`:
- If it is a constant `for` loop of 1..50 whole iterations, it emits a `repeat` step.
- Otherwise it only records the header text in `left`, but then **always** does `out.push(...kids)`, so the body steps are added to the routine and run as if the condition were true.

Examples:
- `if (x > 0) { chassis.moveToPoint(10, 20, 1000); }` → the move is imported as an unconditional step.
- `else { chassis.delay(500); }` → the `else` header is not even added to `left` (the check `head[1] !== 'else' || cond` skips it when the condition is empty), but the body step is still appended.
- `for (int i = 1; i < 3; i++) { ... }` → the iteration parser only matches `= 0`, so the body runs once.

**Impact:** an imported routine behaves differently from the real program and does actions that should only happen on a condition. The user gets no warning that the body was not understood.
**Suggested fix:** only append `kids` when a `repeat` was actually emitted (or when the construct is modelled as a conditional step). Otherwise record the header and the body in `left` (or skip the body with a note) so the user sees what was dropped. Treat `else` blocks explicitly.

---

### 2. Joining a full public waiting room creates a ghost room (Medium)
**Files:** `server/play/lobby.ts:65` (`join`), `:43` (`leave`), `:46` (`again`)

In `join`, when a room has all seats taken, the code looks for an offline player who has been lost for more than `WAIT.free` seconds and removes them with `this.leave(gone)`.

`leave()` has this branch:

```ts
else if (r.phase === 'wait' && !r.private && !r.fill) this.again(r, ...)
```

For a public queue room with no computer fill, `again()` closes the room (removes it from `this.rooms`, clears every player's `room`, puts the others back in the queue). The original `join` call then continues:

```ts
this.leave(p); p.robot = m.robot; this.sit(to, p);
```

`to` is the room that was just closed and removed, so the new player is placed into a room object that no longer exists in `this.rooms`. `tick()` never visits it, so it never begins, never expires, and the player sits in a room that is not in the lobby (a "ghost room").

**Suggested fix:** after `this.leave(gone)`, check whether the room still exists (`const now2 = this.rooms.get(m.code)`), or do not take the `again()` branch when the room is being taken over by a joining player. Alternatively remove the inactive player without running the full `leave()` queue-return path.

---

### 3. Default start places are checked in the wrong frame for blue (Medium)
**File:** `server/play/lobby.ts:87` (`places`), used in `begin()` around line 129

`places()` works in red coordinates. In `begin()` the pose for a blue seat is rotated with `turned(places[i])`.

The overlap check in `places()` is:

```ts
out[i] ??= START.find(p => r.seats.every((q, k) =>
  q.side !== s.side || !out[k] || !overlap(p, cfg(s), out[k], cfg(q))))
  ?? START[i % r.size];
```

For a blue seat, `p` is still an unturned red-side START pose, and `out[k]` for another blue seat is also unturned. `overlap()` therefore compares a pose that will later be rotated by 180° with poses that stay as they are. The check can:
- reject a default spot that is actually free after `turned()`, and
- accept a spot that overlaps another robot after `turned()`.

Example: red robot's routine starts at (60, 6). Blue seat takes `START[0]` = (-60, -6); the check compares (-60, -6) with (60, 6) and sees no overlap, but `turned(START[0])` is (60, 6), so the blue robot starts on top of the red robot.

Also, `START[i % r.size]` is a fallback that can repeat a start without any overlap check when all `START` candidates overlap (unlikely in normal 1v1/2v2 with free spots, but possible with routine starts).

**Suggested fix:** compare actual poses: `const actual = (seat, p) => seat.side === 'red' ? p : turned(p)` and use `actual(s, p)` and `actual(q, out[k])` in the overlap test. For the fallback, pick any free candidate rather than repeating `i % r.size`.

---

### 4. `freeAdi` returns an occupied port when no port is free (Medium-Low)
**File:** `src/core/robot.ts:208`

```ts
export const freeAdi = (c: RobotConfig, pair = false) => {
  ...
  for (const a of pair ? 'ACEG' : 'HGFEDCBA')
    if (!t.has(a) && (!pair || !t.has(String.fromCharCode(a.charCodeAt(0) + 1)))) return a;
  return 'G';
};
```

When every 3-wire port (or every pair) is already used, the function still returns `'G'`. Callers (`robot-panel.ts`, mech setup) assign that port, and `problems()` then reports a duplicate-port conflict. For `pair = true` it also does not verify that `'G'`/`'H'` form a free pair.

**Suggested fix:** return `null`/a typed error when no port is free and let the UI show a message, or compute a fallback that is not already used (and for pairs, check both letters of the pair).

---

### 5. Gyro drift is a fixed deterministic bias, not a random walk (Low-Medium)
**File:** `src/core/sensors.ts:71`

```ts
if (k === 'gyro') {
  const u = b.imu;
  e.mem.d = (e.mem.d ?? 0) + (0.0006 * b.cfg.noise.sensors) * (i % 2 ? -1 : 1);
  ...
}
```

`i` is the index of the sensor in `cfg.sensors`, not a time or tick counter. The drift step is therefore always the same sign for a given sensor position:
- the first gyro always drifts positive,
- the second gyro always drifts negative,
- the drift is linear and identical in every run (not a random walk).

Noise scaling also means two gyros on the same robot drift in opposite directions predictably, which can hide or create heading errors in a repeatable way.
**Suggested fix:** accumulate a small Gaussian step each read (for example `gauss(b.sim.rand) * scale * dt`), or at least vary the sign/rate by time/seed rather than sensor index.

---

### 6. Failed cup load reorders the loader's pin inventory (Low)
**File:** `src/core/match.ts:118`

```ts
if (item !== 'pin') {
  if (!inv.cups.length) { if (pin !== null) inv.pins.push(pin); return 'No cups left.'; }
  cup = inv.cups.pop()!;
}
```

The pin was removed with `inv.pins.splice(k, 1)[0]` at line 116. If no cup is left, it is restored with `push()`, which moves it to the end even when it was not the last pin. The next `load('both', ...)` then takes a different pin (and therefore different top/bottom colours) than before.
**Suggested fix:** keep `k` and restore with `inv.pins.splice(k, 0, pin)`, or check for an available cup before removing the pin.

---

### 7. `repeat ... while` condition check always assumes a drive is running (Low)
**File:** `src/core/routine.ts:779`

```ts
if (s.t === 'repeat' && s.on) { const why = condProblem(s.on, c, true, top); ... }
```

`busy` is forced to `true`. A condition that needs a drive (for example `arrived` or `near`) is accepted inside a `repeat`/`while` even if no drive is running at that point (for example the repeat is the first step, or the previous drive had `wait: true`). At runtime the condition never becomes true and the routine stalls until timeout or forever.
**Suggested fix:** pass the current `busy` value (tracked in the surrounding loop) instead of `true`, or only relax it when the repeat body contains a non-waiting drive.

---

### 8. `clearOfCups` divides by zero when a pin and cup centre coincide (Low, defensive)
**File:** `src/core/field.ts:63`

```ts
const dx = d.p[0] - c.p[0], dy = d.p[1] - c.p[1], k = 0.004 / Math.hypot(dx, dy);
return { ...d, p: [d.p[0] + dx * k, d.p[1] + dy * k, d.p[2] + 0.001] };
```

If a lying off-centre pin has exactly the same x/y as the nearest cup, `Math.hypot(dx, dy)` is 0 and the pin position becomes `NaN`. This is defensive: the current CAD data likely never has an exact overlap, but a small data change would silently produce NaN physics positions.
**Suggested fix:** skip the push when `Math.hypot(dx, dy) < 1e-9` (or set a default direction). Also note `reduce` on `layout.cups` without an initial value throws if `layout.cups` is empty.

---

### 11. Motor voltage limit is scaled by 1000 and never limits output (Medium)
**File:** `runtime/devices.cpp:60` (`motor_move_voltage`)

```cpp
int lim = cfg(p).mVLimit ? cfg(p).mVLimit * 1000 : 12000;
```

The PROS API stores the limit in millivolts (the header example is `motor_set_voltage_limit(1, 10000)` for 10 V, and the default here is 12000). The runtime multiplies the stored value by 1000 again, so a limit of 10000 becomes 10,000,000 mV while the command itself is clamped to `12000` only when no limit is set. `motor_set_voltage_limit()` therefore has no effect on the output voltage for normal values, and `motor_get_voltage_limit()` reports a value that the simulator does not apply.

**Impact:** robot code that limits voltage (for example during lifting or to protect a mechanism) still gets full voltage in the simulation.
**Suggested fix:** use `int lim = cfg(p).mVLimit ? cfg(p).mVLimit : 12000;` and clamp the stored limit to `0..12000` when it is set. If the API is meant to take volts, divide by 1000 instead of multiplying and convert in `motor_set_voltage_limit()`.

---

### 12. `reset()` waits forever if the simulator worker fails to create a run (Medium-Low)
**Files:** `src/ui/main.ts:122` (`reset`), `src/worker/sim.worker.ts:70` (`create` inside `loop`)

`reset()` sends `{ t: 'new' }` and then waits in a loop for `readyCount > n` or for another reset to start:

```ts
await new Promise<void>(r => { const w = () => (readyCount > n || mine !== resetting ? r() : setTimeout(w, 10)); w(); });
```

If `new Run(setup)` throws inside the worker, `loop()` catches the error, sets `run = null` and posts `{ t: 'error' }`, but it never posts `{ t: 'ready' }`. `readyCount` does not change and `resetting` does not change, so the promise never resolves. The worker error banner is shown, but `reset()` and any `start()` that awaited it stay pending. No later action calls `resetting++` unless the user changes settings or presses Reset again; even then the old promise stays pending.

**Impact:** after a simulation setup error, the field stays on the old state and the Reset/Start action can hang silently.
**Suggested fix:** track an error counter or reject the ready promise when a worker `error` message arrives (or tie it to the request id). Make `reset()` resolve `false` on that error so callers can recover.

---

### 13. Tune "Use" applies old results to the newly selected number (Low)
**File:** `src/ui/tune.ts:46` (`draw` row use button)

After a tuning run, the result table stores the target in `this.what` and labels the table with `this.about`. The `Use` button calls:

```ts
this.host.edit(z => this.target()?.set(z, l.value));
```

`this.target()` reads the current `this.what`. If the user changes the **Number** dropdown after the run, `this.what` changes, but the old result table stays visible and is marked only with `stale` when the *routine* changes, not when the target changes. Clicking `Use` then writes the old value into the new target (or into a different step/key). `Use the best` has the same path.

**Impact:** a value chosen for one number can silently change another number/step.
**Suggested fix:** store the target key in `was` (or a separate `tuned` field) and apply `this.target(this.was)` in the Use handler. Also mark the table stale when `this.what` differs from the target used for the run.

---

## Suspected / minor issues

### 9. Lift conditions below the reachable range are not checked (Low)
**File:** `src/core/conds.ts:103`

`condProblem` only checks `q.cmp === 'gt'` against `lift - 0.05`. An `lt` condition with a value at or below the lowest reachable lift height (0) is impossible but not reported. If the editor clamps the value to 0, an `lt 0` condition can still be saved/imported. Check whether the UI allows this; if it does, validate both bounds against `0` and `lift`.

### 10. Saved ready-made routines are only upgraded for one old hash (Low, maintenance)
**File:** `src/ui/store.ts:40`

```ts
const outdated: Record<number, Routine> = { 955787392: highScore };
```

Only `highScore` has an old-sum hash. Untouched saved copies of later ready-made routines (`tankScore`, `driftScore`, `pairWest`, `pairSouth`, `skillsScore`) are not replaced when their definitions change in an update, even though the comment says untouched copies are brought up to date. Add old sums for each routine when their definitions change, or document that only `highScore` is migrated.

### 14. Online match handler accepts a missing lobby object (Low, suspected)
**File:** `src/ui/main.ts:280`

```ts
match: m => void scene.loaded.then(() => {
  if (net.state === 'on' && net.lobby?.room !== null) beginOnline(m);
}),
```

When `net.lobby` is `null` or `undefined`, `net.lobby?.room` is `undefined`, and `undefined !== null` is `true`. The intent is to start the online match only when the lobby has a room. If a `match` message is processed before the first lobby state is stored, `beginOnline(m)` runs without a room, and code that reads `net.lobby?.room` (for example the result/queue buttons) behaves as if there is no room.
**Suggested fix:** use `net.lobby?.room != null` (or `!!net.lobby?.room`).

### 15. CAD backup import validates after decoding and writes parts before the whole file is checked (Low, suspected)
**File:** `src/ui/cad.ts:86` (`unpackCad`)

```ts
const s: Stored = { id, pos: new Float32Array(raw(v.pos).buffer), col: raw(v.col) };
if (s.pos.length % 9 || s.col.length !== s.pos.length) continue;
cache.set(id, s); await ask('readwrite', o => o.put(s));
```

`new Float32Array(buffer)` throws `RangeError` if the decoded byte length is not a multiple of 4. The check on the triangle count (`% 9`) happens only after that. The loop also writes each valid part into `cache` and IndexedDB immediately, so if a later entry is invalid or malformed, earlier parts from the rejected backup remain stored even though `S` is not replaced.
**Suggested fix:** decode and validate every entry first into a temporary list (also check that `v.pos` and `v.col` are strings and that the array length is a multiple of 4), then write the list after all entries pass.

### 16. `omniRollers` can dereference a null geometry if no roller pieces are found (Low, suspected)
**File:** `src/ui/shape.ts:36-45` (`omniRollers`)

`mergeGeometries(parts.map(...))` returns `null` when `parts` is empty. The next line reads `g.attributes.position`, which throws. `parts` is empty if the source mesh has no connected piece with `len > 0.004` (for example an empty/incorrect `omni` mesh in `vex.glb`). The current model has valid rollers, so this is defensive only.
**Suggested fix:** return `src` unchanged (or throw a clear error) when `parts.length === 0` before calling `mergeGeometries`, and guard against a null merge result.

### 17. Several runtime sensor APIs do not check the port range and can index past their arrays (Low, suspected)
**Files:** `runtime/devices.cpp:201-202`, `:249-250`; `runtime/aivision.cpp:31-37`, `:44-45`

Many runtime wrappers check `p > 0 && p < 22` (for example GPS, Optical and Vision), but some do not:
- `rotation_get_position()` and the other Rotation C functions construct `Rotation((int8_t)p)`. The constructor does `st().rot[std::abs(p)].rev = true` when `p < 0`; `rt(int p)` only checks `st().rot[p].present`. Port 0 or a port above 22 reads/writes outside the fixed `rot[23]` array.
- `Rotation::Rotation(int8_t p)` and `rt()` also use `std::abs(p)` or `p` directly as an array index.
- `aivision_reset()`, `aivision_set_color()`, `aivision_get_color()`, `aivision_set_code()`, `aivision_get_code()` and the mode setters index `cols[p]`, `cods[p]` or `st().cam[p]` without a range check. `aivision_get_code()` also returns `cods[p][0]` for an out-of-range id (`i < 9 ? i : 0`) instead of an error/zero entry.

The C++ APIs are normally called with valid ports, so this is robustness rather than a normal-path failure. A bug in user code or a bad port number causes an out-of-bounds access in the Mac process instead of `PROS_ERR`/`errno`.
**Suggested fix:** add `p > 0 && p < 22` checks (and the existing `present` check) to all Rotation and AI Vision wrappers before indexing the state arrays. Return the documented error value and set `errno` on an invalid port.

---

## Physics and simulation bugs (new pass)

### 18. Added mechanism bodies make the robot heavier than its configured mass (High)
**Files:** `src/core/parts.ts:33`, `src/core/mechs.ts:74`, `:112-113`, `:194`

When a robot has added mechanisms (`c.mechs`), the chassis mass is reduced by the sum of `mechKg(m)` for every mechanism:

```ts
added = mechs.reduce((a, m) => a + mechKg(m), 0),
kg = Math.max(1, c.massKg - moving * l.stageKg - claw - (c.roller.on ? 0.15 : 0) - added);
```

But `mechBodies()` gives the mechanism root body `kg * 0.7` (line 113), or overwrites the root to `kg` when there is no separate post (line 194), **and then adds the child bodies on top**: springs, rollers, fingers, belts, etc. Each child body has its own mass.

The result is `sum(robotTree(c).bodies.kg) = c.massKg + sum(child body masses)` for every robot with a mechanism. This was checked with a script against the project presets:

- `rollers` preset: 7.044 kg instead of 6.8 kg (+0.244 kg)
- `top` preset: 7.036 kg (+0.236 kg)
- `conveyor` preset: 8.027 kg (+1.227 kg, including the no-lift bug below)
- `fork` preset: 7.012 kg (+0.212 kg)
- `flipper` preset: 6.960 kg (+0.160 kg)
- `wings` preset: 7.040 kg (+0.240 kg)

**Impact:** robots with mechanisms accelerate and brake as if they were heavier than the mass set in the robot editor. The same wrong total mass is also used by `steady()`, `driftModel()` and tipping calculations.
**Suggested fix:** make the mechanism body masses add up to exactly `mechKg(m)`. For example, set `root.kg = kg - sum(child body kg)` (or make the child bodies share the root mass by subtracting their mass from it), and use `kg` for the root only once. Add a check that `sum(robotTree(c).bodies.kg) === c.massKg`.

### 19. Robots with no lift, and DR4B robots, have the wrong total mass (Medium)
**Files:** `src/core/parts.ts:33`, `:80`, `:95`

`moving` is `0` when `l.type === 'none'`, so the chassis mass is not reduced by a carriage mass. But `robotTree()` still always pushes a `carriage` body with `kg: l.stageKg` (line 95). For a robot with no lift this adds `l.stageKg` (default 0.55 kg) to every configuration.

For a DR4B, `moving` is `3`, but the moving bodies are `arm1` (stageKg), `middle` (0.15 kg, line 80), `arm2` (stageKg) and `carriage` (stageKg). The 0.15 kg middle body is not subtracted from the chassis mass.

Also confirmed with a script on the default robot (`massKg = 6.8`, `stageKg = 0.55`):

- lift `none`: total 7.350 kg (+0.550 kg)
- lift `dr4b`: total 6.950 kg (+0.150 kg)
- lift `elevator`, `cascade`, `arm`, `fourbar`, `sixbar`: total 6.800 kg (correct)

**Impact:** a robot with no lift is about 8% heavier than configured, and a DR4B has slightly wrong mass and centre of mass. Tipping, acceleration and lift-assist numbers are off.
**Suggested fix:** either do not create a carriage body with lift mass when `l.type === 'none'`, or include it in the mass booked to the chassis (`moving` = 1 for none); and include the DR4B `middle` body mass in the mass bookkeeping (for example subtract `0.15` for `dr4b`).

### 20. Lift assist and hold torque count only one stage of mass (Medium-Low)
**File:** `src/core/sim.ts:46` (`RobotSim` constructor, `this.lifting`)

```ts
this.lifting = c.lift.assist * 9.81 * (c.lift.stageKg + (hasClaw(c) ? 0.35 : 0) + mechsOf(c).reduce((a, m) => a + (riding(c, m) ? mechKg(m) : 0), 0));
```

The code that builds the lift moves several bodies: for a cascade it moves `stage1` and `carriage` (two `stageKg` bodies), for an arm/four-bar/six-bar it moves the arm and the carriage (two `stageKg` bodies), and for a DR4B it moves three `stageKg` bodies plus the 0.15 kg middle body. `RobotSim` only counts one `stageKg`. The spring/band assist torque (and the lift hold torque it creates in `step()`) is therefore too small for every lift type except a one-stage elevator.

**Impact:** configured lift assistance is weaker than requested. A robot with `assist = 1` still has the motor carrying part of the lift weight, and heavy lifts sag or drop when the motor is not holding position.
**Suggested fix:** compute the moving mass from the same list of bodies that `robotTree()` creates (the sum of `kg` for the lift stages, carriage, arm bars, claw and riding mechanisms), and use that mass for `this.lifting`.

---

### 21. Built-in drift and odometry use an internal IMU even when the robot has no IMU sensor (Suspected, Medium-Low)
**Files:** `src/core/sim.ts:44-45`, `:49` (`get imu`), `src/core/routine.ts:84`, `src/core/drift.ts:21` (`driftProblem`)

`RobotSim` always creates at least one internal IMU state:

```ts
const n = Math.max(1, c.sensors.filter(x => x.kind === 'imu').length);
this.imus = Array.from({ length: n }, ...);
```

and `updateImu()` updates it every tick. `Odometry` (used by every built-in routine and AI pose estimate) reads `r.imu.rotation`, and `Drifter` (drift and swing paths) reads `r.imu.rotation` too. `driftProblem()` only checks for a sideways tracking wheel, not for an IMU sensor.

**Impact:** if the user removes the Inertial sensor from the robot, built-in routines, drift controller and computer players still get heading from the hidden internal IMU, with normal drift and scale error. Robot code (PROS) does not see that IMU, so the simulation and the real robot may disagree about whether heading is available.
**Suggested fix:** either require an IMU sensor in `driftProblem()`/routine checks (and fall back to wheel-derived heading or fail), or only update `this.imus` from configured IMU sensors and expose a clear "no IMU" state.

### 22. `outline.front` ignores wheels that stick out in front of the frame (Suspected, Low)
**File:** `src/core/robot.ts:177-179` (`outline`)

`outline()` extends `tail` to the rearmost wheel edge:

```ts
tail = Math.min(-front, ...wheels(c).map(k => k.x - k.r * Math.abs(Math.cos(k.angle)) - 0.012 * Math.abs(Math.sin(k.angle))))
```

but `front` is only `frame.lengthIn * IN / 2`. Checked with a temporary script on the default frame (`frame.lengthIn = 12.2 in`, so frame front = 0.1549 m):

- X-drive (`x`, `x6`): wheel front = 0.1678 m (+0.0129 m past `outline.front`); `outline.tail` is -0.1678 m.
- Mecanum drive: wheel front = 0.1810 m (+0.0261 m past `outline.front`); `outline.tail` is -0.1556 m.
- Tank drive (`tank6`): wheel front = 0.1530 m, which is inside the frame front (OK).

**Impact:** start checks (`blocked` in `src/core/start.ts`), front mechanism placement (`edgeOf` in `src/core/mechs.ts:89` only adds wheel extent for a toggle mechanism) and swing/pilot clearance boxes use the too-short front, so they can say the robot is clear when a wheel is 13-26 mm outside the box. This is small, but it can affect wall and object contact at the start.
**Suggested fix:** compute `front = Math.max(frameFront, ...wheels(c).map(k => k.x + k.r * Math.abs(Math.cos(k.angle)) + 0.012 * Math.abs(Math.sin(k.angle))))`, or derive front and tail from the same wheel extent calculation.

### 23. Off-field pin split checks only the x coordinate (Suspected, Low)
**File:** `src/core/match.ts:23`

```ts
const out = (o: { q: number }) => Math.abs(sim.data.qpos[o.q]) > 1.9
```

This decides which pins are off-field stock and therefore go into the preload/load pools. It checks only x for both pins and cups (`cups` at line 27). The later aside test `off()` (line 27) checks both x and y with `Math.max(...) > HALF + 0.05`, so current data works: all off-field stock pins have `|x| > 2.25`, and the skills-parked and bare pins at `y > 2.5` are added to `aside` by the `off()` loop. But any off-field pin or cup at `|x| <= 1.9` and `|y| > 1.8` would be treated as on-field stock and could enter the alliance preload/load pools.
**Impact:** fragile data-dependent classification; future layout changes can silently put waiting pins into match loads.
**Suggested fix:** give waiting stock an explicit location/role check instead of using the x threshold for classification. Do not simply swap `out()` for `off()`: the skills-parked pins at `y > 2.5` would then pass the test and be split into red/blue by x sign. Exclude the skills park strip (or mark those pieces explicitly) when building `alliancePins`/`cups` and `pre`, and use one `inField()` helper for on-field tests.

---

## Already changed in the working tree (before "don't change anything")

These edits were made earlier and remain uncommitted:

1. `src/core/session.ts` — `DriverControl.tick`: wrist controls (`BTN.L2`, `BTN.X`, `setWrist`) moved out of the `if (this.claw)` block, so a robot with a wrist and no claw can turn its wrist.
2. `tests/ai.test.ts` — the partner/start/routine setup in the AI tests now selects the correct robot and routine for each test (skills → `SKILLS_ROBOT` with `skillsScore`; pair → `COMPACT_ROBOT`; other swing → `DRIFT_ROBOT`; otherwise `DEFAULT`), picks a partner start more than 12 in from the routine start, and runs the skills routine only on red.

## Test status

- Before those earlier edits, full `npm test` gave 534 passed / 4 failed in `tests/ai.test.ts` (partner start too close; skills routine run on wrong robot/side).
- After those earlier edits, `npm run check` (tsc) passed and `npx vitest run tests/ai.test.ts -t "Drift pair|Skills run"` passed 5 tests / 46 skipped.
- No source was changed for this report, so the full suite was not rerun (it takes several minutes).

## Not reviewed in depth

Earlier passes read all of `src/ui/` (including `scene.ts`, `main.ts`, `editor.ts`, `tune.ts`, `cad.ts`, `shape.ts`, `vex.ts`, `vex-serial.ts`, `dom.ts`, `theme.ts`, `awp.ts`), `src/net/*`, `src/worker/*`, `server/play/*`, `server/main.ts`, `server/build.ts`, `server/program.ts`, `src/core/referee.ts`, `src/core/drift.ts`, `src/core/plan.ts`, `src/core/sensors.ts`, and the runtime files `runtime/kernel.cpp`, `runtime/devices.cpp`, `runtime/aivision.cpp`, `runtime/lcd.cpp`, `runtime/kernel.hpp`, `runtime/prelude.h`. The tool scripts `tools/go-online.mjs` and `tools/thin_vex.mjs` were also read.

This physics pass also read: `src/core/sim.ts`, `src/core/motor.ts`, `src/core/model.ts`, `src/core/hand.ts`, `src/core/mechsim.ts`, `src/core/parts.ts`, `src/core/field.ts`, `src/core/steady.ts`, `src/core/swing.ts`, `src/core/drift.ts`, `src/core/path.ts`, `src/core/sensors.ts`, `src/core/device.ts`, `src/core/session.ts`, `src/core/match.ts`, `src/core/start.ts`, `src/core/scoring.ts`, `src/core/mechs.ts`, `src/core/blocks.ts`, `src/core/robot.ts`, `src/core/knobs.ts`, `src/core/routine.ts` (drive helpers and odometry), `src/core/referee.ts`, `tools/export_cad.py`, `tools/export_layout.py`, `tools/export_parts.py`, `tools/export_vex.py`, and `tests/physics.test.ts`. The mass numbers in findings 18 and 19 were checked with a temporary script that imported `robotTree`/`mechBodies` and compared the body mass sum with `massKg`; the script was deleted.

These parts were not read line by line and may contain more bugs:
- `src/core/layout.json` and `src/core/shapes.json` were inspected via scripts and their consumers, not checked entry by entry.
- `src/ui/style.css`, `src/ui/occt.d.ts`, `src/worker/step.worker.ts`, `src/worker/picture.ts` (only skimmed).
- `examples/` PROS headers and example programs, and `tests/` other than `tests/physics.test.ts` and the targeted AI tests.
