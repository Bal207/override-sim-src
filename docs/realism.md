# How close the physics is to a real robot

`tests/realism.test.ts` measures these on every test run. To see the numbers: `npx vitest run tests/realism.test.ts --reporter=verbose --silent=false`.

## Checked against numbers that can be worked out

| What | Simulator | Real |
| --- | --- | --- |
| Top speed, 450 rpm on 2.75 in wheels | 1.75 m/s | 1.65 m/s at rated speed. An unloaded V5 motor at a full 12 V turns up to 12 % faster than rated |
| Top speed, 400 rpm on 2.75 in wheels | 1.55 m/s | 1.46 m/s at rated speed |
| Turning on the spot, 450 rpm tank | 673°/s | 651°/s at rated speed without any sliding |
| Current of a stalled 11 W motor | 2.5 A | 2.5 A, the limit in the motor |
| Pin or cup falling 0.5 m | 0.32 s | 0.32 s |
| Stopping from 1 m/s on hold | 0.06 m | 0.06 m is the least the tyres allow |

Motors also follow the torque curve of their cartridge, lose current above 55 °C, and share a battery whose voltage drops under load.

## Estimates

Nobody has published measurements for these, so the values are guesses that look right:

- Rolling out on coast: 1.0 m from 1 m/s.
- Time of the lifts, 0.7 to 1.1 s to 90 % of their height. It depends on friction and rubber bands, which differ on every robot.
- Grip of omni and traction wheels on foam tiles, and of rollers and claws on pins and cups.
- Bounce. Pins and cups land almost dead in the simulator; plastic on foam bounces a little.
- Sizes and weights of the robots that are modelled after a team, unless the comment in `src/core/teambots.ts` names a source.

## Make it match your robot

The same rigid-body model is used for every robot, including robots you build of your own parts. Under Robots → Tuning, fill in the tests you can measure on your robot and press **Identify**. Identification runs those tests on the rigid-body simulator and fits the robot's weight, balance height, grip, rolling drag and drive efficiency to the measurements. It then shows each test as measured against simulated.

You can also enter the numbers directly: weight, wheel grip, rolling drag and top speed matter most. A routine that works in the simulator still needs a run on a real field, because no two robots and fields are alike.
