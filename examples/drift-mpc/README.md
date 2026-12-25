# Drift MPC

A PROS 4 project that makes a tank drive slide through corners on purpose while it follows a curved path. It is set up for four omni wheels and also works with traction wheels in the middle or on one axle. It builds with `pros make` and runs on a V5 Brain or in Override Sim.

## Robot

| Part | Port | Notes |
|---|---|---|
| Left drive, 2 x 11 W blue | -3, -4 | |
| Right drive, 2 x 11 W blue | 2, 1 | |
| Inertial sensor | 10 | |
| Rotation sensor on a 2 in tracking wheel | 11 | Rolls sideways. Must count up when the robot moves left |

The sideways tracking wheel is required, because drive encoders cannot see a slide.

## Use

```cpp
drift::DriftPath corner;                       // global: too big for a task stack
corner.build({{-48, -24}, {-18, -26}, {6, 0}, {-18, 26}, {-48, 24}}, robot);

chassis.setPose(-48, -24, 90);                 // inches, compass degrees (0 = +y, clockwise)
chassis.follow(corner);                        // returns at once
chassis.waitUntilDone();                       // true if it finished
```

## Set it up for your robot

1. Set the ports in `src/main.cpp`.
2. Set the numbers in `include/drift/model.hpp`. Weight, wheel size, gearing, track and wheelbase matter most.
3. Set `SideWheel::ahead` if the tracking wheel is not level with the middle of the wheelbase.
4. Run driver control, press X with 5 ft of clear floor ahead, and copy the printed `rollerDrag` into the model.
5. Start slow: `corner.build({...}, robot, {.maxSpeed = 25, .cornering = 25, .maxSlip = 50})`. Raise them towards the defaults of 55, 80 and 78.

## Traction wheels

Rubber holds the robot sideways about eight times harder than rollers when one wheel in three is traction. In wide curves the robot therefore grips and simply drives them at full speed. It slides only where a corner is tighter than the rubber can hold, by about 15 to 40 degrees rather than 80. On a tank with one traction wheel in three, that starts at about 130 in/s^2 across the path, for example a 12 in radius at 40 in/s.

1. Set `treadGrip`, `treadFront`, `treadBack` and `headingLag` in the model, and scale `rollerDrag` and `tyreGrip`, as its comments explain. **Export code** in Override Sim fills all of them in.
2. A 5.5 W motor geared to the same wheel speed adds 0.5 to `motors`. List the 11 W motors first in each group and set `encoders` to how many there are.
3. Skip step 4 of the setup above. `characterize()` prints 0 with traction wheels, because the robot grips instead of sliding to a stop. Start from the formula, and lower `treadGrip` if the robot runs wide in tight corners.
4. For more drift, use tighter corners. For less, lower `maxSlip` or `cornering`.

Traction wheels at both ends do not work: turning drags them sideways, which takes nearly all the motors have.

## Tuning

| To get | Change |
|---|---|
| More or less drift | `maxSlip`, `cornering` in the path limits |
| Tighter path following | `Weights::across` up |
| Calmer motors | `Weights::change` up |
| Calmer rotation into corners | `swing` in the path limits up |
| Less sliding everywhere | `Weights::slide` up |
| Less processing time | `kIterations`, then `kHorizon`, down |

`maxSlip` is a target, not a hard limit. In tight corners the robot goes past it for a moment.

## With another library

`calibrate(false)` leaves the inertial sensor alone, so call it after your own chassis has calibrated. The motors are only driven while a path runs. Hand the position over with `setPose` before a drift and `getPose` after it. Override Sim writes this code for you: add a **Drift** step in the Routine tab and press **Export code**.

## How it works

With only omni wheels, free rollers hold the robot sideways with only about 5% of its weight, so on its own it can barely corner. In a drift the nose points into the turn and the wheels push the robot round.

- `path.cpp` makes a smooth curve and works out the speed and drift angle that each corner can hold.
- `mpc.cpp` is the controller. Every 10 ms it predicts the next 0.96 s with a model of the robot and picks the pushes that stay closest to the path within the motors' 2.5 A and 12 V. It is a control-limited iLQR with a fixed amount of work, `float` only and no heap.
- `chassis.cpp` reads the sensors, estimates position and slide, learns what the model gets wrong, and runs the control task.

If the robot does not face along the path, it turns on the spot first, for at most one second.

## Results

From Override Sim, not a real robot. The slalom is the second path in `src/main.cpp`.

| Path and time | Furthest off the path | Largest drift |
|---|---|---|
| Horseshoe, 3.5 s | 0.7 in | 84 deg |
| Slalom, 4.7 s | 1.2 in | 79 deg |

One solve takes about 357,000 instructions on the Brain's processor, counted in an emulator. That is roughly 1.2 ms of each 10 ms period, assuming 2.2 clock cycles per instruction. `Telemetry::worstUs` and `late` show the real figures on your Brain.
