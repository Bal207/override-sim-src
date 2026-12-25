#include "drift/chassis.hpp"

#include <algorithm>
#include <cmath>

namespace drift {
namespace {
constexpr float kDeg = kPi / 180;
}

DriftChassis::DriftChassis(pros::MotorGroup& left, pros::MotorGroup& right, pros::Imu& imu, pros::Rotation& side,
                           const RobotModel& robot, const SideWheel& wheel, const Weights& weights)
    : left_(left), right_(right), imu_(imu), side_(side), robot_(robot), wheel_(wheel), mpc_(robot_, weights) {}

void DriftChassis::calibrate(bool resetImu) {
  if (resetImu) imu_.reset(true);
  side_.set_data_rate(5);
  left_.set_brake_mode_all(pros::MotorBrake::brake);
  right_.set_brake_mode_all(pros::MotorBrake::brake);
  if (running_) return;
  running_ = true;
  // Above user code, so the 10 ms rhythm holds whatever else the program does.
  static pros::Task task([this] { loop(); }, TASK_PRIORITY_DEFAULT + 2, TASK_STACK_DEPTH_DEFAULT, "drift");
}

void DriftChassis::loop() {
  uint32_t wake = pros::millis();
  uint64_t last = pros::micros();
  while (true) {
    const uint64_t now = pros::micros();
    const float dt = std::clamp((now - last) * 1e-6f, 0.005f, 0.05f);
    last = now;
    mutex_.take();
    sense(dt);
    if (path_) {
      control(dt);
      const uint32_t took = static_cast<uint32_t>(pros::micros() - now);
      info_.solveUs = took;
      info_.worstUs = std::max(info_.worstUs, took);
      if (took > kPeriod * 1000) info_.late++;
    }
    mutex_.give();
    pros::Task::delay_until(&wake, kPeriod);
  }
}

// Encoder units are left as they are, because another library may rely on them.
float DriftChassis::degreesPerUnit(const pros::MotorGroup& g) const {
  switch (g.get_encoder_units()) {
    case pros::MotorUnits::rotations: return 360.f;
    case pros::MotorUnits::counts: return robot_.cartridge / 500.f;  // 1800 counts a turn at 100 rpm, 300 at 600
    default: return 1.f;
  }
}

// ---------------------------------------------------------------- where am I, and how fast am I sliding?
void DriftChassis::sense(float dt) {
  const float perDegree = robot_.gearing * robot_.wheelRadius * kDeg;
  auto average = [this](const std::vector<double>& v) {
    const size_t n = std::min(v.size(), static_cast<size_t>(robot_.encoders));
    float sum = 0;
    for (size_t i = 0; i < n; i++) sum += static_cast<float>(v[i]);
    return n ? sum / n : 0.f;
  };
  const float distL = average(left_.get_position_all()) * degreesPerUnit(left_) * perDegree;
  const float distR = average(right_.get_position_all()) * degreesPerUnit(right_) * perDegree;
  const float rimL = average(left_.get_actual_velocity_all()) * 6 * perDegree, rimR = average(right_.get_actual_velocity_all()) * 6 * perDegree;
  const float turned = -static_cast<float>(imu_.get_rotation()) * kDeg;
  const float slid = side_.get_position() * 0.01f * kDeg * wheel_.diameter * 0.5f * kInch;
  if (!std::isfinite(distL + distR + rimL + rimR) || !std::isfinite(turned) || !std::isfinite(slid)) return;  // a cable came loose; coast on the last estimate

  const float turn = turned - turned_, ahead = wheel_.ahead * kInch - robot_.comX;
  const float sideways = slid - slid_ - turn * ahead;  // motion of the balance point
  const float goneL = distL - distL_ + robot_.halfTrack * turn, goneR = distR - distR_ - robot_.halfTrack * turn;  // what each side says about it
  distL_ = distL;
  distR_ = distR;
  turned_ = turned;
  slid_ = slid;

  // Position: turn the measured motion by the heading halfway through it.
  const float facing = zero_ + turned + robot_.headingLag * state_.w, mid = facing - 0.5f * turn, c = std::cos(mid), s = std::sin(mid);
  // Speeds: what the model expected, pulled towards what was measured. Quieter than either alone.
  mpc_.setDisturbance(du_, dv_, dw_);
  const State guess = mpc_.step(state_, push_, dt);
  const float speedL = rimL + robot_.halfTrack * turn / dt, speedR = rimR - robot_.halfTrack * turn / dt;
  // With traction wheels the motors can spin the unloaded inner side. The side that agrees with the model counts for more.
  float trust = 0.5f;
  if (robot_.treadGrip > 0) {
    const float a = 0.0064f + (speedL - guess.u) * (speedL - guess.u), b = 0.0064f + (speedR - guess.u) * (speedR - guess.u);
    trust = b / (a + b);
  }
  const float forward = trust * goneL + (1 - trust) * goneR, wheels = trust * speedL + (1 - trust) * speedR;
  const float eu = wheels - guess.u, ev = sideways / dt - guess.v, ew = turn / dt - guess.w;
  state_ = {state_.x + forward * c - sideways * s, state_.y + forward * s + sideways * c, facing,
            guess.u + 0.5f * eu, guess.v + 0.6f * ev, guess.w + 0.6f * ew};

  // What the model keeps getting wrong becomes a steady push in its predictions: more or less roller friction
  // than assumed, a tired motor, a slope.
  if (path_) {
    const float k = 0.04f / dt;
    du_ = std::clamp(du_ + k * eu, -1.5f, 1.5f);
    dv_ = std::clamp(dv_ + k * ev, -1.5f, 1.5f);
    dw_ = std::clamp(dw_ + k * ew, -8.f, 8.f);
  }
}

// ---------------------------------------------------------------- follow the path
// From rest the robot turns on the spot to face along the path. Left to itself the planner would shuffle back and forth.
bool DriftChassis::align(float dt) {
  aligning_ += dt;
  if (aligned_ || aligning_ > 1.f || std::hypot(state_.u, state_.v) > 8 * kInch) return aligned_ = true;
  const Reference r = path_->at(0);
  const float e = std::remainder(r.tangent + r.slip - state_.heading, 2 * kPi);
  if (std::fabs(e) < 15 * kDeg) return aligned_ = true;  // the plan takes it from here
  // Static friction holds a nearly finished turn, so the push builds up while the robot stands still and fades once it moves.
  wind_ = std::fabs(state_.w) < 0.2f ? wind_ + std::copysign(25.f * dt, e) : wind_ * (1 - 8 * dt);
  const float f = robot_.yawInertia * (150 * e - 20 * state_.w) / (2 * robot_.halfTrack) + wind_, most = 0.8f * robot_.forcePerAmp() * robot_.ampLimit;
  push_.right = std::clamp(f, -most, most);
  push_.left = -push_.right;
  drive(push_, state_);
  return false;
}

void DriftChassis::control(float dt) {
  if (!align(dt)) return;
  clock_ += dt;
  s_ = std::max(s_, path_->nearest(state_.x, state_.y, s_));
  const float speed = std::hypot(state_.u, state_.v), left = path_->length() - s_;

  const Reference r = path_->at(s_);
  info_.across = ((state_.y - r.y) * std::cos(r.tangent) - (state_.x - r.x) * std::sin(r.tangent)) / kInch;
  info_.speed = speed / kInch;
  info_.slip = speed > 0.2f ? std::atan2(-state_.v, state_.u) / kDeg : 0.f;
  info_.progress = s_ / path_->length();
  info_.worstAcross = std::max(info_.worstAcross, std::fabs(info_.across));
  info_.worstSlip = std::max(info_.worstSlip, std::fabs(info_.slip));

  if ((left < 1.f * kInch && speed < 4.f * kInch) || clock_ > limit_) {
    finished_ = left < 3.f * kInch;
    path_ = nullptr;
    push_ = {0, 0};
    left_.brake();
    right_.brake();
    return;
  }
  // The new voltages reach the motors one period from now, so plan from where the robot will be by then.
  const State soon = mpc_.step(state_, push_, kPeriod * 1e-3f);
  push_ = mpc_.solve(soon, *path_, s_, dt);
  drive(push_, soon);
}

void DriftChassis::drive(const Push& p, const State& at) {
  const float spin = robot_.halfTrack * at.w;
  left_.move_voltage(static_cast<int>(1000 * mpc_.volts(p.left, at.u - spin)));
  right_.move_voltage(static_cast<int>(1000 * mpc_.volts(p.right, at.u + spin)));
}

// ---------------------------------------------------------------- interface
void DriftChassis::setPose(float x, float y, float heading) {
  mutex_.take();
  const float h = (90.f - heading) * kDeg;
  zero_ = h - turned_;
  state_ = {x * kInch + robot_.comX * std::cos(h), y * kInch + robot_.comX * std::sin(h), h, 0, 0, 0};
  mutex_.give();
}

Pose DriftChassis::getPose() {
  mutex_.take();
  const State s = state_;
  mutex_.give();
  const float h = std::fmod(90.f - s.heading / kDeg, 360.f);
  return {(s.x - robot_.comX * std::cos(s.heading)) / kInch, (s.y - robot_.comX * std::sin(s.heading)) / kInch, h < 0 ? h + 360.f : h};
}

void DriftChassis::follow(const DriftPath& path) {
  waitUntilDone();
  mutex_.take();
  mpc_.reset();
  info_ = {};
  push_ = {0, 0};
  s_ = clock_ = du_ = dv_ = dw_ = 0;
  aligned_ = false;
  aligning_ = wind_ = 0;
  limit_ = 1.5f;  // half as long again as planned, plus a second and a half
  for (float s = 0; s < path.length(); s += path.step()) limit_ += 1.5f * path.step() / std::max(0.12f, path.at(s).speed);
  finished_ = false;
  path_ = path.length() > 0 ? &path : nullptr;
  mutex_.give();
}

bool DriftChassis::isDone() {
  mutex_.take();
  const bool done = path_ == nullptr;
  mutex_.give();
  return done;
}
bool DriftChassis::waitUntilDone() {
  while (!isDone()) pros::delay(10);
  return finished_;
}
void DriftChassis::waitUntil(float inches) {
  while (!isDone() && s_ < inches * kInch) pros::delay(10);
}
void DriftChassis::cancel() {
  mutex_.take();
  if (path_) {
    path_ = nullptr;
    push_ = {0, 0};
    left_.brake();
    right_.brake();
  }
  mutex_.give();
}
Telemetry DriftChassis::telemetry() {
  mutex_.take();
  const Telemetry t = info_;
  mutex_.give();
  return t;
}

void DriftChassis::arcade(float throttle, float turn) {
  left_.move(static_cast<int>(std::clamp(throttle + turn, -127.f, 127.f)));
  right_.move(static_cast<int>(std::clamp(throttle - turn, -127.f, 127.f)));
}

float DriftChassis::characterize() {
  for (int i = 0; i < 70; i++) {
    arcade(60, 0);
    pros::delay(10);
  }
  mutex_.take();
  const float goal = state_.heading - 90 * kDeg;
  mutex_.give();
  const float most = robot_.forcePerAmp() * robot_.ampLimit;
  float vStart = 0, tStart = 0, vEnd = 0, tEnd = 0;
  bool started = false;
  for (int i = 0; i < 300; i++) {
    mutex_.take();
    const State s = state_;
    const float e = goal - s.heading;
    // Equal and opposite pushes turn the robot without braking it. Once it is sideways, the wheels stop what is left of
    // the forward speed and hold the heading, so only the rollers slow the slide.
    const float turn = robot_.yawInertia * (90 * e - 17 * s.w) / (2 * robot_.halfTrack);
    const float stop = std::fabs(e) < 15 * kDeg ? -4 * robot_.mass * s.u : 0;
    push_ = {std::clamp(stop - turn, -most, most), std::clamp(stop + turn, -most, most)};
    drive(push_, s);
    mutex_.give();

    const bool sliding = std::fabs(e) < 6 * kDeg && std::fabs(s.w) < 0.4f && std::fabs(s.v) > 0.12f;
    if (sliding && !started) {
      started = true;
      vStart = std::fabs(s.v);
      tStart = i * 0.01f;
    }
    if (sliding) {
      vEnd = std::fabs(s.v);
      tEnd = i * 0.01f;
    }
    if (std::fabs(e) < 15 * kDeg && std::fabs(s.v) < 0.1f) break;
    pros::delay(10);
  }
  mutex_.take();
  push_ = {0, 0};
  mutex_.give();
  arcade(0, 0);
  return tEnd - tStart > 0.1f ? (vStart - vEnd) / (tEnd - tStart) / kGravity : 0.f;
}

}  // namespace drift
