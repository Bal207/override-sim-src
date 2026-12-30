#include "lemlib.hpp"
namespace lemlib {
static float h = 0;
void calibrate() { h = 0; }
void moveToPose(float x, float y, float heading, int ms) { h = heading; (void) x; (void) y; (void) ms; }
float getHeading() { return h; }
}