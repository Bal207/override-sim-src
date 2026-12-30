#include "EZ-Template/drive.hpp"
namespace ez {
void Drive::odom_xyt_set(double x, double y, double t) { px = x; py = y; th = t; }
void Drive::pid_turn_set(double d, int s) { deg = d; spd = s; }
void Drive::pid_wait() {}
double Drive::odom_x_get() { return px; }
}