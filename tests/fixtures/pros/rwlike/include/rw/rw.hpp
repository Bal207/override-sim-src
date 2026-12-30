// Stands in for RW-Template: the project ships the library compiled for the Brain plus the source for its own simulator in sim/rw.
#pragma once
namespace rw {
void setPose(double x, double y, double h);
void waitForMotion();
double getHeading();
}