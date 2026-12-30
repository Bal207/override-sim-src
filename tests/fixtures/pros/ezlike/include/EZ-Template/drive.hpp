// Stands in for EZ-Template's real headers: it includes <bits/stdc++.h>, which Apple's clang lacks, and keeps its code in namespace ez.
#pragma once
#include <bits/stdc++.h>
namespace ez {
class Drive {
 public:
  void odom_xyt_set(double x, double y, double t);
  void pid_turn_set(double deg, int spd);
  void pid_wait();
  double odom_x_get();

 private:
  double px = 0, py = 0, th = 0, deg = 0;
  int spd = 127;
};
}