#include "main.h"

#include "drift/chassis.hpp"

// ---- ports: change these to match your robot. A negative port is reversed. ----
pros::MotorGroup leftDrive({-3, -4}, pros::MotorGears::blue);
pros::MotorGroup rightDrive({2, 1}, pros::MotorGears::blue);
pros::Imu imu(10);
pros::Rotation sideWheel(11);  // tracking wheel that rolls sideways, positive when the robot moves left
pros::Controller master(pros::E_CONTROLLER_MASTER);

// ---- numbers of this robot: see include/drift/model.hpp ----
drift::RobotModel robot;
drift::DriftChassis chassis(leftDrive, rightDrive, imu, sideWheel, robot);

// Paths are big, so they are global: a task's stack is only 32 kB.
drift::DriftPath horseshoe, slalom;

void initialize() {
  chassis.calibrate();
  horseshoe.build({{-48, -24}, {-18, -26}, {6, 0}, {-18, 26}, {-48, 24}}, robot);
  slalom.build({{-48, 24}, {-30, 0}, {-6, -20}, {14, 0}, {32, 20}, {52, 0}}, robot);
}

void disabled() {}
void competition_initialize() {}

static void report(const char* name, bool done) {
  const drift::Telemetry t = chassis.telemetry();
  const drift::Pose p = chassis.getPose();
  printf("%s %s: at most %.1f in off the path, %.0f deg of drift, solver %lu us worst, %lu late loops\n", name,
         done ? "finished" : "gave up", t.worstAcross, t.worstSlip, static_cast<unsigned long>(t.worstUs), static_cast<unsigned long>(t.late));
  printf("odometry says %.1f, %.1f facing %.0f\n", p.x, p.y, p.heading);
}

void autonomous() {
  chassis.setPose(-48, -24, 90);  // where the robot stands: inches from the field centre, compass degrees
  chassis.follow(horseshoe);
  while (!chassis.isDone()) {
    const drift::Telemetry t = chassis.telemetry();
    pros::screen::print(pros::E_TEXT_MEDIUM, 0, "off path %5.1f in", t.across);
    pros::screen::print(pros::E_TEXT_MEDIUM, 1, "speed %5.1f in/s", t.speed);
    pros::screen::print(pros::E_TEXT_MEDIUM, 2, "drift %5.0f deg", t.slip);
    pros::screen::print(pros::E_TEXT_MEDIUM, 3, "solver %lu us, worst %lu", static_cast<unsigned long>(t.solveUs), static_cast<unsigned long>(t.worstUs));
    pros::delay(50);
  }
  report("horseshoe", chassis.waitUntilDone());
}

// Press X with 5 ft of clear floor ahead to measure RobotModel::rollerDrag on your own tiles.
void opcontrol() {
  while (true) {
    if (master.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_X)) {
      const float drag = chassis.characterize();
      printf("rollerDrag = %.3f\n", drag);
      pros::screen::print(pros::E_TEXT_MEDIUM, 5, "rollerDrag = %.3f", drag);
    }
    chassis.arcade(master.get_analog(pros::E_CONTROLLER_ANALOG_LEFT_Y), master.get_analog(pros::E_CONTROLLER_ANALOG_RIGHT_X));
    pros::delay(10);
  }
}
