# V5 controller through a Brain

Only needed when the direct way does not work. Try that first: switch the controller **off**, plug it into the computer with a USB cable and press any button except Power. Override Sim then sees it as a gamepad.

This program runs on a V5 Brain, reads the controller that is paired with it, and prints its sticks and buttons over USB 50 times a second. It moves no motors.

**Not tried on a real Brain.** The code was checked against the PROS 4 headers, and its output format against the page.

1. Make a PROS 4 project: `pros conductor new-project controller-usb`
2. Replace its `src/main.cpp` with the one from this folder.
3. Plug the Brain into the computer and run `pros mu`. Use a free program slot if you want to keep the program that is on the Brain: `pros mu --slot 8`
4. Start the program on the Brain. Close VEXcode and any `pros terminal`, because only one program can read the port.
5. In Override Sim, in Chrome or Edge: **Match**, **Controls**, **Change controls**, **V5 controller**, **Connect through a V5 Brain instead**. The Brain shows up as two ports. If nothing arrives after a few seconds, disconnect and choose the other one.

The page only reads. A line looks like this, with sticks from -127 to 127:

```
$V5C,<count>,<left x>,<left y>,<right x>,<right y>,<buttons in hex>*<checksum in hex>
```

Button bits: L1 1, L2 2, R1 4, R2 8, up 16, down 32, left 64, right 128, X 256, B 512, Y 1024, A 2048. The checksum is every character between `$` and `*`, XORed. Lines with a wrong one are ignored, and after 0.3 s without a good line the sticks read as centred.
