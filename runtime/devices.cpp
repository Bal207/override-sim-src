// Simulated V5 devices behind the project's own PROS headers.
#include "api.h"
#include "kernel.hpp"
#include <cerrno>
#include <cstdarg>
#include <algorithm>
#include <functional>
using sim::st; using sim::busy;
static std::string vfmt(const char* f, va_list a) { char b[512]; vsnprintf(b, sizeof b, f, a); return b; }

namespace pros {
// ---------------- rtos.hpp ----------------
inline namespace rtos {
Task::Task(task_fn_t f, void* p, std::uint32_t prio, std::uint16_t s, const char* n) { task = c::task_create(f, p, prio, s, n); }
Task::Task(task_fn_t f, void* p, const char* n) : Task(f, p, TASK_PRIORITY_DEFAULT, TASK_STACK_DEPTH_DEFAULT, n) {}
Task::Task(task_t t) : task(t) {}
Task Task::current() { return Task(c::task_get_current()); }
Task& Task::operator=(task_t t) { task = t; return *this; }
void Task::remove() { c::task_delete(task); }
std::uint32_t Task::get_priority() { return c::task_get_priority(task); }
void Task::set_priority(std::uint32_t p) { c::task_set_priority(task, p); }
std::uint32_t Task::get_state() { return c::task_get_state(task); }
void Task::suspend() { c::task_suspend(task); }
void Task::resume() { c::task_resume(task); }
const char* Task::get_name() { return c::task_get_name(task); }
std::uint32_t Task::notify() { return c::task_notify(task); }
void Task::join() { c::task_join(task); }
std::uint32_t Task::notify_ext(std::uint32_t v, notify_action_e_t a, std::uint32_t* p) { return c::task_notify_ext(task, v, a, p); }
std::uint32_t Task::notify_take(bool cl, std::uint32_t t) { return c::task_notify_take(cl, t); }
bool Task::notify_clear() { return c::task_notify_clear(task); }
void Task::delay(const std::uint32_t ms) { c::task_delay(ms); }
void Task::delay_until(std::uint32_t* const p, const std::uint32_t d) { c::task_delay_until(p, d); }
std::uint32_t Task::get_count() { return c::task_get_count(); }
Clock::time_point Clock::now() { return time_point{duration{c::millis()}}; }
#define MUTEX(X, make) \
mutex_t X::lazy_init() { mutex_t m = mutex.load(); if (!m) { m = c::make(); mutex.store(m); } return m; } \
bool X::take() { return c::mutex_take(lazy_init(), TIMEOUT_MAX); } bool X::take(std::uint32_t t) { return c::mutex_take(lazy_init(), t); } \
bool X::give() { return c::mutex_give(lazy_init()); } void X::lock() { take(); } void X::unlock() { give(); } bool X::try_lock() { return take(0); } \
X::~X() { if (mutex.load()) c::mutex_delete(mutex.load()); }
MUTEX(Mutex, mutex_create)
MUTEX(RecursiveMutex, mutex_recursive_create)
}
// ---------------- motors ----------------
static sim::MotorIn* mot(int8_t port) {
  busy(); int p = std::abs(port); if (p < 1 || p > 21) { errno = ENXIO; return nullptr; }
  if (!st().min[p].present) { errno = ENODEV; if (st().now) sim::warn_once("Motor on port " + std::to_string(p) + " is not on the simulated robot. Check the ports on the Robot tab."); return nullptr; }
  return &st().min[p];
}
static sim::MotorCfg& cfg(int8_t p) { return st().mcfg[std::abs(p) > 21 ? 0 : std::abs(p)]; }
static double codeRpm(int8_t p) { auto& c = cfg(p); return c.gear == 0 ? 100 : c.gear == 1 ? 200 : c.gear == 2 ? 600 : st().min[std::abs(p)].rated; }
static double scale(int8_t p) { return codeRpm(p) / st().min[std::abs(p)].rated; } // wrong gearset in code scales every reading, as on the robot
static double sgn(int8_t p) { return p < 0 ? -1 : 1; }
static double toUnits(int8_t p, double deg) { int u = cfg(p).units; return u == 1 ? deg / 360 : u == 2 ? deg / 360 * (180000 / codeRpm(p)) : deg; }
static double fromUnits(int8_t p, double v) { int u = cfg(p).units; return u == 1 ? v * 360 : u == 2 ? v * 360 / (180000 / codeRpm(p)) : v; }
static void out(int8_t p, int mode, double v, double vel = 0) { auto& c = cfg(p); c.used = true; c.mode = mode; c.value = v; c.vel = vel; }
#define NEED(p) if (!mot(p)) return PROS_ERR
#define NEEDF(p) if (!mot(p)) return PROS_ERR_F
namespace c { extern "C" {
int32_t motor_brake(int8_t p) { NEED(p); out(p, cfg(p).brake, 0); return 1; }
int32_t motor_move_voltage(int8_t p, const int32_t mv) { NEED(p); int l = std::abs(cfg(p).mVLimit), lim = !l ? 12000 : l <= 12 ? l * 1000 : l; /* the documentation says volts, its example passes millivolts */ int v = std::clamp(mv, -lim, lim); if (!v) return motor_brake(p); out(p, 3, v * sgn(p)); return 1; }
int32_t motor_move(int8_t p, int32_t v) { return motor_move_voltage(p, std::clamp(v, -127, 127) * 12000 / 127); }
int32_t motor_move_velocity(int8_t p, const int32_t v) { NEED(p); cfg(p).targetVel = v; if (!v) return motor_brake(p); out(p, 4, v / scale(p) * sgn(p)); return 1; }
int32_t motor_move_absolute(int8_t p, double pos, const int32_t v) { NEED(p); auto& c = cfg(p); c.targetPos = pos; c.targetVel = v; out(p, 5, (fromUnits(p, pos) * sgn(p) + c.offset) / scale(p), std::abs(v) / scale(p)); return 1; }
double motor_get_position(int8_t p) { auto* m = mot(p); if (!m) return PROS_ERR_F; return toUnits(p, (m->deg * scale(p) - cfg(p).offset) * sgn(p)); }
int32_t motor_move_relative(int8_t p, double d, const int32_t v) { NEED(p); return motor_move_absolute(p, motor_get_position(p) + d, v); }
int32_t motor_modify_profiled_velocity(int8_t p, const int32_t v) { NEED(p); cfg(p).vel = std::abs(v) / scale(p); return 1; }
double motor_get_target_position(int8_t p) { NEEDF(p); return cfg(p).targetPos; }
int32_t motor_get_target_velocity(int8_t p) { NEED(p); return cfg(p).targetVel; }
double motor_get_actual_velocity(int8_t p) { NEEDF(p); return mot(p)->rpm * scale(p) * sgn(p); }
int32_t motor_get_current_draw(int8_t p) { NEED(p); return (int32_t)std::abs(mot(p)->mA); }
int32_t motor_get_direction(int8_t p) { NEED(p); return mot(p)->rpm * sgn(p) >= 0 ? 1 : -1; }
double motor_get_power(int8_t p) { NEEDF(p); auto* m = mot(p); return std::max(0.0, m->torque * m->rpm * M_PI / 30); }
double motor_get_efficiency(int8_t p) { NEEDF(p); auto* m = mot(p); double in = std::abs(m->mA * m->mV) / 1e6; return in < 0.01 ? 0 : std::clamp(100 * motor_get_power(p) / in, 0.0, 100.0); }
int32_t motor_is_over_current(int8_t p) { NEED(p); return std::abs(mot(p)->mA) >= cfg(p).mALimit - 1; }
int32_t motor_is_over_temp(int8_t p) { NEED(p); return mot(p)->temp >= 55; }
uint32_t motor_get_faults(int8_t p) { if (!mot(p)) return PROS_ERR; return (motor_is_over_temp(p) ? 1 : 0) | (motor_is_over_current(p) ? 4 : 0); }
uint32_t motor_get_flags(int8_t p) { if (!mot(p)) return PROS_ERR; return 0; }
int32_t motor_get_raw_position(int8_t p, uint32_t* const t) { NEED(p); if (t) *t = st().now; return (int32_t)(mot(p)->deg / 360 * (180000 / mot(p)->rated) * sgn(p)); }
double motor_get_temperature(int8_t p) { NEEDF(p); return std::floor(mot(p)->temp / 5) * 5; } // the V5 reports 5 degree steps
double motor_get_torque(int8_t p) { NEEDF(p); return std::abs(mot(p)->torque); }
int32_t motor_get_voltage(int8_t p) { NEED(p); return (int32_t)(mot(p)->mV * sgn(p)); }
int32_t motor_set_zero_position(int8_t p, const double pos) { NEED(p); cfg(p).offset = mot(p)->deg * scale(p) - fromUnits(p, pos) * sgn(p) ; return 1; }
int32_t motor_tare_position(int8_t p) { return motor_set_zero_position(p, 0); }
int32_t motor_set_brake_mode(int8_t p, const motor_brake_mode_e_t m) { auto& c = cfg(p); if (c.mode <= 2) c.mode = m; c.brake = m; return 1; }
int32_t motor_set_current_limit(int8_t p, const int32_t l) { cfg(p).mALimit = l; return 1; }
int32_t motor_set_encoder_units(int8_t p, const motor_encoder_units_e_t u) { cfg(p).units = u; return 1; }
int32_t motor_set_gearing(int8_t p, const motor_gearset_e_t g) { cfg(p).gear = g; return 1; }
int32_t motor_set_voltage_limit(int8_t p, const int32_t l) { cfg(p).mVLimit = l; return 1; }
motor_brake_mode_e_t motor_get_brake_mode(int8_t p) { return (motor_brake_mode_e_t)cfg(p).brake; }
int32_t motor_get_current_limit(int8_t p) { return cfg(p).mALimit; }
motor_encoder_units_e_t motor_get_encoder_units(int8_t p) { return (motor_encoder_units_e_t)cfg(p).units; }
motor_gearset_e_t motor_get_gearing(int8_t p) { double r = codeRpm(p); return (motor_gearset_e_t)(r < 150 ? 0 : r < 400 ? 1 : 2); }
int32_t motor_get_voltage_limit(int8_t p) { return cfg(p).mVLimit; }
motor_type_e_t motor_get_type(int8_t) { return (motor_type_e_t)0; }
}}
inline namespace v5 {
static void setup(int8_t p, MotorGears g, MotorUnits u) { if (g != MotorGears::invalid) cfg(p).gear = (int)g; if (u != MotorUnits::invalid) cfg(p).units = (int)u; }
Motor::Motor(const std::int8_t port, const MotorGears g, const MotorUnits u) : Device((std::uint8_t)std::abs(port), DeviceType::motor), _port(port) { setup(port, g, u); }
MotorGroup::MotorGroup(const std::initializer_list<std::int8_t> p, const MotorGears g, const MotorUnits u) : _ports(p) { for (auto x : _ports) setup(x, g, u); }
MotorGroup::MotorGroup(const std::vector<std::int8_t>& p, const MotorGears g, const MotorUnits u) : _ports(p) { for (auto x : _ports) setup(x, g, u); }
MotorGroup::MotorGroup(AbstractMotor& m) : _ports(m.get_port_all()) {}
void MotorGroup::operator+=(AbstractMotor& m) { append(m); }
void MotorGroup::append(AbstractMotor& m) { for (auto p : m.get_port_all()) _ports.push_back(p); }
void MotorGroup::erase_port(std::int8_t p) { std::erase_if(_ports, [p](auto x) { return std::abs(x) == std::abs(p); }); }
std::int8_t Motor::get_port(const std::uint8_t) const { return _port; }
std::vector<std::int8_t> Motor::get_port_all() const { return {_port}; }
std::int8_t Motor::size() const { return 1; }
std::int8_t MotorGroup::get_port(const std::uint8_t i) const { return i < _ports.size() ? _ports[i] : PROS_ERR_BYTE; }
std::vector<std::int8_t> MotorGroup::get_port_all() const { return _ports; }
std::int8_t MotorGroup::size() const { return (std::int8_t)_ports.size(); }
#define I32 std::int32_t
#define ALLP(X, e) { I32 r = 1; for (std::int8_t p : get_port_all()) if ((e) == PROS_ERR) r = PROS_ERR; return r; }
#define ACT(X) \
I32 X::move(I32 v) const ALLP(X, c::motor_move(p, v)) \
I32 X::move_absolute(const double q, const I32 v) const ALLP(X, c::motor_move_absolute(p, q, v)) \
I32 X::move_relative(const double q, const I32 v) const ALLP(X, c::motor_move_relative(p, q, v)) \
I32 X::move_velocity(const I32 v) const ALLP(X, c::motor_move_velocity(p, v)) \
I32 X::move_voltage(const I32 v) const ALLP(X, c::motor_move_voltage(p, v)) \
I32 X::brake(void) const ALLP(X, c::motor_brake(p)) \
I32 X::modify_profiled_velocity(const I32 v) const ALLP(X, c::motor_modify_profiled_velocity(p, v))
ACT(Motor) ACT(MotorGroup)
#define GET(X, T, name, cast) \
T X::name(const std::uint8_t i) const { return (cast)c::motor_##name(get_port(i)); } \
std::vector<T> X::name##_all(void) const { std::vector<T> o; for (auto p : get_port_all()) o.push_back((cast)c::motor_##name(p)); return o; }
#define GETS(X) GET(X, double, get_target_position, double) GET(X, I32, get_target_velocity, I32) GET(X, double, get_actual_velocity, double) GET(X, I32, get_current_draw, I32) \
GET(X, I32, get_direction, I32) GET(X, double, get_efficiency, double) GET(X, std::uint32_t, get_faults, std::uint32_t) GET(X, std::uint32_t, get_flags, std::uint32_t) GET(X, double, get_position, double) \
GET(X, double, get_power, double) GET(X, double, get_temperature, double) GET(X, double, get_torque, double) GET(X, I32, get_voltage, I32) GET(X, I32, is_over_current, I32) GET(X, I32, is_over_temp, I32) \
GET(X, MotorBrake, get_brake_mode, MotorBrake) GET(X, I32, get_current_limit, I32) GET(X, MotorUnits, get_encoder_units, MotorUnits) GET(X, MotorGears, get_gearing, MotorGears) GET(X, I32, get_voltage_limit, I32) GET(X, MotorType, get_type, MotorType) \
I32 X::get_raw_position(std::uint32_t* const t, const std::uint8_t i) const { return c::motor_get_raw_position(get_port(i), t); } \
std::vector<I32> X::get_raw_position_all(std::uint32_t* const t) const { std::vector<I32> o; for (auto p : get_port_all()) o.push_back(c::motor_get_raw_position(p, t)); return o; } \
I32 X::is_reversed(const std::uint8_t i) const { return get_port(i) < 0; } \
std::vector<I32> X::is_reversed_all(void) const { std::vector<I32> o; for (auto p : get_port_all()) o.push_back(p < 0); return o; }
GETS(Motor) GETS(MotorGroup)
#define SET(X, name, T, E) I32 X::name(const T v, const std::uint8_t i) const { return c::motor_##name(get_port(i), (E)v); } I32 X::name##_all(const T v) const ALLP(X, c::motor_##name(p, (E)v))
#define SETS(X) SET(X, set_brake_mode, MotorBrake, motor_brake_mode_e_t) SET(X, set_brake_mode, pros::motor_brake_mode_e_t, motor_brake_mode_e_t) SET(X, set_current_limit, I32, I32) \
SET(X, set_encoder_units, MotorUnits, motor_encoder_units_e_t) SET(X, set_encoder_units, pros::motor_encoder_units_e_t, motor_encoder_units_e_t) SET(X, set_gearing, MotorGears, motor_gearset_e_t) SET(X, set_gearing, pros::motor_gearset_e_t, motor_gearset_e_t) \
SET(X, set_voltage_limit, I32, I32) SET(X, set_zero_position, double, double) \
I32 X::tare_position(const std::uint8_t i) const { return c::motor_tare_position(get_port(i)); } I32 X::tare_position_all(void) const ALLP(X, c::motor_tare_position(p))
SETS(Motor) SETS(MotorGroup)
I32 Motor::set_reversed(const bool r, const std::uint8_t) { _port = (std::int8_t)(r ? -std::abs(_port) : std::abs(_port)); return 1; }
I32 Motor::set_reversed_all(const bool r) { return set_reversed(r); }
I32 MotorGroup::set_reversed(const bool r, const std::uint8_t i) { if (i >= _ports.size()) return PROS_ERR; _ports[i] = (std::int8_t)(r ? -std::abs(_ports[i]) : std::abs(_ports[i])); return 1; }
I32 MotorGroup::set_reversed_all(const bool r) { for (std::size_t i = 0; i < _ports.size(); i++) set_reversed(r, (std::uint8_t)i); return 1; }
// ---------------- device, IMU ----------------
static DeviceType plugged(int p) { auto& s = st(); return s.min[p].present ? DeviceType::motor : s.imu[p].present ? DeviceType::imu : s.rot[p].present ? DeviceType::rotation : s.dist[p].present ? DeviceType::distance : s.gps[p].present ? DeviceType::gps : s.opt[p].present ? DeviceType::optical : s.cam[p].present ? (s.cam[p].ai ? DeviceType::aivision : DeviceType::vision) : DeviceType::none; }
Device::Device(const std::uint8_t p) : _port(p) {}
std::uint8_t Device::get_port() const { return _port; }
bool Device::is_installed() { return plugged(_port) == _deviceType; }
DeviceType Device::get_plugged_type() const { return plugged(_port); }
DeviceType Device::get_plugged_type(std::uint8_t p) { return plugged(p); }
}
static sim::ImuIn* imu(uint8_t p) { busy(); if (p < 1 || p > 21 || !st().imu[p].present) { errno = ENODEV; if (st().now) sim::warn_once("IMU on port " + std::to_string(p) + " is not on the simulated robot."); return nullptr; }
  if (st().now < st().imu[p].calUntil) { errno = EAGAIN; return nullptr; } return &st().imu[p]; }
static double mod360(double v) { v = std::fmod(v, 360); return v < 0 ? v + 360 : v; }
static double wrap180(double v) { v = mod360(v + 180) - 180; return v; }
namespace c { extern "C" {
int32_t imu_reset(uint8_t p) { auto& i = st().imu[p]; if (st().now < i.calUntil) { errno = EAGAIN; return PROS_ERR; } i.calUntil = st().now + 2000; i.offRot = i.offHead = i.offYaw = -i.rot; i.offPitch = -i.pitch; i.offRoll = -i.roll; return 1; }
int32_t imu_reset_blocking(uint8_t p) { if (imu_reset(p) == PROS_ERR) return PROS_ERR; while (st().now < st().imu[p].calUntil) delay(10); return 1; }
int32_t imu_set_data_rate(uint8_t, uint32_t) { return 1; }
double imu_get_rotation(uint8_t p) { auto* i = imu(p); return i ? i->rot + i->offRot : PROS_ERR_F; }
double imu_get_heading(uint8_t p) { auto* i = imu(p); return i ? mod360(i->rot + i->offHead) : PROS_ERR_F; }
double imu_get_yaw(uint8_t p) { auto* i = imu(p); return i ? wrap180(i->rot + i->offYaw) : PROS_ERR_F; }
double imu_get_pitch(uint8_t p) { auto* i = imu(p); return i ? i->pitch + i->offPitch : PROS_ERR_F; }
double imu_get_roll(uint8_t p) { auto* i = imu(p); return i ? i->roll + i->offRoll : PROS_ERR_F; }
imu_gyro_s_t imu_get_gyro_rate(uint8_t p) { auto* i = imu(p); if (!i) return {PROS_ERR_F, PROS_ERR_F, PROS_ERR_F}; return {i->g[0], i->g[1], i->g[2]}; }
imu_accel_s_t imu_get_accel(uint8_t p) { auto* i = imu(p); if (!i) return {PROS_ERR_F, PROS_ERR_F, PROS_ERR_F}; return {i->a[0], i->a[1], i->a[2]}; }
int32_t imu_set_rotation(uint8_t p, double v) { auto* i = imu(p); if (!i) return PROS_ERR; i->offRot = v - i->rot; return 1; }
int32_t imu_set_heading(uint8_t p, double v) { auto* i = imu(p); if (!i) return PROS_ERR; i->offHead = v - i->rot; return 1; }
int32_t imu_set_yaw(uint8_t p, double v) { auto* i = imu(p); if (!i) return PROS_ERR; i->offYaw = v - i->rot; return 1; }
int32_t imu_set_pitch(uint8_t p, double v) { auto* i = imu(p); if (!i) return PROS_ERR; i->offPitch = v - i->pitch; return 1; }
int32_t imu_set_roll(uint8_t p, double v) { auto* i = imu(p); if (!i) return PROS_ERR; i->offRoll = v - i->roll; return 1; }
int32_t imu_tare_rotation(uint8_t p) { return imu_set_rotation(p, 0); }
int32_t imu_tare_heading(uint8_t p) { return imu_set_heading(p, 0); }
}}
static bool on(bool ok, const char* what, int p) { busy(); if (ok) return true; errno = ENODEV; if (st().now) sim::warn_once(std::string(what) + " on port " + std::to_string(p) + " is not on the simulated robot."); return false; }
static double noise() { static uint32_t a = 7; a = a * 1664525u + 1013904223u; return (a >> 16) / 65536.0 - 0.5; }
namespace c { extern "C" {
// GPS. With an offset the sensor reports the robot's centre, as on the V5.
#define GPSOK(e) if (!on(p > 0 && p < 22 && st().gps[p].present, "GPS sensor", p)) return e; auto& g = st().gps[p]
int32_t gps_set_offset(uint8_t p, double x, double y) { st().gps[p].offX = x; st().gps[p].offY = y; return 1; } gps_position_s_t gps_get_offset(uint8_t p) { return {st().gps[p].offX, st().gps[p].offY}; }
int32_t gps_set_position(uint8_t, double, double, double) { return 1; } int32_t gps_set_data_rate(uint8_t, uint32_t) { return 1; } int32_t gps_initialize_full(uint8_t p, double, double, double, double x, double y) { return gps_set_offset(p, x, y); }
double gps_get_error(uint8_t p) { GPSOK(PROS_ERR_F); return g.err; }
gps_position_s_t gps_get_position(uint8_t p) { GPSOK((gps_position_s_t{PROS_ERR_F, PROS_ERR_F})); double h = g.heading * M_PI / 180; return {g.x - g.offX * std::cos(h) - g.offY * std::sin(h), g.y + g.offX * std::sin(h) - g.offY * std::cos(h)}; }
double gps_get_position_x(uint8_t p) { return gps_get_position(p).x; } double gps_get_position_y(uint8_t p) { return gps_get_position(p).y; }
double gps_get_heading(uint8_t p) { GPSOK(PROS_ERR_F); return g.heading; } double gps_get_heading_raw(uint8_t p) { return gps_get_heading(p); } double gps_get_yaw(uint8_t p) { GPSOK(PROS_ERR_F); return wrap180(g.heading); } double gps_get_pitch(uint8_t p) { GPSOK(PROS_ERR_F); return g.pitch; } double gps_get_roll(uint8_t p) { GPSOK(PROS_ERR_F); return g.roll; }
gps_orientation_s_t gps_get_orientation(uint8_t p) { return {gps_get_pitch(p), gps_get_roll(p), gps_get_yaw(p)}; } gps_status_s_t gps_get_position_and_orientation(uint8_t p) { auto q = gps_get_position(p); return {q.x, q.y, gps_get_pitch(p), gps_get_roll(p), gps_get_yaw(p)}; }
gps_gyro_s_t gps_get_gyro_rate(uint8_t p) { GPSOK((gps_gyro_s_t{PROS_ERR_F, PROS_ERR_F, PROS_ERR_F})); return {g.g[0], g.g[1], g.g[2]}; } gps_accel_s_t gps_get_accel(uint8_t p) { GPSOK((gps_accel_s_t{PROS_ERR_F, PROS_ERR_F, PROS_ERR_F})); return {g.a[0], g.a[1], g.a[2]}; }
double gps_get_gyro_rate_x(uint8_t p) { return gps_get_gyro_rate(p).x; } double gps_get_gyro_rate_y(uint8_t p) { return gps_get_gyro_rate(p).y; } double gps_get_gyro_rate_z(uint8_t p) { return gps_get_gyro_rate(p).z; } double gps_get_accel_x(uint8_t p) { return gps_get_accel(p).x; } double gps_get_accel_y(uint8_t p) { return gps_get_accel(p).y; } double gps_get_accel_z(uint8_t p) { return gps_get_accel(p).z; }
// Optical
#define OPT(e) if (!on(p > 0 && p < 22 && st().opt[p].present, "Optical sensor", p)) return e; auto& o = st().opt[p]
double optical_get_hue(uint8_t p) { OPT(PROS_ERR_F); return o.hue; } double optical_get_saturation(uint8_t p) { OPT(PROS_ERR_F); return o.sat; }
double optical_get_brightness(uint8_t p) { OPT(PROS_ERR_F); return std::clamp(o.bright + o.lit * o.led / 100.0, 0.0, 1.0); } int32_t optical_get_proximity(uint8_t p) { OPT(PROS_ERR); return o.prox; }
int32_t optical_set_led_pwm(uint8_t p, uint8_t v) { st().opt[p].led = std::min<int>(v, 100); return 1; } int32_t optical_get_led_pwm(uint8_t p) { return st().opt[p].led; }
optical_rgb_s_t optical_get_rgb(uint8_t p) { OPT((optical_rgb_s_t{PROS_ERR_F, PROS_ERR_F, PROS_ERR_F, PROS_ERR_F})); double k = optical_get_brightness(p); return {o.r * k, o.g * k, o.b * k, k}; }
optical_raw_s_t optical_get_raw(uint8_t p) { OPT((optical_raw_s_t{(uint32_t)PROS_ERR, (uint32_t)PROS_ERR, (uint32_t)PROS_ERR, (uint32_t)PROS_ERR})); double k = optical_get_brightness(p) * 40; return {(uint32_t)((o.r + o.g + o.b) * k), (uint32_t)(o.r * k), (uint32_t)(o.g * k), (uint32_t)(o.b * k)}; }
optical_direction_e_t optical_get_gesture(uint8_t) { return NO_GESTURE; } optical_gesture_s_t optical_get_gesture_raw(uint8_t) { return {}; } int32_t optical_enable_gesture(uint8_t p) { sim::warn_once("Optical gestures are not simulated; they read as no gesture."); st().opt[p].gesture = true; return 1; } int32_t optical_disable_gesture(uint8_t p) { st().opt[p].gesture = false; return 1; }
double optical_get_integration_time(uint8_t p) { return st().opt[p].integ; } int32_t optical_set_integration_time(uint8_t p, double t) { st().opt[p].integ = t; return 1; }
// Distance and rotation C calls
#define DST(e) if (!on(p > 0 && p < 22 && st().dist[p].present, "Distance sensor", p)) return e; auto& d = st().dist[p]
int32_t distance_get(uint8_t p) { DST(PROS_ERR); return d.mm; } int32_t distance_get_confidence(uint8_t p) { DST(PROS_ERR); return d.conf; } int32_t distance_get_object_size(uint8_t p) { DST(PROS_ERR); return d.size; } double distance_get_object_velocity(uint8_t p) { DST(PROS_ERR_F); return d.vel; }
int32_t rotation_get_position(uint8_t p) { return Rotation((int8_t)p).get_position(); } int32_t rotation_get_velocity(uint8_t p) { return Rotation((int8_t)p).get_velocity(); } int32_t rotation_get_angle(uint8_t p) { return Rotation((int8_t)p).get_angle(); } int32_t rotation_set_position(uint8_t p, int32_t v) { return Rotation((int8_t)p).set_position(v); } int32_t rotation_reset_position(uint8_t p) { return rotation_set_position(p, 0); } int32_t rotation_reset(uint8_t p) { return rotation_set_position(p, 0); } int32_t rotation_set_data_rate(uint8_t, uint32_t) { return 1; }
int32_t rotation_set_reversed(uint8_t p, bool v) { if (p < 1 || p > 21) { errno = ENXIO; return PROS_ERR; } st().rot[p].rev = v; return 1; } int32_t rotation_reverse(uint8_t p) { if (p < 1 || p > 21) { errno = ENXIO; return PROS_ERR; } st().rot[p].rev ^= true; return 1; } int32_t rotation_init_reverse(uint8_t p, bool v) { return rotation_set_reversed(p, v); } int32_t rotation_get_reversed(uint8_t p) { if (p < 1 || p > 21) { errno = ENXIO; return PROS_ERR; } return st().rot[p].rev; }
}}
// ---- Vision sensor: patches of colour are matched to signatures by the direction of their (u, v) colour ----
static vision_signature_s_t sigs[23][8]; static uint16_t codes[23][8]; static int nCodes[23];
static bool matches(const vision_signature_s_t& s, const sim::Blob& b) { if (!s.u_mean && !s.v_mean) return false; double u = (b.r - b.g), v = (b.b - b.g), n = std::hypot(u, v), m = std::hypot((double)s.u_mean, (double)s.v_mean); return n > 25 && (u * s.u_mean + v * s.v_mean) / (n * m) > 0.84; }
static vision_object_s_t seen(int p, const sim::Blob& b, int sig, vision_object_type_e_t type) { vision_object_s_t o{}; int cx = st().cam[p].zero ? VISION_FOV_WIDTH / 2 : 0, cy = st().cam[p].zero ? VISION_FOV_HEIGHT / 2 : 0; double j = 1.5;
  int x = std::clamp((int)std::lround(b.x * VISION_FOV_WIDTH + noise() * j), 0, VISION_FOV_WIDTH), y = std::clamp((int)std::lround(b.y * VISION_FOV_HEIGHT + noise() * j), 0, VISION_FOV_HEIGHT), w = std::max(1, (int)std::lround(b.w * VISION_FOV_WIDTH + noise() * j)), h = std::max(1, (int)std::lround(b.h * VISION_FOV_HEIGHT + noise() * j));
  o.signature = (uint16_t)sig; o.type = type; o.left_coord = (int16_t)(x - cx); o.top_coord = (int16_t)(cy ? cy - y : y); o.width = (int16_t)w; o.height = (int16_t)h; o.x_middle_coord = (int16_t)(o.left_coord + w / 2); o.y_middle_coord = (int16_t)(cy ? o.top_coord - h / 2 : o.top_coord + h / 2); return o; }
static bool touching(const sim::Blob& a, const sim::Blob& b) { double m = 0.25 * std::max(a.w, a.h); return a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m; }
static sim::Blob join(const sim::Blob& a, const sim::Blob& b) { sim::Blob o = a; o.x = std::min(a.x, b.x); o.y = std::min(a.y, b.y); o.w = std::max(a.x + a.w, b.x + b.w) - o.x; o.h = std::max(a.y + a.h, b.y + b.h) - o.y; return o; }
/** Neighbouring patches whose signatures make up a colour code, in any order. */
static std::vector<sim::Blob> coded(const std::vector<sim::Blob>& all, const std::vector<int>& want, const std::function<bool(int, const sim::Blob&)>& is) { std::vector<sim::Blob> out; if (want.size() < 2) return out;
  for (auto& f : all) if (!f.kind && is(want[0], f)) { sim::Blob j = f; bool ok = true; for (std::size_t i = 1; i < want.size() && ok; i++) { ok = false; for (auto& b : all) if (&b != &f && !b.kind && is(want[i], b) && touching(j, b)) { j = join(j, b); ok = true; break; } } if (ok) out.push_back(j); } return out; }
static std::vector<vision_object_s_t> vis(int p, int sig, int code) { std::vector<vision_object_s_t> o; auto& B = st().cam[p].blobs; auto is = [p](int s, const sim::Blob& b) { return s > 0 && s < 8 && matches(sigs[p][s], b); };
  if (code >= 0) { std::vector<int> want; for (int c = code; c; c >>= 3) want.insert(want.begin(), c & 7); for (auto& b : coded(B, want, is)) o.push_back(seen(p, b, code, E_VISION_OBJECT_COLOR_CODE)); }
  else for (auto& b : B) if (!b.kind) for (int s = 1; s < 8; s++) if ((!sig || s == sig) && is(s, b)) { o.push_back(seen(p, b, s, E_VISION_OBJECT_NORMAL)); break; }
  std::stable_sort(o.begin(), o.end(), [](auto& a, auto& b) { return a.width * a.height > b.width * b.height; }); return o; }
static const vision_object_s_t NOTHING = [] { vision_object_s_t o{}; o.signature = VISION_OBJECT_ERR_SIG; return o; }();
#define CAM(e) if (!on(p > 0 && p < 22 && st().cam[p].present && !st().cam[p].ai, "Vision sensor", p)) return e
namespace c { extern "C" {
vision_signature_s_t vision_signature_from_utility(const int32_t id, const int32_t a, const int32_t b, const int32_t m, const int32_t d, const int32_t e, const int32_t n, const float r, const int32_t t) { vision_signature_s_t s{}; s.id = (uint8_t)id; s.range = r; s.u_min = a; s.u_max = b; s.u_mean = m; s.v_min = d; s.v_max = e; s.v_mean = n; s.type = (uint32_t)t; return s; }
vision_color_code_t vision_create_color_code(uint8_t, const uint32_t a, const uint32_t b, const uint32_t c0, const uint32_t d, const uint32_t e) { uint32_t o = 0; for (uint32_t s : {a, b, c0, d, e}) if (s) o = o << 3 | (s & 7); return (vision_color_code_t)o; }
int32_t vision_set_signature(uint8_t p, const uint8_t i, vision_signature_s_t* const s) { if (i < 1 || i > 7 || !s) { errno = EINVAL; return PROS_ERR; } sigs[p][i] = *s; return 1; } vision_signature_s_t vision_get_signature(uint8_t p, const uint8_t i) { return sigs[p][i & 7]; }
int32_t vision_get_object_count(uint8_t p) { CAM(PROS_ERR); return (int32_t)vis(p, 0, -1).size(); }
static int32_t give(std::vector<vision_object_s_t> v, uint32_t i, uint32_t n, vision_object_s_t* o) { for (uint32_t k = 0; k < n; k++) o[k] = NOTHING; if (i >= v.size()) { errno = EDOM; return PROS_ERR; } uint32_t k = 0; for (; k < n && i + k < v.size(); k++) o[k] = v[i + k]; return (int32_t)k; }
int32_t vision_read_by_size(uint8_t p, const uint32_t i, const uint32_t n, vision_object_s_t* const o) { CAM(PROS_ERR); return give(vis(p, 0, -1), i, n, o); } int32_t vision_read_by_sig(uint8_t p, const uint32_t i, const uint32_t s, const uint32_t n, vision_object_s_t* const o) { CAM(PROS_ERR); return give(vis(p, (int)s, -1), i, n, o); } int32_t vision_read_by_code(uint8_t p, const uint32_t i, const vision_color_code_t k, const uint32_t n, vision_object_s_t* const o) { CAM(PROS_ERR); return give(vis(p, 0, k), i, n, o); }
vision_object_s_t vision_get_by_size(uint8_t p, const uint32_t i) { vision_object_s_t o = NOTHING; vision_read_by_size(p, i, 1, &o); return o; } vision_object_s_t vision_get_by_sig(uint8_t p, const uint32_t i, const uint32_t s) { vision_object_s_t o = NOTHING; vision_read_by_sig(p, i, s, 1, &o); return o; } vision_object_s_t vision_get_by_code(uint8_t p, const uint32_t i, const vision_color_code_t k) { vision_object_s_t o = NOTHING; vision_read_by_code(p, i, k, 1, &o); return o; }
int32_t vision_clear_led(uint8_t) { return 1; } int32_t vision_set_led(uint8_t, const int32_t) { return 1; } int32_t vision_get_exposure(uint8_t p) { return st().cam[p].exposure; } int32_t vision_set_exposure(uint8_t p, const uint8_t e) { st().cam[p].exposure = e; return 1; } int32_t vision_get_white_balance(uint8_t p) { return st().cam[p].white; } int32_t vision_set_white_balance(uint8_t p, const int32_t v) { st().cam[p].white = v; return 1; } int32_t vision_set_auto_white_balance(uint8_t, const uint8_t) { return 1; } int32_t vision_set_zero_point(uint8_t p, vision_zero_e_t z) { st().cam[p].zero = z; return 1; } int32_t vision_set_wifi_mode(uint8_t, const uint8_t) { return 1; }
int32_t vision_print_signature(const vision_signature_s_t s) { std::printf("signature %d: u %d..%d v %d..%d range %.1f\n", (int)s.id, (int)s.u_min, (int)s.u_max, (int)s.v_min, (int)s.v_max, (double)s.range); return 1; }
}}
inline namespace v5 {
I32 Imu::reset(bool b) const { return b ? c::imu_reset_blocking(_port) : c::imu_reset(_port); }
I32 Imu::set_data_rate(std::uint32_t) const { return 1; }
double Imu::get_rotation() const { return c::imu_get_rotation(_port); } double Imu::get_heading() const { return c::imu_get_heading(_port); }
double Imu::get_pitch() const { return c::imu_get_pitch(_port); } double Imu::get_roll() const { return c::imu_get_roll(_port); } double Imu::get_yaw() const { return c::imu_get_yaw(_port); }
pros::euler_s_t Imu::get_euler() const { return {get_pitch(), get_roll(), get_yaw()}; }
pros::quaternion_s_t Imu::get_quaternion() const { double a = -get_yaw() * M_PI / 360; return {0, 0, std::sin(a), std::cos(a)}; }
pros::imu_gyro_s_t Imu::get_gyro_rate() const { return c::imu_get_gyro_rate(_port); } pros::imu_accel_s_t Imu::get_accel() const { return c::imu_get_accel(_port); }
I32 Imu::tare_rotation() const { return set_rotation(0); } I32 Imu::tare_heading() const { return set_heading(0); } I32 Imu::tare_pitch() const { return set_pitch(0); } I32 Imu::tare_yaw() const { return set_yaw(0); } I32 Imu::tare_roll() const { return set_roll(0); }
I32 Imu::tare_euler() const { tare_pitch(); tare_roll(); return tare_yaw(); } I32 Imu::tare() const { tare_rotation(); tare_heading(); return tare_euler(); }
I32 Imu::set_heading(const double v) const { return c::imu_set_heading(_port, v); } I32 Imu::set_rotation(const double v) const { return c::imu_set_rotation(_port, v); } I32 Imu::set_yaw(const double v) const { return c::imu_set_yaw(_port, v); }
I32 Imu::set_pitch(const double v) const { return c::imu_set_pitch(_port, v); } I32 Imu::set_roll(const double v) const { return c::imu_set_roll(_port, v); }
I32 Imu::set_euler(const pros::euler_s_t e) const { set_pitch(e.pitch); set_roll(e.roll); return set_yaw(e.yaw); }
ImuStatus Imu::get_status() const { busy(); return !st().imu[_port].present ? ImuStatus::error : is_calibrating() ? ImuStatus::calibrating : ImuStatus::ready; }
bool Imu::is_calibrating() const { busy(); return st().now < st().imu[_port].calUntil; }
imu_orientation_e_t Imu::get_physical_orientation() const { return E_IMU_Z_UP; }
// ---------------- rotation, distance, GPS ----------------
Rotation::Rotation(const std::int8_t p) : Device((std::uint8_t)std::abs(p), DeviceType::rotation) { if (p < 0) st().rot[std::abs(p)].rev = true; }
static sim::RotIn* rt(int p) { busy(); int a = std::abs(p); if (a < 1 || a > 21 || !st().rot[a].present) { errno = ENODEV; if (st().now) sim::warn_once("Rotation sensor on port " + std::to_string(p) + " is not on the simulated robot."); return nullptr; } return &st().rot[a]; }
I32 Rotation::reset() { return reset_position(); } I32 Rotation::set_data_rate(std::uint32_t) const { return 1; }
I32 Rotation::get_position() const { auto* r = rt(_port); return r ? (I32)((r->cdeg - r->offset) * (r->rev ? -1 : 1)) : PROS_ERR; }
I32 Rotation::set_position(I32 v) const { auto* r = rt(_port); if (!r) return PROS_ERR; r->offset = r->cdeg - v * (r->rev ? -1 : 1); return 1; }
I32 Rotation::reset_position() const { return set_position(0); }
I32 Rotation::get_velocity() const { auto* r = rt(_port); return r ? (I32)(r->vel * (r->rev ? -1 : 1)) : PROS_ERR; }
I32 Rotation::get_angle() const { auto* r = rt(_port); return r ? (I32)(mod360(r->cdeg / 100 * (r->rev ? -1 : 1)) * 100) : PROS_ERR; }
I32 Rotation::set_reversed(bool v) const { int a = std::abs(_port); if (a < 1 || a > 21) { errno = ENXIO; return PROS_ERR; } st().rot[a].rev = v; return 1; } I32 Rotation::reverse() const { int a = std::abs(_port); if (a < 1 || a > 21) { errno = ENXIO; return PROS_ERR; } st().rot[a].rev ^= true; return 1; } I32 Rotation::get_reversed() const { int a = std::abs(_port); if (a < 1 || a > 21) { errno = ENXIO; return PROS_ERR; } return st().rot[a].rev; }
static sim::DistIn* ds(int p) { busy(); if (!st().dist[p].present) { errno = ENODEV; if (st().now) sim::warn_once("Distance sensor on port " + std::to_string(p) + " is not on the simulated robot."); return nullptr; } return &st().dist[p]; }
Distance::Distance(const std::uint8_t p) : Device(p, DeviceType::distance) {}
I32 Distance::get() { auto* d = ds(_port); return d ? d->mm : PROS_ERR; } I32 Distance::get_distance() { return get(); }
I32 Distance::get_confidence() { auto* d = ds(_port); return d ? d->conf : PROS_ERR; } I32 Distance::get_object_size() { auto* d = ds(_port); return d ? d->size : PROS_ERR; } double Distance::get_object_velocity() { auto* d = ds(_port); return d ? d->vel : PROS_ERR_F; }
static sim::GpsIn* gp(int p) { busy(); if (!st().gps[p].present) { errno = ENODEV; if (st().now) sim::warn_once("GPS sensor on port " + std::to_string(p) + " is not on the simulated robot."); return nullptr; } return &st().gps[p]; }
I32 Gps::initialize_full(double, double, double, double x, double y) const { return c::gps_set_offset(_port, x, y); } I32 Gps::set_offset(double x, double y) const { return c::gps_set_offset(_port, x, y); } I32 Gps::set_position(double x, double y, double h) const { return c::gps_set_position(_port, x, y, h); } I32 Gps::set_data_rate(std::uint32_t) const { return 1; }
pros::gps_position_s_t Gps::get_offset() const { return c::gps_get_offset(_port); } double Gps::get_error() const { return c::gps_get_error(_port); }
double Gps::get_position_x() const { return c::gps_get_position_x(_port); } double Gps::get_position_y() const { return c::gps_get_position_y(_port); }
pros::gps_position_s_t Gps::get_position() const { return c::gps_get_position(_port); } double Gps::get_heading() const { return c::gps_get_heading(_port); } double Gps::get_heading_raw() const { return get_heading(); }
double Gps::get_yaw() const { return c::gps_get_yaw(_port); } double Gps::get_pitch() const { return c::gps_get_pitch(_port); } double Gps::get_roll() const { return c::gps_get_roll(_port); }
pros::gps_status_s_t Gps::get_position_and_orientation() const { return c::gps_get_position_and_orientation(_port); } pros::gps_orientation_s_t Gps::get_orientation() const { return c::gps_get_orientation(_port); }
pros::gps_gyro_s_t Gps::get_gyro_rate() const { return c::gps_get_gyro_rate(_port); } double Gps::get_gyro_rate_x() const { return get_gyro_rate().x; } double Gps::get_gyro_rate_y() const { return get_gyro_rate().y; } double Gps::get_gyro_rate_z() const { return get_gyro_rate().z; }
pros::gps_accel_s_t Gps::get_accel() const { return c::gps_get_accel(_port); } double Gps::get_accel_x() const { return get_accel().x; } double Gps::get_accel_y() const { return get_accel().y; } double Gps::get_accel_z() const { return get_accel().z; }
// ---------------- optical ----------------
Optical::Optical(const std::uint8_t p) : Device(p, DeviceType::optical) {}
double Optical::get_hue() { return c::optical_get_hue(_port); } double Optical::get_saturation() { return c::optical_get_saturation(_port); } double Optical::get_brightness() { return c::optical_get_brightness(_port); } I32 Optical::get_proximity() { return c::optical_get_proximity(_port); }
I32 Optical::set_led_pwm(uint8_t v) { return c::optical_set_led_pwm(_port, v); } I32 Optical::get_led_pwm() { return c::optical_get_led_pwm(_port); } pros::c::optical_rgb_s_t Optical::get_rgb() { return c::optical_get_rgb(_port); } pros::c::optical_raw_s_t Optical::get_raw() { return c::optical_get_raw(_port); }
pros::c::optical_direction_e_t Optical::get_gesture() { return c::optical_get_gesture(_port); } pros::c::optical_gesture_s_t Optical::get_gesture_raw() { return c::optical_get_gesture_raw(_port); } I32 Optical::enable_gesture() { return c::optical_enable_gesture(_port); } I32 Optical::disable_gesture() { return c::optical_disable_gesture(_port); }
double Optical::get_integration_time() { return c::optical_get_integration_time(_port); } I32 Optical::set_integration_time(double t) { return c::optical_set_integration_time(_port, t); }
// ---------------- vision ----------------
Vision::Vision(std::uint8_t p, vision_zero_e_t z) : Device(p, DeviceType::vision) { st().cam[p].zero = z; }
I32 Vision::clear_led() const { return 1; } I32 Vision::get_exposure() const { return st().cam[_port].exposure; } I32 Vision::get_white_balance() const { return st().cam[_port].white; } I32 Vision::set_auto_white_balance(const std::uint8_t) const { return 1; } I32 Vision::set_exposure(const std::uint8_t e) const { st().cam[_port].exposure = e; return 1; } I32 Vision::set_led(const I32) const { return 1; } I32 Vision::set_white_balance(const I32 v) const { st().cam[_port].white = v; return 1; } I32 Vision::set_zero_point(vision_zero_e_t z) const { st().cam[_port].zero = z; return 1; } I32 Vision::set_wifi_mode(const std::uint8_t) const { return 1; }
vision_signature_s_t Vision::signature_from_utility(const I32 id, const I32 a, const I32 b, const I32 c0, const I32 d, const I32 e, const I32 f, const float r, const I32 t) { return c::vision_signature_from_utility(id, a, b, c0, d, e, f, r, t); }
vision_color_code_t Vision::create_color_code(const std::uint32_t a, const std::uint32_t b, const std::uint32_t c0, const std::uint32_t d, const std::uint32_t e) const { return c::vision_create_color_code(_port, a, b, c0, d, e); }
vision_object_s_t Vision::get_by_size(const std::uint32_t i) const { return c::vision_get_by_size(_port, i); } vision_object_s_t Vision::get_by_sig(const std::uint32_t i, const std::uint32_t s) const { return c::vision_get_by_sig(_port, i, s); } vision_object_s_t Vision::get_by_code(const std::uint32_t i, const vision_color_code_t k) const { return c::vision_get_by_code(_port, i, k); }
I32 Vision::get_object_count() const { return c::vision_get_object_count(_port); } vision_signature_s_t Vision::get_signature(const std::uint8_t i) const { return c::vision_get_signature(_port, i); } I32 Vision::set_signature(const std::uint8_t i, vision_signature_s_t* const s) const { return c::vision_set_signature(_port, i, s); }
I32 Vision::read_by_size(const std::uint32_t i, const std::uint32_t n, vision_object_s_t* const o) const { return c::vision_read_by_size(_port, i, n, o); } I32 Vision::read_by_sig(const std::uint32_t i, const std::uint32_t s, const std::uint32_t n, vision_object_s_t* const o) const { return c::vision_read_by_sig(_port, i, s, n, o); } int32_t Vision::read_by_code(const std::uint32_t i, const vision_color_code_t k, const std::uint32_t n, vision_object_s_t* const o) const { return c::vision_read_by_code(_port, i, k, n, o); }
I32 Vision::print_signature(const vision_signature_s_t s) { return c::vision_print_signature(s); }
// ---------------- controller ----------------
Controller::Controller(controller_id_e_t id) : _id(id) {}
I32 Controller::is_connected() { return c::controller_is_connected(_id); } I32 Controller::get_analog(controller_analog_e_t a) { return c::controller_get_analog(_id, a); }
I32 Controller::get_battery_capacity() { return 100; } I32 Controller::get_battery_level() { return 100; }
I32 Controller::get_digital(controller_digital_e_t b) { return c::controller_get_digital(_id, b); }
I32 Controller::get_digital_new_press(controller_digital_e_t b) { return c::controller_get_digital_new_press(_id, b); } I32 Controller::get_digital_new_release(controller_digital_e_t b) { return c::controller_get_digital_new_release(_id, b); }
I32 Controller::set_text(std::uint8_t l, std::uint8_t c0, const char* s) { return c::controller_set_text(_id, l, c0, s); } I32 Controller::set_text(std::uint8_t l, std::uint8_t c0, const std::string& s) { return c::controller_set_text(_id, l, c0, s.c_str()); }
I32 Controller::clear_line(std::uint8_t l) { return c::controller_clear_line(_id, l); } I32 Controller::rumble(const char* r) { return c::controller_rumble(_id, r); } I32 Controller::clear() { for (int i = 0; i < 3; i++) clear_line((std::uint8_t)i); return 1; }
}
namespace c { extern "C" {
static uint32_t bit(int b) { return 1u << (b - E_CONTROLLER_DIGITAL_L1); }
int32_t controller_is_connected(controller_id_e_t id) { return id == E_CONTROLLER_MASTER; }
int32_t controller_get_analog(controller_id_e_t id, controller_analog_e_t a) { busy(); return id == E_CONTROLLER_MASTER && st().mode == 2 ? st().axes[a] : 0; }
int32_t controller_get_digital(controller_id_e_t id, controller_digital_e_t b) { busy(); return id == E_CONTROLLER_MASTER && st().mode == 2 && (st().buttons & bit(b)) ? 1 : 0; }
int32_t controller_get_digital_new_press(controller_id_e_t id, controller_digital_e_t b) { if (!controller_get_digital(id, b)) return 0; if (st().pressSeen & bit(b)) return 0; st().pressSeen |= bit(b); return 1; }
int32_t controller_get_digital_new_release(controller_id_e_t id, controller_digital_e_t b) { busy(); if (id != E_CONTROLLER_MASTER || (st().buttons & bit(b)) || !(st().prev & bit(b)) || (st().releaseSeen & bit(b))) return 0; st().releaseSeen |= bit(b); return 1; }
int32_t controller_get_battery_capacity(controller_id_e_t) { return 100; }
int32_t controller_get_battery_level(controller_id_e_t) { return 100; }
int32_t controller_set_text(controller_id_e_t, uint8_t l, uint8_t col, const char* s) { if (l > 2) return PROS_ERR; auto& t = st().ctl[l]; if (t.size() < col) t.resize(col, ' '); t = t.substr(0, col) + s; st().lcdDirty = true; return 1; }
int32_t controller_print(controller_id_e_t id, uint8_t l, uint8_t col, const char* f, ...) { va_list a; va_start(a, f); auto s = vfmt(f, a); va_end(a); return controller_set_text(id, l, col, s.c_str()); }
int32_t controller_clear_line(controller_id_e_t, uint8_t l) { if (l < 3) st().ctl[l].clear(); st().lcdDirty = true; return 1; }
int32_t controller_clear(controller_id_e_t id) { for (int i = 0; i < 3; i++) controller_clear_line(id, (uint8_t)i); return 1; }
int32_t controller_rumble(controller_id_e_t, const char* r) { sim::log(std::string("[controller] rumble ") + r); return 1; }
uint8_t competition_get_status(void) { return (st().mode == 0 ? 1 : 0) | (st().mode == 1 ? 2 : 0) | 4; }
uint8_t competition_is_disabled(void) { return st().mode == 0; } uint8_t competition_is_autonomous(void) { return st().mode == 1; } uint8_t competition_is_connected(void) { return 1; }
int32_t battery_get_voltage(void) { return (int32_t)st().battMv; } double battery_get_capacity(void) { return st().battPct; } double battery_get_temperature(void) { return 25; } int32_t battery_get_current(void) { return 1000; }
int32_t usd_is_installed(void) { return 0; }
}}
namespace battery { double get_capacity() { return st().battPct; } int32_t get_voltage() { return (int32_t)st().battMv; } double get_temperature() { return 25; } int32_t get_current() { return 1000; } }
namespace competition { std::uint8_t get_status() { return c::competition_get_status(); } std::uint8_t is_autonomous() { return st().mode == 1; } std::uint8_t is_connected() { return 1; } std::uint8_t is_disabled() { return st().mode == 0; } std::uint8_t is_field_control() { return 1; } std::uint8_t is_competition_switch() { return 0; } }
namespace usd { std::int32_t is_installed() { return 0; } }
// ---------------- ADI ----------------
static int ap(int p) { return p >= 'a' && p <= 'h' ? p - 'a' + 1 : p >= 'A' && p <= 'H' ? p - 'A' + 1 : p >= 1 && p <= 8 ? p : 0; }
static int32_t aset(int s, int p, double v) { int i = ap(p); if (!i || s < 1 || s > 22) { errno = ENXIO; return PROS_ERR; } st().adi[s][i] = v; st().adiOut[s][i] = true; return 1; }
static double aget(int s, int p) { busy(); int i = ap(p); if (!i || s < 1 || s > 22) { errno = ENXIO; return PROS_ERR; } if (!st().adiIn[s][i] && !st().adiOut[s][i] && st().now) sim::warn_once("Nothing is plugged into 3-wire port " + std::string(1, (char)('A' + i - 1)) + (s == 22 ? "" : " of the expander on port " + std::to_string(s)) + " of the simulated robot."); return st().adi[s][i]; }
static double azero[23][9]; static int32_t acal[23][9]; static bool adown[23][9], arev[23][9]; static double amul[23][9];
static int32_t apress(int s, int p) { bool d = aget(s, p) != 0; int i = ap(p); bool n = d && !adown[s][i]; adown[s][i] = d; return n; }
static double aturn(int s, int p) { int i = ap(p); return (aget(s, p) - azero[s][i]) * (arev[s][i] ? -1 : 1); }
namespace c { extern "C" {
int32_t adi_port_set_value(uint8_t p, int32_t v) { return aset(22, p, v); } int32_t adi_port_get_value(uint8_t p) { return (int32_t)aget(22, p); }
int32_t adi_digital_write(uint8_t p, bool v) { return aset(22, p, v); } int32_t adi_digital_read(uint8_t p) { return aget(22, p) != 0; } int32_t adi_digital_get_new_press(uint8_t p) { return apress(22, p); }
int32_t adi_port_set_config(uint8_t, adi_port_config_e_t) { return 1; } adi_port_config_e_t adi_port_get_config(uint8_t) { return E_ADI_TYPE_UNDEFINED; } int32_t adi_pin_mode(uint8_t, uint8_t) { return 1; }
int32_t adi_analog_read(uint8_t p) { return (int32_t)aget(22, p); } int32_t adi_analog_calibrate(uint8_t p) { delay(500); return acal[22][ap(p)] = (int32_t)aget(22, p); } int32_t adi_analog_read_calibrated(uint8_t p) { return (int32_t)aget(22, p) - acal[22][ap(p)]; } int32_t adi_analog_read_calibrated_HR(uint8_t p) { return adi_analog_read_calibrated(p) * 16; }
adi_encoder_t adi_encoder_init(uint8_t a, uint8_t, bool r) { arev[22][ap(a)] = r; azero[22][ap(a)] = 0; return ap(a); } int32_t adi_encoder_get(adi_encoder_t e) { return (int32_t)aturn(22, e); } int32_t adi_encoder_reset(adi_encoder_t e) { azero[22][e] = aget(22, e); return 1; } int32_t adi_encoder_shutdown(adi_encoder_t) { return 1; }
adi_ultrasonic_t adi_ultrasonic_init(uint8_t a, uint8_t) { return ap(a); } int32_t adi_ultrasonic_get(adi_ultrasonic_t u) { return (int32_t)aget(22, u); } int32_t adi_ultrasonic_shutdown(adi_ultrasonic_t) { return 1; }
adi_gyro_t adi_gyro_init(uint8_t p, double m) { amul[22][ap(p)] = m; azero[22][ap(p)] = aget(22, p); return ap(p); } double adi_gyro_get(adi_gyro_t g) { return 10 * aturn(22, g) * amul[22][g]; /* tenths of a degree, as PROS gives it */ } int32_t adi_gyro_reset(adi_gyro_t g) { azero[22][g] = aget(22, g); return 1; } int32_t adi_gyro_shutdown(adi_gyro_t) { return 1; }
adi_potentiometer_t adi_potentiometer_init(uint8_t p) { return ap(p); } adi_potentiometer_t adi_potentiometer_type_init(uint8_t p, adi_potentiometer_type_e_t t) { amul[22][ap(p)] = t == E_ADI_POT_V2 ? 333 : 250; return ap(p); } double adi_potentiometer_get_angle(adi_potentiometer_t p) { return aget(22, p) / 4095 * (amul[22][p] ? amul[22][p] : 250); }
}}
namespace adi {
Port::Port(std::uint8_t p, adi_port_config_e_t) : _smart_port(22), _adi_port((std::uint8_t)ap(p)) {} Port::Port(ext_adi_port_pair_t p, adi_port_config_e_t) : _smart_port(p.first), _adi_port((std::uint8_t)ap(p.second)) {}
std::int32_t Port::get_config() const { return 0; } std::int32_t Port::set_config(adi_port_config_e_t) const { return 1; } std::int32_t Port::get_value() const { return (std::int32_t)aget(_smart_port, _adi_port); } std::int32_t Port::set_value(std::int32_t v) const { return aset(_smart_port, _adi_port, v); }
ext_adi_port_tuple_t Port::get_port() const { return {_smart_port, _adi_port, PROS_ERR_BYTE}; }
DigitalOut::DigitalOut(std::uint8_t p, bool i) : Port(p, E_ADI_DIGITAL_OUT) { set_value(i); } DigitalOut::DigitalOut(ext_adi_port_pair_t p, bool i) : Port(p, E_ADI_DIGITAL_OUT) { set_value(i); }
AnalogOut::AnalogOut(std::uint8_t p) : Port(p, E_ADI_ANALOG_OUT) {} AnalogOut::AnalogOut(ext_adi_port_pair_t p) : Port(p, E_ADI_ANALOG_OUT) {}
DigitalIn::DigitalIn(std::uint8_t p) : Port(p, E_ADI_DIGITAL_IN) {} DigitalIn::DigitalIn(ext_adi_port_pair_t p) : Port(p, E_ADI_DIGITAL_IN) {} std::int32_t DigitalIn::get_new_press() const { return apress(_smart_port, _adi_port); }
AnalogIn::AnalogIn(std::uint8_t p) : Port(p, E_ADI_ANALOG_IN) {} AnalogIn::AnalogIn(ext_adi_port_pair_t p) : Port(p, E_ADI_ANALOG_IN) {}
std::int32_t AnalogIn::calibrate() const { c::delay(500); return acal[_smart_port][_adi_port] = get_value(); } std::int32_t AnalogIn::get_value_calibrated() const { return get_value() - acal[_smart_port][_adi_port]; } std::int32_t AnalogIn::get_value_calibrated_HR() const { return get_value_calibrated() * 16; }
Encoder::Encoder(std::uint8_t a, std::uint8_t b, bool r) : Port(a, E_ADI_LEGACY_ENCODER), _port_pair((std::uint8_t)ap(a), (std::uint8_t)ap(b)) { arev[_smart_port][_adi_port] = r; } Encoder::Encoder(ext_adi_port_tuple_t t, bool r) : Port(ext_adi_port_pair_t{std::get<0>(t), std::get<1>(t)}, E_ADI_LEGACY_ENCODER), _port_pair((std::uint8_t)ap(std::get<1>(t)), (std::uint8_t)ap(std::get<2>(t))) { arev[_smart_port][_adi_port] = r; }
std::int32_t Encoder::reset() const { azero[_smart_port][_adi_port] = aget(_smart_port, _adi_port); return 1; } std::int32_t Encoder::get_value() const { return (std::int32_t)aturn(_smart_port, _adi_port); } ext_adi_port_tuple_t Encoder::get_port() const { return {_smart_port, _port_pair.first, _port_pair.second}; }
Ultrasonic::Ultrasonic(std::uint8_t a, std::uint8_t) : Port(a, E_ADI_LEGACY_ULTRASONIC) {} Ultrasonic::Ultrasonic(ext_adi_port_tuple_t t) : Port(ext_adi_port_pair_t{std::get<0>(t), std::get<1>(t)}, E_ADI_LEGACY_ULTRASONIC) {} std::int32_t Ultrasonic::get_value() const { return Port::get_value(); }
Gyro::Gyro(std::uint8_t p, double m) : Port(p, E_ADI_LEGACY_GYRO) { amul[_smart_port][_adi_port] = m; } Gyro::Gyro(ext_adi_port_pair_t p, double m) : Port(p, E_ADI_LEGACY_GYRO) { amul[_smart_port][_adi_port] = m; } double Gyro::get_value() const { return 10 * aturn(_smart_port, _adi_port) * amul[_smart_port][_adi_port]; } std::int32_t Gyro::reset() const { azero[_smart_port][_adi_port] = aget(_smart_port, _adi_port); return 1; }
Potentiometer::Potentiometer(std::uint8_t p, adi_potentiometer_type_e_t t) : AnalogIn(p) { amul[_smart_port][_adi_port] = t == E_ADI_POT_V2 ? 333 : 250; } Potentiometer::Potentiometer(ext_adi_port_pair_t p, adi_potentiometer_type_e_t t) : AnalogIn(p) { amul[_smart_port][_adi_port] = t == E_ADI_POT_V2 ? 333 : 250; } double Potentiometer::get_angle() const { return get_value() / 4095.0 * amul[_smart_port][_adi_port]; }
Led::Led(std::uint8_t p, std::uint32_t n) : Port(p), _buffer(n) {} Led::Led(ext_adi_port_pair_t p, std::uint32_t n) : Port(p), _buffer(n) {} std::uint32_t& Led::operator[](size_t i) { return _buffer[i]; } std::int32_t Led::clear_all() { return set_all(0); } std::int32_t Led::clear() { return set_all(0); } std::int32_t Led::update() const { return 1; } std::int32_t Led::set_all(uint32_t c0) { for (auto& x : _buffer) x = c0; return 1; } std::int32_t Led::set_pixel(uint32_t c0, uint32_t i) { if (i >= _buffer.size()) return PROS_ERR; _buffer[i] = c0; return 1; } std::int32_t Led::clear_pixel(uint32_t i) { return set_pixel(0, i); } std::int32_t Led::length() { return (std::int32_t)_buffer.size(); }
Pneumatics::Pneumatics(std::uint8_t p, bool e, bool low) : DigitalOut(p, e ^ low), state(e), extended_is_low(low) {} Pneumatics::Pneumatics(ext_adi_port_pair_t p, bool e, bool low) : DigitalOut(p, e ^ low), state(e), extended_is_low(low) {}
std::int32_t Pneumatics::extend() { state = true; return set_value(!extended_is_low); } std::int32_t Pneumatics::retract() { state = false; return set_value(extended_is_low); } std::int32_t Pneumatics::toggle() { return state ? retract() : extend(); } bool Pneumatics::is_extended() const { return state; }
}
}
