#include "api.h"
#include "lemlib.hpp"
void initialize() {}
void disabled() {}
void competition_initialize() {}
void opcontrol() {}
void autonomous() { lemlib::not_here(); while (true) pros::delay(20); }