#include "rw/rw.hpp"
namespace rw {
static double h = 0;
void setPose(double x, double y, double hh) { h = hh; (void) x; (void) y; }
void waitForMotion() {}
double getHeading() { return h; }
}