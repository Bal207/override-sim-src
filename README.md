# BSIM

A 3D simulator for VEX V5RC Override (2026-27). It also has two games of earlier seasons, [High Stakes](#another-game-high-stakes) (2024-25) and [Push Back](#another-game-push-back) (2025-26). Drive practice, test autonomous routines, or run your real PROS code against simulated motors and sensors.

## Start

You need a Mac with Node 24 or newer. To run PROS code you also need Xcode or its command line tools (`xcode-select --install`).

```
npm install     # first time only
npm start       # opens http://localhost:5180
```

## What you can do

The start screen leads to everything below. A match fills the whole screen; **Menu** pauses it and leads back. New visitors start with an empty routine list, one standard robot and the ready-made ones.

- **Play, Skills, Practice**: play 1 v 1 or 2 v 2 against the computer, practise without a clock, or do a skills run, with live scoring and match loads. See [Playing a match](#playing-a-match). You can also play [against other people](#playing-with-other-people). You can also set up to three other robots yourself: each can play by itself, stand still, run a routine or repeat a drive you saved. When a match ends you can replay it.
- **Routines**: build an autonomous by clicking the field. Each step you add is played at once, and a panel shows what it does: the way it drives, where the robot ends up, and what changes in points, lift and claw. Watch it rehearsed on the real physics, tune it, and export it as code for your robot. See [Building a routine](#building-a-routine).
- **Code**: pick a PROS 4 project. It is compiled for the Mac without changing your files. The page shows the brain screen, printed output, and compile errors with file and line.
- **Robots**: build your robot beside a 3D view and a plan you can drag wheels and sensors on. Keep several robots and use them as partners and opponents.
- **Data** (button at the top): live position, battery, motors with speed, current and temperature, mechanisms and every sensor with its last ten seconds. **Copy as CSV** takes the last 30 seconds into a spreadsheet.
- **Test reliability** (Routines and Code pages): repeats an autonomous with small random placement errors. It shows the spread of scores and which steps ran out of time. "Watch" replays any run exactly.
- **Replays** (under the field, once a match is over): scrub through it with the score of that moment, from any camera. **Save replay** writes a small `.simreplay` file (about 0.1 to 0.6 MB a match) that opens again on any computer with **Open replay** or by dropping it on the page. **Save video** makes an MP4 (WebM where MP4 is not possible) in the browser, with score and timer, from the camera, part and speed you choose. The last six matches also stay in this browser, under Replays on the Set up page, so a reset does not lose them. Files hold the robots and the match, but no names of players, routines or code.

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

**Out and in.** **Export** writes code for HoloLib, LemLib, RW-Template, EZ-Template or JAR-Template (the last for a VEXcode project), with loops for repeats and functions for groups that run more than once, or saves the routine as a file. **Import** reads such files, whole backups, LemLib path files, and the drives, turns, waits, simple loops and PROS motor or pneumatic calls in code for HoloLib, LemLib, RW-Template, EZ-Template, JAR-Template or PROS. Motor, pneumatic and sensor calls use the ports and parts of the robot picked on the Robots page, and conditions on PROS sensor reads (such as distance.get(), optical.get_hue() or pros::c::optical_get_hue(port)) become sensor conditions in the editor; lines it cannot read or match are listed, and a wait of 0 s with a note marks where they stood.

## Playing a match

On the Set up page pick **1 v 1** or **2 v 2**, a level, and press **Start match**. A short countdown runs, and driver control follows autonomous by itself. Under **Autonomous** you choose what your robot does in it: run your routine, let the computer drive it at the level of the match, or stand still. The computer can score with a claw, flipper, side rollers, fork or turn-down intake at the front of the lift. With a conveyor it only turns toggles. If the computer drives your partner, it knows your routine: it leaves those goals and toggles to you and stays out of your path. You can also skip autonomous. The computer players play it too.

| Level | The computer |
| --- | --- |
| Easy | Slow and a little clumsy. Turns its own toggles, leaves yours alone and drives rounds past its toggles when it has nothing to score. |
| Medium | A steady club driver. Uses the loaders, turns toggles now and then and parks at the end. |
| Hard | Quick and precise. Tries to slip away when you hold it against something, turns a toggle beside you while you stand in front of it, takes your toggles, pins you when it can and plans the closing seconds. |
| Extreme | Full speed, without pauses or aiming errors. Does all that Hard does, builds its yellows where it can hold them, blocks and pins for less than the three seconds of GG17, pushes parked robots out of the Midfield and takes or spoils your best toggle at the buzzer. It still obeys the same motors, physics and rules. |

In 1 v 1 Medium beats Easy and Hard beats Medium by a wide margin. Extreme usually beats Hard, but often only just. None of them is unbeatable: a driver who pins well and turns toggles at the right moment can win against Extreme too.

If you live off toggles in 1 v 1, Hard and Extreme notice: each time you take one back they count less on yellow halves and more on halves of their own colour, which no toggle can take away.

In autonomous they plan their stacks for the quadrants on their own side, and partners take one each. Once nothing more can be gained there, they wait at the loaders for the first match loads.

Computer players use the robot they score most with: in Override an X-drive with a floor intake, in Push Back 16610A and in High Stakes 229V. Choose another one of your saved robots for each of them under **Computer robots**. They drive through the same motors and physics as you, but know exactly where everything on the field is.

From Medium up they also use what teams do in matches. They put an empty cup on a stack that scores for the other side (cupping), which hides the half on top and keeps rivals from adding a match load there, because only a bare pin fits on a cup. Early in driver control they put their own colour at the bottom of the neutral goals next to the rivals.

**Controls.** Drive with the keyboard, any gamepad or a V5 controller. **Change controls** under Controls on the Set up page sets what every key, button and stick does: click one, then press the new one. It also has dead zone, stick curve, drive styles, speed, and profiles you can save to a file. The keys below are the defaults.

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

Controls on the Set up page lists every key as you mapped it. While your own PROS code runs, the keyboard or gamepad stands in for the V5 controller, with a mapping of its own.

### Choosing a robot

Press **Change robot** on the Set up page, or the robot at the top of the Robots page. The window shows every saved robot with its picture, build, speed, turning rate and lift time, and can be searched and filtered by lift. The numbers are worked out from motors, gearing and wheels without load, so a real robot is a little slower. Computer robots and online rooms use the same window.

### Sound

You hear the start, the end of autonomous, the start of driver control, a warning with 30 seconds left and the end buzzer. Motors follow their real speed, load and cartridge, and wheels, valves, toggles, game pieces and collisions sound when the physics says so, louder near the camera and from the side you see them on. Replays and matches with other people have sound too; there it is worked out from the picture alone, so it is less exact. A countdown tick and a quiet cue for a broken rule are extras that a real field does not have.

**M** turns the sound off and on, unless you use that key for something else. The volume and separate switches for robots and buttons are under Settings. Browsers allow sound only after your first click or key.

All sounds are made in code, without recordings. When the field signals come follows the match clock and the event software. Their pitch and length, and those of everything else, are estimates and were not compared with a real field.

## Another game: High Stakes

The game buttons at the top of the Set up page change the field, the rules, the robots, the routines and the computer players. Every game keeps its own robots, routines and settings, and **Multiplayer** works in all of them.

High Stakes follows the game manual version 4.0. Rings go on mobile goals and wall stakes, goals go into the corners, and robots climb the ladder at the end. There are head-to-head matches, driver skills, autonomous skills and free practice.

Five robots after well-known teams' are ready. All of them have ring hooks, a goal clamp and a wall stake arm; sizes, weights and whatever a video leaves open are guesses.

| Robot | What stands out |
| --- | --- |
| [11211X Xelsius](https://www.youtube.com/watch?v=3lwOvfAgw3Q) | 66 W drive at 450 rpm on 3.25 in wheels, doinker, level 1 hang |
| [2654E Echo](https://www.youtube.com/watch?v=Wj1L_OZ68vs) | 55 W drive at 360 rpm, strong hooks, climbs to level 3 |
| [229V Ace](https://www.youtube.com/watch?v=cxpzO-LriDg) | 66 W drive at 450 rpm on 2.75 in wheels, climbs to level 3 |
| [1010W TenTon](https://www.youtube.com/watch?v=e5hEgxMAVXs) | climbs to level 3 |
| [11101B Getting There](https://www.youtube.com/watch?v=Ry04jdjkQYI) | omni wheels only, doinker, level 1 hang |

Their keys:

| Key | What it does |
| --- | --- |
| `W A S D` | drive and turn |
| `C` | clamps a goal behind the robot, or lets it go. Pressed too early, it closes when the goal arrives |
| `I` / `K` | ring hooks in and out. They throw out rings of the other colour |
| `F` | arm: ready for a ring, over a wall stake, down |
| `Y` | arm low, for your Alliance Wall Stake |
| `U` / `N` | climb one level, come down |

**Routines.** Besides the usual steps there are steps to fetch a goal, take rings, let go of a goal, bring it into a corner, put a ring on a wall stake and go up the ladder. Click a goal, ring, stake, corner or side of the ladder on the field to get the step that fits. **Solo win point** earns the Autonomous Win Point with one robot, for red and blue. **Skills run** scores 50 points: three goals in corners and level 3 on the ladder.

**The referee** calls S3, G13, G16, SG2 to SG4 and SG6 to SG11, each by a fixed rule at the top of `src/games/highstakes/referee.ts`, which also lists what it does not judge.

**Estimated**, because the manual does not say: the weight of rings (0.115 kg) and goals (1.45 kg), the exact distance of the wall stakes from the wall, the thickness of the ladder's rungs and posts, the width of the tape, and the grip between robot parts. A robot that climbs passes through the rungs, and the clamp and hooks hold what they have caught instead of only pressing on it. The field parts are drawn by hand from the manual's drawings, not from VEX's CAD.

## Another game: Push Back

Push Back follows the game manual version 4.0 of April 2, 2026: 88 blocks, two long goals, an upper and a lower center goal, four loaders and two park zones. There are head-to-head matches with 1 v 1, 2 v 2 and four levels of the computer, driver skills, autonomous skills and free practice. **Multiplayer** works for it too.

Five robots of types that many teams built are ready, and the simple tank of before. The computer players use them as well.

| Robot | Holds | Good at |
| --- | --- | --- |
| **16610A Snacky Cakes**, an S bot, the usual type | 9 | everything: all four goals |
| **9123X RuiGuan** | 6 | the fastest into a long goal, about 2.3 s for six blocks |
| **11101B Getting There**, a lever bot | 6 | pushes all of it into a long goal in one stroke. Not for the upper center goal |
| **8889A 99%**, a C bot | 9 | takes in and scores at the front. Not for the upper center goal |
| **10012Y**, an S bot on omni wheels only | 9 | everything, and it turns more easily |

They follow what the teams say in their videos ([16610A](https://www.youtube.com/watch?v=k6ENT2IOwJY), [11101B](https://www.youtube.com/watch?v=zYW1NMwwixA), [8889A](https://www.youtube.com/watch?v=ar7gpD33tmI), [10012Y](https://www.youtube.com/watch?v=1ElFCs21rm8)) and how these types work, not anybody's CAD. The keys are the same for all of them, and the list under **Controls** shows them for the robot you picked:

| Key | What it does |
| --- | --- |
| `W A S D`, `J` `L` | drive and turn |
| `I` | takes blocks in, on or off |
| `C` | scores in a long goal |
| `F` | scores in the upper center goal |
| `K` | scores in the lower center goal |
| `X` | tongue down or up. Put it down before you drive into a loader |
| `Z` | descore wing down or up. Drive along a long goal with it down and it drags the blocks out |
| `G` | holds the hood open, on robots that have one |

**Aligners.** Add one under Robots, Scoring. It goes to the right end of the robot by itself. Measured by driving straight on, without steering:

| Aligner | What it does |
| --- | --- |
| V goal aligner | Two wide plates in place of the small ones. Catches a long goal from 2 in off to the side, where the small ones miss |
| Curved goal aligner | Opens like a bell. From 1 in off the robot ends within 5 mm and straight, also at the upper center goal |
| Goal foot aligner | A wedge low down that fits into the orange foot of a long goal. Needs the robot within 1 in |
| Match loader aligner | Two plates that slide out over the intake at the start. From 1 in off the robot ends about 10 mm off, from 2 in about 20 mm |

Their sizes are estimates. The ready robots do not carry them, because their videos do not show which one they had.

**Descoring.** Hard and Extreme watch the open halves of the long goals. When enough of your blocks lie in one, they drive in backwards, drop the wing behind the row and pull it out, and then often fill the goal themselves. The blocks in the closed middle cannot be reached. A row that is stuck is left alone for a while.

**Driver aid.** When you drive at the end of a goal or, with the tongue down, at a loader, the robot lines itself up and slows down. It lets go as soon as you turn yourself.

**Routines.** There are steps to empty a loader, score in a goal, drag blocks out with the wing, take blocks from a park zone, sweep it and park. Click a loader, the end of a goal or a park zone on the field to get the steps that fit.

**The referee** calls S3, GG13 to GG15, GG17, SG2 to SG4, SG7, SG8, SG10 and SG11, each by a fixed rule at the top of `src/games/pushback/referee.ts`. The Set up page lists what nobody checks.

**Estimated**, because the manual does not say: how easily blocks slide, that a driven wheel climbs the park barrier, and everything about the robot's rubber, belts and small pistons. The field is VEX's official field CAD, and the physics uses its dimensions; the windows in the goal posts are closed there, and a loader is an eight-sided tube.

## Playing with other people

### Profiles and leaderboards

**Sign in** at the top right makes a profile from a username and a password of at least 8 characters. There is no e-mail address, so you also get a recovery code, once. It signs you in if you forget the password. Without both, the profile is lost. The password never leaves your browser: a key worked out from it does, and the server stores only a salted hash of that key. Older profiles without a password can set one in their profile.

- **Scores.** After a Skills run, press **Send to the leaderboard**. The cup button at the top opens the lists, where you can watch anybody's replay. Each game has a list for driving and one for autonomous runs, and drift tanks also have their own. The server checks that a score is possible, not that the replay was really played, so report scores whose replay does not match.
- **Same field for everybody.** Skills runs use the standard field and object numbers and the standard sensor error, whatever you set under Tuning. If you changed some, the Set up page lets you use your own for a run, which then stays off the leaderboard. This is checked in the browser, not on the server.
- **Rating.** Matches that **Find somebody** made between signed-in players change their rating once both sides have reported the same result. Rooms opened with a link do not count.
- **Robots and routines** are saved in the profile about once a minute. If two computers changed them, you choose which version to keep, or both.


### From a web address, with nothing to install

Once the page is on the web, nobody needs this project, Terminal or a download, not even the person who opens the room:

1. Open the address, choose **Play with friends** on the Set up page and press **Copy the link for friends**.
2. Send the link. Friends open it in a browser and are in your room. They need a keyboard or a gamepad.
3. Everybody presses **Ready**.

The host of a room — whoever opened it — is the only one who sets the match: switch between 1 v 1 and 2 v 2, put a computer on any empty seat, let the computer fill the places nobody takes, and turn autonomous on or off. Everybody else plays. If the host leaves, the room passes to somebody still in it. A friend who cannot open the link can type the five letters of the room instead. **Find somebody** brings you together with anyone who is looking for a match at that moment. You can also show your room in a list that everybody sees.

The match runs in the browser of whoever opened the room, so **keep that page open**. It may be in the background. If you reload it, the room opens again and friends come back by themselves, but the match that was on is lost. If you close it, the room is gone. Friends can reload or lose their connection: the computer drives for them until they are back.

How it connects: the browsers find each other through the server of the leaderboards. If it does not answer, they use free public message brokers ([EMQX](https://www.emqx.com/en/mqtt/public-mqtt5-broker), [HiveMQ](https://www.hivemq.com/mqtt/public-mqtt-broker/) and [Mosquitto](https://test.mosquitto.org/)). What passes there is encrypted, and it is only the handshake. After it the browsers talk directly, so players learn each other's internet address. If their networks do not allow that, the server passes the match on, still encrypted and with fewer pictures a second.

- **"These two networks do not let your browsers connect."** Some school, company and mobile networks allow no direct connections, and the server cannot pass on this match either, for example because the free allowance of the day is used up. Try another network, such as a phone's hotspot, or use `npm run friends` below, which goes through a tunnel instead.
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

**Empty places** lets the computer play where nobody sits. You drive your own robot from the Robots page, with the usual keys and cameras. It has to be legal. Matches always run at normal speed, and nobody can pause or reset them. If somebody's connection drops, the computer drives their robot until they are back. Reloading the page brings you back, and so does opening the room's link again after you closed it. Afterwards you can ask for a rematch.

**Join the queue** is for playing whoever is there. You see your place in it. When enough people wait, a match forms and everybody has 25 seconds to press **Ready**. With **Empty places** set, the computer fills the gaps after 10 seconds.

**Start with autonomous** gives the match a 15-second autonomous period with the usual bonus and win point. In the queue, a match has it when everybody in it chose it. In a private room anybody can switch it, and then all press Ready again. Before you press Ready, choose what your robot does: the computer drives it (at the level that fills empty places, or medium), it runs the routine selected on the Routines page, or it stands still. Routines are written for red and turned by themselves when you play blue. Other players never receive your routine. It has to start on your own side of the Autonomous Line, clear of the goals and of your partner's start.

A friend's browser keeps robots and routines for one address only, and the tunnel's address is new every time. Friends who build their own robot should save it with **Backup** under Settings on the Set up page and load it again next time.

To try it alone, open the page in two windows after `npm start`. Nobody else can connect then.

### If something does not work

- **The link does not open.** A new tunnel address can take some seconds to become known. If the tunnel closes, `npm run friends` opens another and prints a new link.
- **Port 5180 is already in use.** The simulator is still open in another Terminal window. Stop it there first.
- **In the same network nothing opens.** Allow Node if macOS asks about incoming connections. Some school and guest networks keep devices apart, and then only the tunnel works.
- **It feels slow.** The page shows the delay under the field. Your own robot is drawn where it will be when your keys arrive, so driving answers at once. The lift, the claw and the other robots still come with the delay, and after a collision your robot may be put right by a few centimetres.

### The server

Profiles, leaderboards and matchmaking run on the free plan of Cloudflare Workers, from the folder `cloud`. If the free allowance of a day is used up, these parts stop until midnight UTC. Everything else goes on.

```
npx --prefix cloud wrangler login    # once: sign in to your free Cloudflare account
npm run go-cloud                     # put the server online, and later update it
npm run cloud-admin                  # what players reported; can also delete scores and block players
```

The address of the server is in `src/net/cloud.ts`. The database number and the admin key stay in `.cache/cloud/server.json`, which git ignores.

### Other ways to connect

- **Only your own network:** `npm run host` prints addresses such as `http://192.168.1.20:5190`.
- **Tailscale**, a private network between your computers: steadier and not open to strangers, but every player installs it and needs an account. The [Personal plan](https://tailscale.com/pricing) is free for up to 6 users and for non-commercial use. The host invites the others or [shares the computer](https://tailscale.com/kb/1084/sharing), runs `npm run host` and sends the address that starts with `100.`
- **A tunnel you start yourself:** point it at `http://127.0.0.1:5190` and run `npm run host:internet its-address.example.com`.

Cloudflare means quick tunnels for testing, without a promise that they stay up, and limits them to 200 requests at a time ([terms and limits](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)). All traffic passes through Cloudflare. Terms checked in December 2026.

### What the others can reach

Only the finished page and the match connection, on port 5190. The part that builds and runs PROS code, your project files and the Code page stay on port 5180, which only answers this computer. **Never point a tunnel at port 5180.** Every message is checked, and connections, rooms and message rates are limited. Over the internet nobody gets in without the secret in the link, which is new every time. `npm run host` only answers private network addresses. Traffic in your own network is not encrypted, so host in networks you trust.

## Building your robot

- **Drive**: X, mecanum, 4, 6 or 8 wheel tank, H, three-wheel, X with power wheels, or your own. Set the place, angle, size and type (omni, traction, mecanum) of every wheel. Gear ratios can be typed as teeth, such as `36:60`.
- **Motors**: port, direction, cartridge or 5.5 W motor, and gear ratio. The totals are checked against the 55 W drivetrain and 88 W robot limits.
- **Lift**: elevator, cascade with 2 or 3 stages, single arm, four-bar, six-bar, double reverse four-bar, or none.
- **Scoring**: a claw, intakes, a conveyor and more, in any combination. See [Scoring mechanisms](#scoring-mechanisms).
- **Sensors**: inertial, rotation, distance, optical, GPS, Vision, AI Vision, shaft encoder, potentiometer, limit or bumper switch, line tracker, ultrasonic, gyro and accelerometer, on the Brain or a 3-Wire Expander. Your code reads them through the normal PROS classes, and the Sensors page shows live readings.

### Robots after real ones

These robots follow well-known teams' robots of the Override season as they were in late November and December 2026, as far as the teams explain them in the linked videos. They are in the list "Your robot" and on the Robots page under Scoring.

| Robot | Published | Left out or guessed |
|---|---|---|
| [1698Z No Way](https://www.youtube.com/watch?v=ryB-CF9n6EE) | 55 W drive at 360 rpm, four-stage cascade with 27.5 W, piston claw, 5.5 W toggle roller | Spool size |
| [11111Y Astraea](https://www.youtube.com/watch?v=b1yvUAwLD_c) | First in the world in Skills in December. Chain lift with an arm that scores backwards. Drive, lift and claw power are from a 3D model of such a robot | The claw turns on a wrist instead of an arm. A roller instead of air for the toggles. Shape and speed of the 5.5 W floor intake |
| [16610A Snacky Cakes](https://www.youtube.com/watch?v=K_NoWom_n2s) | Rebuilt for LAUNCH with an intake that turns pieces the right way up. All omni wheels and an elevator on its first version | How the intake sorts and turns, its speed, and the drive power and speed |
| [11101B Getting There](https://www.youtube.com/watch?v=tt4QGpO8HrA) | 55 W drive at 450 rpm, cascade lift, flex wheel claw that opens through a ratchet, toggle roller, match loader aligner | The small motors do not help the lift. Shape of the aligner |
| [10102Z Hard Drive](https://www.youtube.com/watch?v=1C6MG2HQI-w) | WPI champion. 360 rpm drive, three-stage cascade, light plastic claw, toggle roller, match loader aligner on the lift | A wrist instead of the four-bar on top. Drive power, wheel size, shape of the aligner |
| [8501A Bullet](https://www.youtube.com/watch?v=R37Ukuwezzw) | 55 W drive at 450 rpm on 3.25 in wheels, double reverse four-bar, 11 W toggle roller at 50 rpm, piston claw, goal aligner in front | The toggle roller turns at 200 rpm, because it is thinner here. No toggle clamp. Lift gearing, shape of the aligner |
| [76058A Why nOt](https://www.youtube.com/watch?v=ERuKDSdK45I) | 44 W drive at 450 rpm, 12.5 in wide, 33 W cascade, ratchet claw, powered toggle roller | No sled |
| [2498B bummer.](https://www.youtube.com/watch?v=HBnBbtAAHuM) | 55 W drive at 450 rpm on omni wheels, 18 lb, piston claw that tips, double reverse four-bar | A toggle roller added, and the claw does not tip. Shape of the 5.5 W floor intake, lift gearing |
| [474G Paragon](https://www.youtube.com/watch?v=-Ncm_hpZcfY) | Cascade, a claw that swings over on gears, 5.5 W toggle roller | Two small motors on the floor intake instead of three. Drive power and speed, lift gearing |
| [23851C](https://www.youtube.com/watch?v=wrFuxT-sjpo) | 55 W drive at 360 rpm on 3.25 in wheels, cascade with 22 W, 5.5 W claw | A toggle roller instead of an indexer. The lift never gets its extra 11 W |

Sizes, weights, arm lengths and the places of parts are estimates for all of them. They are not copies, and the teams have not checked them. Computer players can drive all of them.

### Scoring mechanisms

Open the Robots page and choose Scoring. Start from a ready-made robot, or add parts one at a time. The built-in claw, wrist and toggle roller can be changed or removed.

| Part | What it does |
|---|---|
| Side roller intake | Two upright rollers pull in a standing piece and hold it |
| Top and bottom roller intake | Two level rollers pull in a lying piece, or a standing one from above when turned down |
| Floor intake | A roller at the back pulls in a pin or cup that stands or lies on the floor, carries it through under the robot, stands it up and hands it to the lowered claw. It can sort: own colour or yellow up, solid or clear end of a cup up |
| Conveyor | Two belts close on a standing piece, carry it up and forward, and release it over a goal |
| Fork | Two fixed tines lift a piece by its rim. It needs a lift |
| Claw | Two pads close on a piece |
| Flipper | A clamp that turns a pin or cup upside down |
| Pusher and wing | Plates that push or sweep pieces without holding them |
| Toggle roller | Turns a toggle by one face for each press |
| Passive toggle bar | A rubber-covered bar without a motor. Drive into the wall at half speed or more and back off, and the toggle turns by one face |
| V goal aligner | Two arms in a V. The goal slides to the middle and the robot stops with the claw above it |
| Curved goal aligner | A curved plate round the goal. The robot can arrive at an angle and turn while it stays centred |
| Standoff goal aligner | Two standoffs that the goal rests between. Small, but the robot has to be less than 2 in off |
| Flat goal stop | A bar that sets the distance to the goal, not the side |
| Match loader aligner | Two plates high up that the match loader slides between. It sits on the lift if there is one |

- **Placing**: mount a part on the chassis or the lift, on any side. Type its position and size, or drag it on the plan.
- **Power**: choose the motor ports, gear ratio and piston ports. Motors count towards the 88 W limit.
- **Problems**: a list says what does not fit or is not legal, such as two parts in one place or a robot over 18 in. Nothing is changed for you.
- **Driving**: each part has its own buttons, shown on the field and under Controls. Gripping parts close by themselves on a piece, and intakes stop once loaded. Neither takes back a piece you just released.
- **Routines**: every part adds its own steps, and exported code declares its motors and pistons.
- **PROS code**: a part answers to the motor and piston ports you gave it, like the rest of the robot.

The built-in claw comes in four types. They differ in how they move and hold, not only in looks:

| Claw type | Closed by | Opened by | Good to know |
|---|---|---|---|
| Piston | Air | Air | Quick and strong. Every move uses air |
| Piston and rubber bands | Rubber bands | Air | Half the air, and it still holds with an empty tank |
| Motor | Motor | Motor | Can stop part way. The motor has to keep pushing to hold a piece, and warms up |
| Ratchet | Rubber bands | Motor, through a ratchet | The motor slips in the other direction, so it rests while a piece is held. It works to keep the claw open. Bands that are too strong for the motor keep the claw shut, and the Robots page warns about that |

Side rollers can open through a ratchet too: turning them inward pulls a piece in, and turning them outward moves the two sides apart. That is the flex wheel claw of 11101B. How strong the bands are and how the ratchets are geared are estimates.

Computer players score with any claw, flipper, side rollers, fork or turn-down intake that sits at the front of the lift. They do best with a claw, flipper or side rollers; the fork and the turn-down intake miss more often. With other robots, such as a conveyor, they only turn toggles. From Medium up they use a floor intake to fetch pieces that lie on their side.

## How accurate is it?

[docs/realism.md](docs/realism.md) compares speeds, stopping, currents and falling pieces with real numbers, and `tests/realism.test.ts` checks them.

From the official field CAD and manual v2.2: field, goal, pin, cup, toggle and loader shapes, start positions, toggle colours, scoring, bonus and win point rules.

Robot parts are drawn from VEX's CAD, thinned to load fast. Omni rollers are redrawn as true arcs at their CAD size. The 5.5 W motor, flex wheels, camera-type sensors and bearing screws are modelled by hand from pictures or typical sizes.

From published V5 motor data: torque, speed, 2.5 A current limit and heat limits. Battery sag, wheel slip and weight transfer are simulated.

Each game has its own field and object numbers: pins, cups and toggles in Override, blocks in Push Back, rings and mobile goals in High Stakes.

**Estimated, so measure them on your own robot and field.** They are under Tuning and Lift on the Robots page, most with a way to measure them:

- pin and cup weight (CAD volume times typical plastic density)
- friction of plastic, tiles, wheels and claw pads, and toggle stiffness
- robot weight, balance point, gear losses, claw force
- sensor drift and noise, camera angles and light levels

The ready-made robots are described under [Robots after real ones](#robots-after-real-ones). A six-bar is simulated as a longer four-bar with the same path.

Scoring mechanisms move pieces only by contact, friction and motor torque. Three things are simplified: a belt is a row of close rollers, compressed air never runs out, and a robot's own parts do not collide with each other. The grip of the rubber and the stiffness of sprung arms are estimates.

The biggest gain in accuracy comes from matching four things to the real robot: weight, wheel grip, rolling drag and top speed.

**Processing time.** Your code runs on this Mac but is charged the time a Brain would need: the instructions it executes, times 3.0 Brain instructions for each Mac one, times 2.2 cycles, at 667 MHz. The 3.0 was measured by running the drift MPC's solver, built with the real PROS toolchain, in an ARM emulator. The 2.2 cycles is a typical figure for this processor, not a measurement. `pros::micros()` includes this time, motors get their commands only after it has passed, and a loop that needs more than its period runs late. Time your loop on a real Brain before relying on the last few percent.

## Drift MPC example

`examples/drift-mpc` is a PROS project that drifts a tank along a curved path, on omni wheels alone or with traction wheels in the middle or on one axle. On the Code page choose it, press **Set up robot, start and floor**, then **Run autonomous**. Its own README covers wiring and tuning. The **Drift** step on the Routines page plans and drives with the same controller, on any such tank with a sideways tracking wheel, and **Export code** writes the matching C++. **Clear floor** on the Set up page removes goals, pins and cups for path tests of your own.

**The routines named below** are the author's own. The page does not contain, offer or set them up. They are in `examples/author-routines.json`: press **Import** on the Routines page and choose that file, then pick a robot that fits. The tests set them up through `tests/author.ts`, where the robots they were made for are named too.

**Autonomous Win Point (AWP).** During autonomous, a list at the top right of the field shows what your alliance still needs: six pin halves that score for you, two goals with at least two of them, no robot touching the wall when time runs out and no broken rule. When autonomous ends it says whether you earned the AWP or what was missing, and so do the scoreboard and the result card. The Routines page shows it for a routine too, when the mode is a head-to-head match.

**Swings.** The method **Swing, a free drift (MPC)** of a path step drifts from one pose to another with the nose free: the robot backs off, spins while it slides and comes in nose first. The planner looks for the shortest time the motors and the rollers allow, and the drift MPC follows the plan from the robot's own sensors. The routine **Drift tank, both quadrants** is built from swings and makes 60 points and the Autonomous Win Point. **Use the drift tank** above its steps gives you the robot for it, with a tracking wheel each way and four distance sensors that look at the walls. Swings run in the simulator only: exported code has the path as a table and as a chain of points, but not the controller for it.

**The 100-point pair.** The routines **Drift pair, west robot** and **Drift pair, south robot** run at the same time on two robots of one alliance and make 50 points each: a toggle, the preload and three pins with their cups. Expect about 90 points on average when the robots are placed up to half an inch and 1.5° off, with all 100 in about two of five runs; the rest mostly miss one or two pins. The routines are for the **Compact drift tank**, 10 by 12 in, whose claw has a motor. A motor claw can open part of the way, which a claw step sets with **between the pads**; a piston claw only opens fully.

**The skills run.** The routine **Skills run, one minute** is for Autonomous Coding Skills. Its robot, the **Skills X-drive** (9.5 by 12 in, 88 W), turns three toggles, puts 18 pins on six goals and ends in the midfield. Over 100 runs with the robot placed up to half an inch and 1.5° off, on random starts that were not used for tuning, it made 183 points on average, all 188 in 89 runs and 40 in the worst, without a broken rule. The best real autonomous run in VEX's standings on 25 December 2026 was 163. This is a simulator, so the two do not compare directly: a real robot has wear, flex and uneven pieces that are not modelled here. In Autonomous Skills the drive team fills a loader that the routine uses again one second after it is empty.

**The skills run for a drift tank.** The routine **Drift skills run, one minute** is for the **Skills drift tank** (10 by 12 in, tank drive on omni wheels). It turns two toggles, puts 16 pins on four goals and ends in the midfield. Over 60 runs with the robot placed up to half an inch and 1.5° off, on random starts that were not used for tuning, it made 154.5 points on average and all 168 in 44 runs, without a broken rule. It is less steady than the X-drive: 11 of the 60 runs stayed below 150, the worst made 28, and 4 ran out of time before the last step. Most of these lost points when a pin tipped off a goal or a pickup missed, because later steps rely on the earlier ones. The routine is tuned for this robot; a step you move is planned anew and may need tuning again.

## Limits

- In online matches, robots run routines and the built-in controls, not PROS code. Shapes imported in earlier versions are not shown to others and do not collide there. The robot's sensors come along, so routines can use them: up to 20, of which 2 cameras, all with the standard error sizes.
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
npm test --prefix cloud   # tests of the server
node tools/helpers.mjs <work folder> <task.md>...   # free OpenCode agents, each in its own copy; read changes.diff before taking anything over
```

`src/core` is the physics, rules and routines. `runtime` is the simulated PROS kernel. `server` builds and runs robot code. `src/games` has the other games: `game.ts` is what a game has to bring along, and each game is one folder. `src/worker` runs matches, and `src/ui` is the page. `server/play` is multiplayer: `lobby.ts` has the queue and rooms, `field.worker.ts` runs one match on its own thread, `check.ts` checks every message, `site.ts` is all that other computers can reach, and `tunnel.ts` runs the free tunnel. `src/net/lead.ts` draws your own robot ahead of the delay. On the web address the same lobby, checks and match run in workers of the page (`src/net/house.worker.ts`, `field.worker.ts`), `meet.ts` is the handshake, `peer.ts` the direct connection, and `hear.ts` checks what the host's page says. The main server only accepts requests from its own page on this computer, because it compiles and runs code.

Surfaces, reflections and the shade under things are made in code (`src/ui/look.ts`), without any picture files from elsewhere. Match, Settings sets the picture quality: Automatic makes the picture simpler by itself when frames come late.

Sounds are made in code as well: `sound-bank.ts` has the samples, `sound-ear.ts` works out what a match gives to hear, `match-sound.ts` plays it, and `sound.ts` has the volume and the small sounds of the page (all in `src/ui`). `src/worker/taps.ts` reports real contacts and valves without changing the physics. `tests/sound.test.ts` checks samples, timing and that listening changes nothing.

To rebuild the models from a new field CAD file, use `tools/export_cad.py`, then `tools/export_layout.py`. `node tools/thin_field.mjs` then takes out triangles that cannot be seen, moving surfaces by about 0.1 mm at the pieces and goals and 0.25 mm at the wall. The High Stakes field comes from `tools/export_highstakes.py`, the Push Back field from `tools/export_pushback.py`.
