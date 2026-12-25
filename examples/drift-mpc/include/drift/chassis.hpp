#pragma once
#include "drift/mpc.hpp"
#include "main.h"

namespace drift {

struct Pose { float x, y, heading; };  // inches, compass degrees (0 = +y, clockwise)

// The sideways tracking wheel. Drive encoders cannot see a slide, so the controller needs this one.
struct SideWheel {
  float diameter = 2.f;  // in
  float ahead = 0.f;     // in from the wheelbase centre, forward positive
};

struct Telemetry {
  float across = 0;                    // in from the path, left positive
  float speed = 0, slip = 0;           // in/s and deg between nose and travel
  float progress = 0;                  // 0 to 1
  uint32_t solveUs = 0, worstUs = 0;   // time the controller took
  uint32_t late = 0;                   // loops that missed their 10 ms slot
  float worstAcross = 0, worstSlip = 0;
};

// Drives a tank on omni wheels, with or without traction wheels among them, along a DriftPath, sliding where the corners ask for it.
class DriftChassis {
 public:
  // A positive angle of `side` must mean the robot moved left. Reverse the sensor if it does not.
  DriftChassis(pros::MotorGroup& left, pros::MotorGroup& right, pros::Imu& imu, pros::Rotation& side,
               const RobotModel& robot = {}, const SideWheel& wheel = {}, const Weights& weights = {});

  // Call in initialize(); starts the control task. Pass false when another library has already reset the inertial sensor.
  void calibrate(bool resetImu = true);
  void setPose(float x, float y, float heading);
  Pose getPose();

  // Starts following and returns at once. The path must stay alive until it is done.
  void follow(const DriftPath& path);
  // True when the path was finished, false when it ran out of time or was cancelled.
  bool waitUntilDone();
  void waitUntil(float inches);
  void cancel();
  bool isDone();

  void arcade(float throttle, float turn);  // -127 to 127, for driver control
  Telemetry telemetry();

  // Speeds up, spins a quarter turn and slides sideways to a stop. Returns RobotModel::rollerDrag for this floor.
  // Needs about 5 ft of clear floor ahead. Only for omni wheels: with traction wheels it returns 0.
  float characterize();

 private:
  static constexpr uint32_t kPeriod = 10;  // ms, the rate motors and sensors update at
  void loop();
  void sense(float dt);
  float degreesPerUnit(const pros::MotorGroup& g) const;
  void control(float dt);
  bool align(float dt);
  void drive(const Push& p, const State& at);

  pros::MotorGroup &left_, &right_;
  pros::Imu& imu_;
  pros::Rotation& side_;
  RobotModel robot_;
  SideWheel wheel_;
  DriftMpc mpc_;
  pros::Mutex mutex_;

  State state_{};  // at the balance point
  Push push_{};    // what the motors were last told to do
  float distL_ = 0, distR_ = 0, turned_ = 0, slid_ = 0, zero_ = 0, du_ = 0, dv_ = 0, dw_ = 0;
  const DriftPath* path_ = nullptr;
  bool aligned_ = false, finished_ = false, running_ = false;
  float s_ = 0, clock_ = 0, limit_ = 0, aligning_ = 0, wind_ = 0;
  Telemetry info_;
};

}  // namespace drift
