# Override Sim

A 3D simulator for VEX V5RC Override (2026-27). Drive practice, test autonomous routines, or run your real PROS code against simulated motors and sensors.

## Start

You need a Mac with Node 24 or newer. To run PROS code you also need Xcode or its command line tools (`xcode-select --install`).

```
npm install     # first time only
npm start       # opens http://localhost:5180
```

## What you can do

- **Match**: play 1 v 1 or 2 v 2 against the computer, practise without a clock, or do a skills run, with live scoring and match loads. See [Playing a match](#playing-a-match). You can also play [against other people](#playing-with-other-people). You can also set up to three other robots yourself: each can play by itself, stand still, run a routine or repeat a drive you saved. When a match ends you can replay it.
- **Routine**: build an autonomous by clicking the field, watch it rehearsed on the real physics, tune it, and export it as code for your robot. See [Building a routine](#building-a-routine).
- **Code**: pick a PROS 4 project. It is compiled for the Mac without changing your files. The page shows the brain screen, printed output, and compile errors with file and line.
- **Robot**: build your robot beside a 3D view and a plan you can drag wheels and sensors on. Keep several robots and use them as partners and opponents.
- **Test reliability** (Routine and Code tabs): repeats an autonomous with small random placement errors. It shows the spread of scores and which steps ran out of time. "Watch" replays any run exactly.

The page follows your computer's light or dark setting; the button at the top right changes it.

## Building a routine

Click the field to draw a path and add lift, claw, wrist, roller and intake steps. Click a pin, cup, goal, toggle or loader to add the steps that pick it up, place on it, turn it or drive up to it (picking up and placing work for a claw, clamp or side rollers on a lift). **Turn toggle** lines up with a toggle, turns it to the colour you pick and backs off. **Wait until**, **Drive until**, **If** and **Repeat** take a condition: distance driven or left, time, position, heading, lift height, or anything a sensor on your robot reads, shown live while you pick the value. Waits always have a time limit, and you choose whether the routine then carries on or stops. **Correct position** uses a GPS sensor, or a distance sensor facing a wall. **Square up on wall** needs no sensor: the robot pushes one side flat against a field wall and takes its position and heading from it. **Turn toggle** corrects them the same way.

Every edit is rehearsed on the real physics in the background. The timeline under the field shows when each step runs, the time it takes and the score, and dragging it shows the field at that moment. Steps that cannot work, run out of time or end far from their point are marked, with the goal or wall the robot ran into, and so are steps that break a rule or cross the Autonomous Line. Hold Alt and click a pin or cup to line the claw up on it.

A path step bends through any number of points, driven by pure pursuit or as a 2D motion profile: the curve is timed within the robot's speed, acceleration and cornering limits, then tracked with RAMSETE (tank drives) or position feedback (drives that strafe). The step shows how far the robot strayed from the curve.

**Add a step** at the bottom of the list (or the + key) has every kind of step in groups, and says where the new one goes: after the chosen step, first into a chosen block, or after a block when you choose its end line.

**Blocks.** Steps can stand inside other steps, and you can drag them in and out.

- **If** runs its steps only when something is true. **Add an "otherwise"** gives it steps for the other case. Up to four conditions can be joined with "and" or "or", and each can be turned round with "not".
- **Repeat** runs its steps a number of times, or until something is true.
- **Group** gives steps a name and folds them away. **Run a group again** runs the same steps elsewhere in the routine, mirrored to the other half of your side or moved by some inches if you like. Switch off **Runs where it stands** for steps that should only run where they are called.

**Drives and turns.** **Slow down near the end** gives a drive or path another speed for its last inches. **Do something on the way** moves the lift, claw, wrist, roller or a mechanism at a point of the drive, which you drag along the line. A turn can face a point or put its back to it, go left or right on purpose, or swing round one side of a tank. **Drive a distance** goes straight so many inches.

**Several steps at once.** Shift-click chooses a range, and Ctrl or Command with A all of them. Then group, repeat, mirror, duplicate or delete them, or move their points together with the arrow keys. Ctrl or Command with C, X, V, D and the up and down arrows copies, cuts, pastes, duplicates and chooses steps, also from one routine to another. You can skip steps, mirror a whole routine, and start a run from any step.

**Shared values.** **Share a number** in a step gives it a name, for example "scoring height", and other steps can use it. Change it once and all of them follow. In exported code it is a named constant.

**Finding the best numbers.** **Try values** runs the routine with a range of values for one number, several slightly different starts each, and shows the average, the worst run and the time. One press takes the best. **Compare with another version** keeps the routine as it is now and shows points, time and broken rules beside your changes, with the other run as a blue line on the field.

**Out and in.** **Export** writes code for HoloLib, LemLib or RW-Template, with loops for repeats and functions for groups that run more than once, or saves the routine as a file. **Import** reads such files, whole backups, LemLib path files, and the drives, turns, waits and simple loops in LemLib or HoloLib code. Lines it cannot read are listed, and a wait of 0 s with a note marks where they stood.

## Playing a match

On the Match tab pick **1 v 1** or **2 v 2**, a level, and press **Start match**. A short countdown runs, and driver control follows autonomous by itself. Under **Autonomous** you choose what your robot does in it: run your routine, let the computer drive it at the level of the match, or stand still. The computer can score with a claw, flipper, side rollers, fork or turn-down intake at the front of the lift. With a conveyor it only turns toggles. If the computer drives your partner, it knows your routine: it leaves those goals and toggles to you and stays out of your path. You can also skip autonomous. The computer players play it too.

| Level | The computer |
| --- | --- |
| Easy | Slow and a little clumsy. Turns its own toggles, leaves yours alone and drives rounds past its toggles when it has nothing to score. |
| Medium | A steady club driver. Uses the loaders, turns toggles now and then and parks at the end. |
| Hard | Quick and precise. Covers your colours, takes your toggles, pins you when it can and plans the closing seconds. |
| Extreme | Full speed, no pauses and no mistakes. Builds its yellows where it can hold them, blocks and pins for less than the three seconds of GG17, pushes parked robots out of the Midfield and touches your best toggle at the buzzer, so that it counts for nobody. It still obeys the same motors, physics and rules. |

In 1 v 1 each level clearly beats the one below it. In 2 v 2, Hard and Extreme are about equally strong, because the last seconds come down to who turns which toggle.

In autonomous they plan their stacks for the quadrants on their own side, and partners take one each. Once nothing more can be gained there, they wait at the loaders for the first match loads.

Computer players use the built-in X-drive unless you choose one of your saved robots under **Computer robots**. They drive through the same motors and physics as you, but know exactly where everything on the field is.

**Controls.** Drive with the keyboard, any gamepad or a V5 controller. **Change controls** under Controls on the Match tab sets what every key, button and stick does: click one, then press the new one. It also has dead zone, stick curve, drive styles, speed, and profiles you can save to a file. The keys below are the defaults.

- **V5 controller, directly.** Switch it **off**, plug it into the computer with a USB cable and press any button except Power. It then shows up as a gamepad. VEX describes this for its own Virtual Driving Skills page, and an open-source V5 simulator uses the same button order, but it has **not been tried here with a real controller**. If something does the wrong thing, map it by hand.
- **V5 controller, through a Brain.** `examples/v5-controller-usb` is a small PROS program that prints the controller's state over USB. Chrome and Edge can read it, on localhost or https. Also not tried on a real Brain. The page only reads and never sends anything to the Brain.

- `W A S D` drives. On a tank, A and D turn. On robots that can strafe (X-drive, mecanum, H, three wheels), what forward means follows the camera view:

  | View | Default | W drives |
  |---|---|---|
  | Driver, Free | Field-centric | away from the camera, also after you turn the Free camera |
  | Top | Field-centric | up on the screen |
  | Chase, Robot | Robot-relative | to the robot's own front, with A and D to its own left and right |

  **Change controls** has a **Driving direction in each view** section where each view can be set to either, and **Back to the defaults**. Field-centric in Chase or Robot means away from your driver station. It works the same with keyboard, gamepad and V5 controller, also online. Changing the camera changes the direction at once: with a key held, the robot curves into the new one within 0.2 s. The key list on the field says which one is active. The Tank stick style always drives from the robot's own front.
- `Q` and `E` turn, the up and down arrows move the lift, `C` works the claw.
- `V` changes the camera, `P` pauses, `H` hides the key list. During a match `R` must be pressed twice to reset.

The claw closes by itself once a pin or cup sits between its open fingers, and leaves a piece alone after you let it go. Your loaders open when you drive up to them and close behind you. One tap of the toggle roller turns one face. None of this applies to robots running your own code, except the loaders.

Controls on the Match tab lists every key as you mapped it. While your own PROS code runs, the keyboard or gamepad stands in for the V5 controller, with a mapping of its own.

## Playing with other people

### From a web address, with nothing to install

Once the page is on the web, nobody needs this project, Terminal or a download, not even the person who opens the room:

1. Open the address, choose **Play with friends** on the Match tab and press **Copy the link for friends**.
2. Send the link. Friends open it in a browser and are in your room. They need a keyboard or a gamepad.
3. Everybody presses **Ready**.

The host of a room — whoever opened it — is the only one who sets the match: switch between 1 v 1 and 2 v 2, put a computer on any empty seat, let the computer fill the places nobody takes, and turn autonomous on or off. Everybody else plays. If the host leaves, the room passes to somebody still in it. A friend who cannot open the link can type the five letters of the room instead. **Find somebody** opens your room to anyone who is looking for a match at that moment.

The match runs in the browser of whoever opened the room, so **keep that page open**. It may be in the background. If you reload it, the room opens again and friends come back by themselves, but the match that was on is lost. If you close it, the room is gone. Friends can reload or lose their connection: the computer drives for them until they are back.

How it connects: the browsers find each other through free public message brokers ([EMQX](https://www.emqx.com/en/mqtt/public-mqtt5-broker), [HiveMQ](https://www.hivemq.com/mqtt/public-mqtt-broker/) and [Mosquitto](https://test.mosquitto.org/)). One of them working is enough. What passes there is encrypted, and it is only the handshake. After it the browsers talk directly, so players learn each other's internet address. The brokers are meant for trying things out and promise nothing.

- **"These two networks do not let your browsers connect."** Some school, company and mobile networks allow no direct connections, and there is no free relay without an account to go around that. Try another network, such as a phone's hotspot, or use `npm run friends` below, which goes through a tunnel instead.
- **"Nobody answers in this room."** The page with the room is closed or asleep, or the code is wrong.

### Putting it online

```
npm run go-online                  # publish, and later update
npm run go-online -- --look        # only build, check and show what would be sent
npm run go-online -- --take-down   # switch the page off
```

- **Publish.** It builds the page, says what it will send where, and waits for you to type `yes`. The page goes to GitHub Pages, free for public projects, at `https://NAME.github.io/override-sim/`. It needs the GitHub tool: `brew install gh`, then `gh auth login` once.
- **Update.** Run the same command again. Pages that are already open keep the old version until they are reloaded, and friends with different versions are told to reload. Don't update while people play.
- **Take down.** The page goes off within about ten minutes. To remove every trace, delete the project in its settings on GitHub.

Anybody can see the page. Only the finished page is sent, with the field and part models in it. Your project and PROS code stay here. The command stops if it finds your name, e-mail address, folders of this computer or passwords in the page, and it never touches a project on GitHub that has anything else in it. For another host of static files, `npm run site` puts the page into `dist`. It works in any folder of a web address over https.

### From your own computer

```
npm run friends
```

That is all the host does. It builds the page, opens a free tunnel if `cloudflared` is installed, prints **one link** and opens the Multiplayer page. Friends only need a browser with a keyboard or a gamepad.

1. For friends elsewhere, install the tunnel once: `brew install cloudflared`. No account is needed. Without it, `npm run friends` prints a link for your own network instead.
2. Run `npm run friends` and wait for the link.
3. On the Multiplayer page type your name, choose 1 v 1 or 2 v 2 and press **Create a room for friends**.
4. Press **Copy link** and send it. That link leads straight into your room. (The one in Terminal leads to the Multiplayer page, where they type the five letters of the room.)
5. Everybody presses **Ready**. The room shows who is in, who is ready and what it still waits for.

Stop with Ctrl+C. This closes the tunnel too, and the link stops working. Leave the computer on while you play: it runs the physics for everybody.

**Empty places** lets the computer play where nobody sits. You drive your own robot from the Robot tab, with the usual keys and cameras. It has to be legal. Matches always run at normal speed, and nobody can pause or reset them. If somebody's connection drops, the computer drives their robot until they are back. Reloading the page brings you back, and so does opening the room's link again after you closed it. Afterwards you can ask for a rematch.

**Join the queue** is for playing whoever is there. You see your place in it. When enough people wait, a match forms and everybody has 25 seconds to press **Ready**. With **Empty places** set, the computer fills the gaps after 10 seconds.

**Start with autonomous** gives the match a 15-second autonomous period with the usual bonus and win point. In the queue, a match has it when everybody in it chose it. In a private room anybody can switch it, and then all press Ready again. Before you press Ready, choose what your robot does: the computer drives it (at the level that fills empty places, or medium), it runs the routine selected in the Routine tab, or it stands still. Routines are written for red and turned by themselves when you play blue. Other players never receive your routine. It has to start on your own side of the Autonomous Line, clear of the goals and of your partner's start.

A friend's browser keeps robots and routines for one address only, and the tunnel's address is new every time. Friends who build their own robot should save it with **Backup** on the Match tab and load it again next time.

To try it alone, open the page in two windows after `npm start`. Nobody else can connect then.

### If something does not work

- **The link does not open.** A new tunnel address can take some seconds to become known. If the tunnel closes, `npm run friends` opens another and prints a new link.
- **Port 5180 is already in use.** The simulator is still open in another Terminal window. Stop it there first.
- **In the same network nothing opens.** Allow Node if macOS asks about incoming connections. Some school and guest networks keep devices apart, and then only the tunnel works.
- **It feels slow.** The page shows the delay under the field. Your own robot is drawn where it will be when your keys arrive, so driving answers at once. The lift, the claw and the other robots still come with the delay, and after a collision your robot may be put right by a few centimetres.

### Other ways to connect

- **Only your own network:** `npm run host` prints addresses such as `http://192.168.1.20:5190`.
- **Tailscale**, a private network between your computers: steadier and not open to strangers, but every player installs it and needs an account. The [Personal plan](https://tailscale.com/pricing) is free for up to 6 users and for non-commercial use. The host invites the others or [shares the computer](https://tailscale.com/kb/1084/sharing), runs `npm run host` and sends the address that starts with `100.`
- **A tunnel you start yourself:** point it at `http://127.0.0.1:5190` and run `npm run host:internet its-address.example.com`.

Cloudflare means quick tunnels for testing, without a promise that they stay up, and limits them to 200 requests at a time ([terms and limits](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)). All traffic passes through Cloudflare. Terms checked in December 2026.

### What the others can reach

Only the finished page and the match connection, on port 5190. The part that builds and runs PROS code, your project files and the Code tab stay on port 5180, which only answers this computer. **Never point a tunnel at port 5180.** Every message is checked, and connections, rooms and message rates are limited. Over the internet nobody gets in without the secret in the link, which is new every time. `npm run host` only answers private network addresses. Traffic in your own network is not encrypted, so host in networks you trust.

## Building your robot

- **Drive**: X, mecanum, 4, 6 or 8 wheel tank, H, three-wheel, X with power wheels, or your own. Set the place, angle, size and type (omni, traction, mecanum) of every wheel. Gear ratios can be typed as teeth, such as `36:60`.
- **Motors**: port, direction, cartridge or 5.5 W motor, and gear ratio. The totals are checked against the 55 W drivetrain and 88 W robot limits.
- **Lift**: elevator, cascade with 2 or 3 stages, single arm, four-bar, six-bar, double reverse four-bar, or none.
- **Scoring**: a claw, intakes, a conveyor and more, in any combination. See [Scoring mechanisms](#scoring-mechanisms).
- **Sensors**: inertial, rotation, distance, optical, GPS, Vision, AI Vision, shaft encoder, potentiometer, limit or bumper switch, line tracker, ultrasonic, gyro and accelerometer, on the Brain or a 3-Wire Expander. Your code reads them through the normal PROS classes, and the Sensors page shows live readings.
- **CAD**: import STEP, IGES, GLB, STL or OBJ. Attach a part to the chassis, carriage, claw or field, and choose whether it collides. Collision uses a box or a tight outer shape without hollows. Export a moving lift or claw as its own file. CAD stays in your browser; "Save to a file" on the Match tab includes it. Very large STEP assemblies can fail to load (the 132 MB official field does); GLB is faster and copes with far more.

### Scoring mechanisms

Open the Robot tab and choose Scoring. Start from a ready-made robot, or add parts one at a time. The built-in claw, wrist and toggle roller can be changed or removed.

| Part | What it does |
|---|---|
| Side roller intake | Two upright rollers pull in a standing piece and hold it |
| Top and bottom roller intake | Two level rollers pull in a lying piece, or a standing one from above when turned down |
| Conveyor | Two belts close on a standing piece, carry it up and forward, and release it over a goal |
| Fork | Two fixed tines lift a piece by its rim. It needs a lift |
| Claw | Two pads close on a piece |
| Flipper | A clamp that turns a pin or cup upside down |
| Pusher and wing | Plates that push or sweep pieces without holding them |
| Toggle roller | Turns a toggle by one face for each press |

- **Placing**: mount a part on the chassis or the lift, on any side. Type its position and size, or drag it on the plan.
- **Power**: choose the motor ports, gear ratio and piston ports. Motors count towards the 88 W limit.
- **Problems**: a list says what does not fit or is not legal, such as two parts in one place or a robot over 18 in. Nothing is changed for you.
- **Driving**: each part has its own buttons, shown on the field and under Controls. Gripping parts close by themselves on a piece, and intakes stop once loaded. Neither takes back a piece you just released.
- **Routines**: every part adds its own steps, and exported code declares its motors and pistons.
- **PROS code**: a part answers to the motor and piston ports you gave it, like the rest of the robot.

Computer players score with any claw, flipper, side rollers, fork or turn-down intake that sits at the front of the lift. They do best with a claw, flipper or side rollers; the fork and the turn-down intake miss more often. With other robots, such as a conveyor, they only turn toggles.

## How accurate is it?

From the official field CAD and manual v2.2: field, goal, pin, cup, toggle and loader shapes, start positions, toggle colours, scoring, bonus and win point rules.

Robot parts are drawn from VEX's CAD, thinned to load fast. Omni rollers are redrawn as true arcs at their CAD size. The 5.5 W motor, flex wheels, camera-type sensors and bearing screws are modelled by hand from pictures or typical sizes.

From published V5 motor data: torque, speed, 2.5 A current limit and heat limits. Battery sag, wheel slip and weight transfer are simulated.

**Estimated, so measure them on your own robot and field.** They are under Tuning and Lift on the Robot tab, most with a way to measure them:

- pin and cup weight (CAD volume times typical plastic density)
- friction of plastic, tiles, wheels and claw pads, and toggle stiffness
- robot weight, balance point, gear losses, claw force
- sensor drift and noise, camera angles and light levels

The default robot is an X-drive with HoloLib's numbers plus a guessed cascade lift, claw, wrist and toggle roller. A six-bar is simulated as a longer four-bar with the same path. Imported CAD can be shown and can collide, but does not move by itself.

Scoring mechanisms move pieces only by contact, friction and motor torque. Three things are simplified: a belt is a row of close rollers, compressed air never runs out, and a robot's own parts do not collide with each other. The grip of the rubber and the stiffness of sprung arms are estimates.

The biggest gain in accuracy comes from matching four things to the real robot: weight, wheel grip, rolling drag and top speed.

**Processing time.** Your code runs on this Mac but is charged the time a Brain would need: the instructions it executes, times 3.0 Brain instructions for each Mac one, times 2.2 cycles, at 667 MHz. The 3.0 was measured by running the drift MPC's solver, built with the real PROS toolchain, in an ARM emulator. The 2.2 cycles is a typical figure for this processor, not a measurement. `pros::micros()` includes this time, motors get their commands only after it has passed, and a loop that needs more than its period runs late. Time your loop on a real Brain before relying on the last few percent.

## Drift MPC example

`examples/drift-mpc` is a PROS project that drifts a tank along a curved path, on omni wheels alone or with traction wheels in the middle or on one axle. In the Code tab choose it, press **Set up robot, start and floor**, then **Run autonomous**. Its own README covers wiring and tuning. The **Drift** step in the Routine tab plans and drives with the same controller, on any such tank with a sideways tracking wheel, and **Export code** writes the matching C++. **Clear floor** in the Match tab removes goals, pins and cups for path tests of your own.

**Autonomous Win Point (AWP).** During autonomous, a list at the top right of the field shows what your alliance still needs: six pin halves that score for you, two goals with at least two of them, no robot touching the wall when time runs out and no broken rule. When autonomous ends it says whether you earned the AWP or what was missing, and so do the scoreboard and the result card. The Routine tab shows it for a routine too, when the mode is a head-to-head match.

**Swings.** The method **Swing, a free drift (MPC)** of a path step drifts from one pose to another with the nose free: the robot backs off, spins while it slides and comes in nose first. The planner looks for the shortest time the motors and the rollers allow, and the drift MPC follows the plan from the robot's own sensors. The routine **Drift tank, both quadrants** is built from swings and makes 60 points and the Autonomous Win Point. **Use the drift tank** above its steps gives you the robot for it, with a tracking wheel each way and four distance sensors that look at the walls. Swings run in the simulator only: exported code has the path as a table and as a chain of points, but not the controller for it.

**The 100-point pair.** The routines **Drift pair, west robot** and **Drift pair, south robot** run at the same time on two robots of one alliance and make 50 points each: a toggle, the preload and three pins with their cups. **Set up the 100-point autonomous** on the Match tab prepares both robots (your opponents stay as they are). Expect about 90 points on average when the robots are placed up to half an inch and 1.5° off, with all 100 in about two of five runs; the rest mostly miss one or two pins. The routines are for the **Compact drift tank**, 10 by 12 in, whose claw has a motor. A motor claw can open part of the way, which a claw step sets with **between the pads**; a piston claw only opens fully.

## Limits

- In online matches, robots run routines and the built-in controls, not PROS code. Imported CAD is not shown to others and does not collide there. The robot's sensors come along, so routines can use them: up to 20, of which 2 cameras, all with the standard error sizes.
- Test series and routine rehearsals leave computer players out, because they never play the same way twice.
- The referee calls S4, SG2, SG3, SG4, SG6, SG7, SG9 to SG13, GG9, GG14, GG16 and GG17. A real referee judges intent; here each such call is a fixed rule, listed at the top of `src/core/referee.ts`. The rules follow manual v2.2 and the official Q&A up to 23 December 2026. SG4 only forbids sending pieces off the field on purpose, so the first two by a robot pass as accidents and the third is a violation.
- A pin or cup that slips off a goal within a second of being placed counts as a failed try, not as a removal (Q&A 3250).
- Not simulated for PROS code: optical gestures, SD card, radio links and LVGL drawing. A call to one is reported in Output and returns 0. Text from `pros::lcd` and `pros::screen::print` works; shapes do not.
- The GPS sensor needs code strips on the field walls. Events only have to provide them for Autonomous Coding Skills.
- The class names the AI Vision sensor gives pins and cups are a guess. Check them on a real sensor before relying on them.
- Built-in routines use the inertial sensor and motor encoders. A tank drive on all omni wheels drifts sideways in turns, which encoders cannot see, so its routines can end a few inches off, and after long curves up to about 10. Rotation sensors or shaft encoders set up as tracking wheels cure that. Tanks drive straight to a point they would otherwise enter sideways and turn there. A tank with traction wheels on every axle has to drag them sideways to turn, so it turns slowly and near full motor power.
- Libraries that only come as compiled `.a` files cannot run. Their source code is needed. PROS 3 and VEXcode projects are not supported.
- Processing time is an estimate, see above. It is closest for maths on `float`s and too high for whole-number and library code. Time spent inside PROS calls is not counted.

## Development

```
npm test        # all tests; the PROS ones need a project, set PROS_PROJECT=/path/to/project
npm run check   # type check
```

`src/core` is the physics, rules and routines. `runtime` is the simulated PROS kernel. `server` builds and runs robot code. `src/worker` runs matches, and `src/ui` is the page. `server/play` is multiplayer: `lobby.ts` has the queue and rooms, `field.worker.ts` runs one match on its own thread, `check.ts` checks every message, `site.ts` is all that other computers can reach, and `tunnel.ts` runs the free tunnel. `src/net/lead.ts` draws your own robot ahead of the delay. On the web address the same lobby, checks and match run in workers of the page (`src/net/house.worker.ts`, `field.worker.ts`), `meet.ts` is the handshake, `peer.ts` the direct connection, and `hear.ts` checks what the host's page says. The main server only accepts requests from its own page on this computer, because it compiles and runs code.

To rebuild the models from a new field CAD file, use `tools/export_cad.py`, then `tools/export_layout.py`.
