// A stand-in for a community library laid out like LemLib: its own include folder, its own source folder, its own namespace.
#pragma once
namespace lemlib {
struct Pose { float x, y, theta; };
void calibrate();
void moveToPose(float x, float y, float heading, int ms);
float getHeading();
}