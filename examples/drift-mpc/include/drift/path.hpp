#pragma once
#include "drift/model.hpp"

namespace drift {

struct Waypoint { float x, y; };  // inches on the field

struct PathLimits {
  float maxSpeed = 55.f;   // in/s
  float maxAccel = 110.f;  // in/s^2 along the path
  float cornering = 80.f;  // in/s^2 across it. Rollers alone hold about 15; anything above that is a drift.
                           // With traction wheels 80 means all that rubber and motors can hold, 40 means half of it
  float maxSlip = 78.f;    // deg between nose and travel. Also caps cornering: 60 deg can hold about 31 in/s^2, 78 about 75
  float swing = 0.2f;      // s the nose starts turning before a corner. More is calmer
};

// One sample of the reference, in metres and radians.
struct Reference {
  float x, y;
  float tangent;    // direction of travel, unwrapped
  float slip;       // drift angle to hold here. Positive turns the nose left
  float speed;
  float turn;       // heading change per metre of path, slip included
};

// A smooth curve with a speed and a drift angle at every inch. Fixed size, no heap.
class DriftPath {
 public:
  static constexpr int kMaxPoints = 480;  // 40 ft at one inch
  static constexpr int kMaxWaypoints = 32;

  // Builds the curve through the waypoints. Returns false if there are too few or it is too long.
  bool build(const Waypoint* points, int count, const RobotModel& robot, const PathLimits& limits = {});
  template <int N>
  bool build(const Waypoint (&points)[N], const RobotModel& robot, const PathLimits& limits = {}) {
    return build(points, N, robot, limits);
  }

  float step() const { return step_; }
  float length() const { return (count_ - 1) * step_; }
  Reference at(float s) const;
  // Distance along the curve nearest to a position, searching only near `from` so crossings are safe.
  float nearest(float x, float y, float from) const;

 private:
  int count_ = 0;
  float step_ = kInch;  // spacing of the samples, about an inch
  float x_[kMaxPoints], y_[kMaxPoints], tangent_[kMaxPoints], slip_[kMaxPoints], speed_[kMaxPoints], turn_[kMaxPoints];
};

}  // namespace drift
