#include "api.h"
#include "EZ-Template/drive.hpp"
#include <cstdio>
ez::Drive chassis;
void initialize() {}
void disabled() {}
void competition_initialize() {}
void opcontrol() {}
void autonomous() { chassis.odom_xyt_set(0, 0, 90); chassis.pid_turn_set(180, 90); chassis.pid_wait(); printf("x %f\n", chassis.odom_x_get()); while (true) pros::delay(20); }