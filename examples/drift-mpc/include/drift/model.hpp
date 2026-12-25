#pragma once
// What the controller knows about the robot. SI units and radians throughout:
// x forward, y left, angles counter-clockwise. Measure these on your own robot.

namespace drift {

constexpr float kGravity = 9.81f;
constexpr float kInch = 0.0254f;
constexpr float kPi = 3.14159265f;

struct RobotModel {
  // --- body ---
  float mass = 6.8f;          // kg, with battery
  float yawInertia = 0.132f;  // kg m^2 about the balance point
  float comX = 0.0036f;       // balance point ahead of the wheelbase centre, m
  // --- wheels ---
  float wheelRadius = 0.041275f;  // 3.25 in omni
  float halfTrack = 0.13716f;     // centre line to wheel, m
  float halfBase = 0.1143f;       // wheelbase centre to each axle, m
  float rollerDrag = 0.05f;       // sideways roller friction / weight. characterize() measures it
  float rollingDrag = 0.025f;     // forward rolling resistance / weight
  float tyreGrip = 0.9f;          // peak forward grip of the omni wheels / weight of the whole robot
  // Traction wheels. Leave these at 0 if every wheel is an omni. With n of them among N wheels, each value of
  // grip / weight above and here is the wheel's own grip times its share of the wheels: rollerDrag and tyreGrip
  // times (N - n) / N, treadGrip = rubber grip (about 1.05 on clean tiles) times n / N.
  float treadGrip = 0.f;    // grip of the rubber in any direction / weight
  float treadFront = 0.f;   // foremost and rearmost traction axle, m ahead of the wheelbase centre
  float treadBack = 0.f;
  float headingLag = 0.f;   // s the inertial sensor trails the encoders. 0.01 in Override Sim
  float spinMass = 0.8f;          // drivetrain inertia felt at the ground, kg (both sides together)
  // --- drive, per side ---
  float motors = 2.f;       // 11 W motors on each side. A 5.5 W motor geared to the same wheel speed counts as half
  int encoders = 2;         // how many motors, from the first of each group, have the cartridge and gearing below
  float cartridge = 600.f;  // rpm
  float gearing = 0.6f;     // wheel turns per motor turn
  float efficiency = 0.9f;
  // --- V5 motor, from VEX's published curve ---
  float ampLimit = 2.5f;
  float resistance = 2.6f;  // ohm

  // Newtons at the ground for each amp in every motor of one side.
  float forcePerAmp() const { return motors * efficiency * (0.84f * 100.f / cartridge) / (gearing * wheelRadius); }
  // Volts of back-EMF for each m/s of wheel speed.
  float voltsPerSpeed() const { return (1.04f * 100.f / cartridge) / (gearing * wheelRadius); }
  // Most one side can push before its wheels spin, N.
  float sideGrip() const { return 0.45f * (tyreGrip + treadGrip) * mass * kGravity; }
  // Most both sides together can push at a speed, N.
  float totalPush(float speed) const {
    const float amps = (11.5f - voltsPerSpeed() * speed) / resistance;
    return 2 * forcePerAmp() * (amps < 0 ? 0 : amps > ampLimit ? ampLimit : amps);
  }
  // Current the gearbox friction eats.
  static constexpr float kFrictionAmps = 0.1f;
};

}  // namespace drift
