#include "api.h"
#include "lemlib.hpp"
#include <cstdio>
void initialize() { lemlib::calibrate(); }
void disabled() {}
void competition_initialize() {}
void opcontrol() {}
void autonomous() { lemlib::moveToPose(10, 20, 90, 1000); printf("heading %f\n", (double) lemlib::getHeading()); while (true) pros::delay(20); }