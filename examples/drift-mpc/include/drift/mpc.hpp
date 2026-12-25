#pragma once
#include "drift/path.hpp"

namespace drift {

// Position and heading on the field; speeds in the robot's own frame. `v` is the slide, positive to the left.
struct State { float x, y, heading, u, v, w; };
// Push of each side at the ground, newtons.
struct Push { float left, right; };

struct Weights {
  float across = 260.f;   // distance from the path, per m^2
  float acrossTread = 600.f;  // the same for a robot with traction wheels
  float along = 60.f;     // ahead of or behind the reference
  float heading = 5.f;    // nose away from the planned drift angle, per rad^2
  float spin = 0.25f;     // yaw rate away from the planned one, keeps the rotation calm
  float slide = 0.f;      // sideways speed. Raise it to drift less
  float effort = 0.10f;   // push, as a share of full push
  float change = 1.f;   // push away from the last plan, keeps the motors smooth
  float terminal = 5.f;   // last step counts this many times
};

// Nonlinear model predictive controller for a tank drive on omni wheels, with or without traction wheels among them.
// Control-limited iLQR, run for a fixed number of iterations from the last solution.
// No heap, no doubles, no unbounded loops: every solve costs about the same.
class DriftMpc {
 public:
  static constexpr int kHorizon = 24;
  static constexpr float kDt = 0.04f;  // 24 steps look 0.96 s ahead
  static constexpr int kIterations = 2;

  DriftMpc(const RobotModel& robot, const Weights& weights) : robot_(robot), weights_(weights) {}


  void reset();
  // Plans from `now` along the path, `s` metres in. `period` is the time since the last solve.
  Push solve(const State& now, const DriftPath& path, float s, float period);

  // Accelerations the model cannot explain, found by the estimator. They keep the plan honest when friction is off.
  void setDisturbance(float du, float dv, float dw) { du_ = du; dv_ = dv; dw_ = dw; }
  State step(const State& x, const Push& p, float dt) const;
  // Voltage that makes the motors push this hard at the present wheel speed.
  float volts(float push, float wheelSpeed) const;
  float cost() const { return cost_; }
  // Where the plan has the robot after k steps.
  const State& planned(int k) const { return x_[k]; }

 private:
  static constexpr int N = kHorizon;
  struct Limits { float low, high; };
  struct Target { float x, y, c, s, heading, spin; };  // c, s: direction of the path

  float across() const { return robot_.treadGrip > 0 ? weights_.acrossTread : weights_.across; }
  float softness() const;
  Limits limits(float wheelSpeed) const;
  void derivative(const State& x, const Push& p, State& d) const;
  void linearize(const State& x, const Push& p, float a[6][6], float b[6][2]) const;
  float stageCost(int k, const State& x, const Push& p) const;
  float rollout(const State& start);
  float tryStep(float alpha);
  void backward();

  const RobotModel& robot_;
  Weights weights_;
  float du_ = 0, dv_ = 0, dw_ = 0, cost_ = 0;
  Target target_[N + 1];
  State x_[N + 1], xNew_[N + 1];
  Push u_[N], uNew_[N], uOld_[N], ff_[N];
  float gain_[N][2][6];
};

}  // namespace drift
