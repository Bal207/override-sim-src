# Override Sim: design

**Why:** practise driving and test autonomous routines for V5RC Override (rules v2.2) without the real field. Results must carry over to the real robot, so physics accuracy beats looks.

**Goals:** full field from official CAD; v2.2 scoring for Head-to-Head and Skills; real PROS C++ code runs unmodified; route/action editor with HoloLib export; gamepad and keyboard driving; replay; reliability runs; calibration of every guessed number.
**Non-goals (v1):** smart opponents, vision sensors, VEXcode projects, precompiled ARM-only libraries.
**Anti-goals:** hiding guesses. Any value that is an estimate is labelled as one in the UI and README.

## Approaches
1. **Browser + MuJoCo (chosen; the user left the choice between this and Unity to physics accuracy and ease of use).**
2. Browser + Rapier: faster, weaker for nested contacts and grasping.
3. Unity: better graphics; PhysX is tuned for games, large install, still needs the same native helper for PROS.

## Decisions
- Units m/kg/s, origin at field centre on the tile surface, +x right and +y up in the manual's audience view, +z up. UI and PROS use inches.
- 2 ms step, elliptic friction cones, sleeping enabled.
- Wheels: ground contact gives normal force; traction is a per-wheel slip model limited by mu*N along the wheel's grip direction. Covers X-drive, mecanum, omni tank and traction wheels.
- Motors: V5 electrical model (12 V, 2.5 A limit, back-EMF, friction, heating), 10 ms device updates.
- PROS runtime: user sources compiled natively against a simulated PROS kernel with virtual time, lock-stepped every 10 ms. Same code + same seed = same result.
- Default robot (guess, editable): X-drive from HoloLib, two-stage cascade lift, rolling-wrist claw for one pin + one cup, rear toggle roller.
