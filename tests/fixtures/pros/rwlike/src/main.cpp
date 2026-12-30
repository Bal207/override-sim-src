#include "api.h"
#include "rw/rw.hpp"
#include <cstdio>
void initialize() {}
void disabled() {}
void competition_initialize() {}
void opcontrol() {}
void autonomous() { rw::setPose(0, 0, 90); rw::waitForMotion(); printf("h %f\n", rw::getHeading()); while (true) pros::delay(20); }