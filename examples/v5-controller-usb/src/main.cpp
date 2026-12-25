// Prints the state of the controller over USB, for Override Sim to read. Moves nothing.
// One line per 20 ms:  $V5C,<count>,<left x>,<left y>,<right x>,<right y>,<buttons in hex>*<checksum in hex>
#include "main.h"

#include <cstdio>

namespace {
struct Button {
  pros::controller_digital_e_t id;
  int bit;
};
constexpr Button buttons[] = {
    {pros::E_CONTROLLER_DIGITAL_L1, 1},     {pros::E_CONTROLLER_DIGITAL_L2, 2},     {pros::E_CONTROLLER_DIGITAL_R1, 4},
    {pros::E_CONTROLLER_DIGITAL_R2, 8},     {pros::E_CONTROLLER_DIGITAL_UP, 16},    {pros::E_CONTROLLER_DIGITAL_DOWN, 32},
    {pros::E_CONTROLLER_DIGITAL_LEFT, 64},  {pros::E_CONTROLLER_DIGITAL_RIGHT, 128}, {pros::E_CONTROLLER_DIGITAL_X, 256},
    {pros::E_CONTROLLER_DIGITAL_B, 512},    {pros::E_CONTROLLER_DIGITAL_Y, 1024},   {pros::E_CONTROLLER_DIGITAL_A, 2048},
};

void send(pros::Controller& master, int count) {
  int down = 0;
  for (const Button& b : buttons)
    if (master.get_digital(b.id) == 1) down |= b.bit;

  char text[64];
  const int n = std::snprintf(text, sizeof text, "V5C,%d,%d,%d,%d,%d,%X", count, static_cast<int>(master.get_analog(pros::E_CONTROLLER_ANALOG_LEFT_X)),
                              static_cast<int>(master.get_analog(pros::E_CONTROLLER_ANALOG_LEFT_Y)), static_cast<int>(master.get_analog(pros::E_CONTROLLER_ANALOG_RIGHT_X)),
                              static_cast<int>(master.get_analog(pros::E_CONTROLLER_ANALOG_RIGHT_Y)), down);
  unsigned char sum = 0;
  for (int i = 0; i < n; i++) sum ^= static_cast<unsigned char>(text[i]);
  std::printf("$%s*%02X\n", text, sum);
  std::fflush(stdout);
}
}  // namespace

void initialize() {}
void disabled() {}
void competition_initialize() {}
void autonomous() {}

void opcontrol() {
  pros::Controller master(pros::E_CONTROLLER_MASTER);
  for (int count = 0;; count = (count + 1) % 1000) {
    // Without a controller nothing is sent, and the page then centres the sticks by itself.
    const bool here = master.is_connected() == 1;
    if (here) send(master, count);
    if (count % 25 == 0) pros::screen::print(pros::E_TEXT_MEDIUM, 1, "Controller to Override Sim: %s", here ? "connected    " : "no controller");
    pros::delay(20);
  }
}
