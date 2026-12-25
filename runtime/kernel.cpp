#include "kernel.hpp"
#include <algorithm>
#include <condition_variable>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <list>
#include <mutex>
#include <set>
#include <sstream>
#include <thread>
#include <unistd.h>
#ifdef __APPLE__
#include <libproc.h>
#endif
#include <vector>
#include "pros/rtos.h"
extern "C" {
__attribute__((weak)) void initialize(void) {}
__attribute__((weak)) void competition_initialize(void) {}
__attribute__((weak)) void disabled(void) {}
__attribute__((weak)) void autonomous(void) {}
__attribute__((weak)) void opcontrol(void) {}
}
namespace sim {
State& st() { static State s; return s; }
struct Mtx;
struct Task {
  void (*fn)(void*) = nullptr; void* arg = nullptr; std::string name; uint32_t prio = 8;
  uint64_t seq = 0; uint64_t wake = 0; bool started = false, dead = false, suspended = false, waitNotify = false; Mtx* waitMtx = nullptr;
  uint32_t note = 0; std::condition_variable cv;
};
struct Mtx { Task* owner = nullptr; int depth = 0; bool recursive = false; };
constexpr uint64_t NEVER = ~0ull;
struct Kernel { std::mutex m; std::condition_variable host; std::list<Task*> tasks; Task* running = nullptr; uint64_t seq = 1; uint32_t calls = 0; std::set<std::string> warned; std::vector<std::string> logs;
  uint64_t clock = 0, mark = 0, slice = 0; }; // Brain time in microseconds, instruction count when charging last stopped, time this task has computed without a delay
static Kernel& k() { static Kernel* x = new Kernel; return *x; }

void log(const std::string& s) { k().logs.push_back(s); }
void warn_once(const std::string& s) { if (k().warned.insert(s).second) log("[sim] " + s); }

// ---- processor time ----
// Robot code is charged for the work it does, so a loop that is too slow for the V5 is too slow here. The Mac counts the
// instructions a task really ran, which repeats exactly from run to run however busy the Mac is. One of them stands for
// kBrainUs of the Brain's 667 MHz Cortex-A9. See README for how that was measured.
constexpr double kBrainUs = 3.0 /* Brain instructions for each of the Mac's, in float maths */ * 2.2 /* cycles each, cautious */ / 667.0;
static uint64_t counted() {
#ifdef __APPLE__
  rusage_info_v4 r; if (!proc_pid_rusage(getpid(), RUSAGE_INFO_V4, (rusage_info_t*)&r)) return r.ri_instructions;
#endif
  return 0;
}
static uint64_t meter() { static const uint64_t c = [] { uint64_t best = ~0ull; for (int i = 0; i < 16; i++) { uint64_t a = counted(), b = counted(); best = std::min(best, b - a); } return best; }(); return c; } // what counting itself costs
/** Adds the work since the last call to the Brain's clock. */
static void charge() {
  auto& K = k(); if (!K.running) return; const uint64_t own = meter(), n = counted(), d = n > K.mark + own ? n - K.mark - own : 0; const uint64_t us = (uint64_t)(d * kBrainUs + 0.5);
  K.clock += us; K.slice += us; st().now = (uint32_t)(K.clock / 1000); K.mark = counted();
}
static void yield_locked(std::unique_lock<std::mutex>& l, Task* t) { // hand control back to the scheduler. Callers charge first, so waits count from when the work was done
  auto& K = k(); K.calls = 0; K.running = nullptr; K.host.notify_one();
  t->cv.wait(l, [&] { return K.running == t; });
}
static Task* spawn(void (*fn)(void*), void* arg, uint32_t prio, const char* name) {
  auto& K = k(); auto* t = new Task; t->fn = fn; t->arg = arg; t->prio = prio; t->name = name ? name : ""; t->seq = K.seq++; t->wake = st().now; K.tasks.push_back(t); return t;
}
void sleep(uint32_t ms) {
  auto& K = k(); Task* t = K.running;
  if (!t) { st().now += ms; return; } // global constructors run before the scheduler exists
  charge(); std::unique_lock l(K.m); t->wake = (uint64_t)st().now + ms; t->seq = K.seq++; yield_locked(l, t);
}
void busy() { if (++k().calls > 2000) sleep(1); }

static void start_thread(Task* t) {
  t->started = true;
  std::thread([t] {
    auto& K = k(); { std::unique_lock l(K.m); t->cv.wait(l, [&] { return K.running == t; }); }
    try { t->fn(t->arg); } catch (const std::exception& e) { log(std::string("[crash] Task threw an exception: ") + e.what()); }
    charge(); std::unique_lock l(K.m); t->dead = true; K.running = nullptr; K.host.notify_one();
  }).detach();
}
static MotorCfg out[23]; static bool held = false; // what the motors have been told; `held`: a task was still computing when the last 10 ms ended
static void run_until(uint32_t end) {
  auto& K = k(); auto& s = st(); const uint64_t stop = (uint64_t)end * 1000;
  for (;;) {
    if (K.clock >= stop) return; // still busy with work it started earlier
    if (held) { std::copy(s.mcfg, s.mcfg + 23, out); held = false; }
    Task* best = nullptr; uint64_t next = NEVER;
    for (auto* t : K.tasks) {
      if (t->dead || t->suspended) continue;
      if (t->waitMtx && !t->waitMtx->owner) t->wake = s.now;
      if (t->wake <= s.now) { if (!best || t->prio > best->prio || (t->prio == best->prio && t->seq < best->seq)) best = t; }
      else if (t->wake < next) next = t->wake;
    }
    if (best) {
      std::unique_lock l(K.m); if (!best->started) start_thread(best);
      K.slice = 0; K.mark = counted(); K.running = best; best->cv.notify_one();
      if (!K.host.wait_for(l, std::chrono::seconds(3), [&] { return K.running == nullptr; })) {
        std::string msg = "l [hang] Task \"" + best->name + "\" ran for 3 seconds without calling pros::delay. On the robot this starves every other task.\nE\n";
        (void)!write(3, msg.data(), msg.size()); _exit(3);
      }
      if (K.slice > 10000) warn_once("Task \"" + best->name + "\" computed for " + std::to_string(K.slice / 1000) + " ms without a delay. The Brain does nothing else in that time, so sensors and motors wait.");
      if (K.clock <= stop) std::copy(s.mcfg, s.mcfg + 23, out); else held = true; // commands reach the motors once the work is done
      continue;
    }
    K.tasks.remove_if([](Task* t) { return t->dead; });
    if (next >= end) { s.now = end; K.clock = std::max(K.clock, stop); return; }
    s.now = (uint32_t)next; K.clock = std::max(K.clock, next * 1000);
  }
}
static void enc(std::ostream& o, const std::string& s) { for (char c : s) o << (c == '\n' ? ' ' : c); }
static void call_disabled(void*) { disabled(); }
static void call_auton(void*) { autonomous(); }
static void call_op(void*) { opcontrol(); }
static void call_init(void*) { initialize(); if (st().mode == 0) competition_initialize(); }
static void on_crash(int sig) {
  const char* m = sig == SIGSEGV || sig == SIGBUS ? "l [crash] Memory access fault (a data abort on the V5).\nE\n" : "l [crash] The program aborted.\nE\n";
  (void)!write(3, m, strlen(m)); _exit(4);
}
} // namespace sim

int main() {
  using namespace sim; auto& s = st(); auto& K = k();
  for (int g : {SIGSEGV, SIGBUS, SIGABRT, SIGFPE, SIGILL}) signal(g, on_crash);
  setvbuf(stdout, nullptr, _IOLBF, 0);
  Task* init = nullptr; Task* comp = nullptr; int active = -1; uint32_t tick = 0; std::string line; CamIn* cam = nullptr;
  while (std::getline(std::cin, line)) {
    std::istringstream in(line); char c; in >> c;
    if (c == 'S') { in >> tick >> s.mode; K.clock = std::max(K.clock, (uint64_t)tick * 1000); s.now = (uint32_t)(K.clock / 1000); for (int& a : s.axes) in >> a; s.prev = s.buttons; in >> s.buttons >> s.battMv >> s.battPct;
      s.pressSeen &= s.buttons; s.releaseSeen &= ~s.buttons; }
    else if (c == 'M') { int p; in >> p; auto& m = s.min[p]; m.present = true; in >> m.rated >> m.deg >> m.rpm >> m.mA >> m.torque >> m.temp >> m.mV; }
    else if (c == 'I') { int p; in >> p; auto& i = s.imu[p]; i.present = true; in >> i.rot >> i.pitch >> i.roll >> i.g[0] >> i.g[1] >> i.g[2] >> i.a[0] >> i.a[1] >> i.a[2]; }
    else if (c == 'R') { int p; in >> p; auto& r = s.rot[p]; r.present = true; in >> r.cdeg >> r.vel; }
    else if (c == 'D') { int p; in >> p; auto& d = s.dist[p]; d.present = true; in >> d.mm >> d.conf >> d.size >> d.vel; }
    else if (c == 'G') { int p; in >> p; auto& g = s.gps[p]; g.present = true; in >> g.x >> g.y >> g.heading >> g.err >> g.pitch >> g.roll >> g.g[0] >> g.g[1] >> g.g[2] >> g.a[0] >> g.a[1] >> g.a[2]; }
    else if (c == 'O') { int p; in >> p; auto& q = s.opt[p]; q.present = true; in >> q.hue >> q.sat >> q.bright >> q.prox >> q.r >> q.g >> q.b >> q.lit; }
    else if (c == 'V') { int p, n; in >> p; cam = &s.cam[p]; cam->present = true; in >> cam->ai >> n; cam->blobs.clear(); }
    else if (c == 'B' && cam) { Blob q; in >> q.kind >> q.id >> q.r >> q.g >> q.b >> q.x >> q.y >> q.w >> q.h; if (q.kind == 2) for (double& v : q.tag) in >> v; cam->blobs.push_back(q); }
    else if (c == 'A') { int p, i; in >> p >> i; if (p > 0 && p < 23 && i > 0 && i < 9) { in >> s.adi[p][i]; s.adiIn[p][i] = true; } }
    else if (c == 'Q') break;
    else if (c == 'E') {
      if (!init) init = spawn(call_init, nullptr, 8, "initialize");
      if (init->dead && active != s.mode) { // like the V5: stop the old mode's task, start the new one
        if (comp) comp->dead = true;
        active = s.mode; comp = spawn(active == 0 ? call_disabled : active == 1 ? call_auton : call_op, nullptr, 8, active == 0 ? "disabled" : active == 1 ? "autonomous" : "opcontrol");
      }
      run_until(tick + 10);
      std::ostringstream o;
      for (int p = 1; p <= 21; p++) if (out[p].used) { auto& m = out[p]; o << "m " << p << ' ' << m.mode << ' ' << m.value << ' ' << m.vel << ' ' << m.mALimit << '\n'; }
      for (int p = 1; p <= 22; p++) for (int i = 1; i <= 8; i++) if (s.adiOut[p][i]) o << "a " << p << ' ' << i << ' ' << s.adi[p][i] << '\n';
      if (s.lcdDirty) { for (int i = 0; i < 8; i++) { o << "t " << i << ' '; enc(o, s.lcd[i]); o << '\n'; } for (int i = 0; i < 3; i++) { o << "c " << i << ' '; enc(o, s.ctl[i]); o << '\n'; } s.lcdDirty = false; }
      for (auto& x : K.logs) { o << "l "; enc(o, x); o << '\n'; } K.logs.clear();
      o << "i " << (init->dead ? 1 : 0) << "\nE\n";
      std::cout.flush(); std::string b = o.str(); size_t off = 0; while (off < b.size()) { ssize_t n = write(3, b.data() + off, b.size() - off); if (n <= 0) _exit(1); off += n; }
    }
  }
  std::cout.flush(); _exit(0);
}

extern "C" long sim_unimplemented(const char* name) { sim::busy(); sim::warn_once(std::string(name) + " is not simulated; it returns 0."); return 0; }

// ---------------- pros/rtos.h ----------------
namespace pros::c { extern "C" {
using sim::k; using sim::Mtx; using sim::NEVER; using ST = sim::Task;
uint32_t millis(void) { sim::busy(); sim::charge(); return sim::st().now; }
uint64_t micros(void) { sim::busy(); sim::charge(); return std::max(k().clock, (uint64_t)sim::st().now * 1000); }
void delay(const uint32_t ms) { sim::sleep(ms); }
void task_delay(const uint32_t ms) { sim::sleep(ms); }
void task_delay_until(uint32_t* const prev, const uint32_t d) { sim::charge(); uint32_t t = *prev + d, n = sim::st().now; *prev = t; sim::sleep(t > n ? t - n : 0); }
task_t task_create(task_fn_t f, void* const p, uint32_t prio, const uint16_t, const char* const name) { return sim::spawn(f, p, prio, name); }
static ST* T(task_t t) { return t ? (ST*)t : k().running; }
static void block(ST* t) { std::unique_lock l(k().m); sim::yield_locked(l, t); }
void task_delete(task_t h) { ST* t = T(h); if (!t) return; t->dead = true; if (t == k().running) block(t); }
uint32_t task_get_priority(task_t t) { return T(t)->prio; }
void task_set_priority(task_t t, uint32_t p) { T(t)->prio = p; }
task_state_e_t task_get_state(task_t h) { ST* t = T(h); return t->dead ? E_TASK_STATE_DELETED : t->suspended ? E_TASK_STATE_SUSPENDED : t == k().running ? E_TASK_STATE_RUNNING : t->wake > sim::st().now ? E_TASK_STATE_BLOCKED : E_TASK_STATE_READY; }
void task_suspend(task_t h) { ST* t = T(h); t->suspended = true; if (t == k().running) block(t); }
void task_resume(task_t h) { T(h)->suspended = false; }
uint32_t task_get_count(void) { return (uint32_t)k().tasks.size(); }
char* task_get_name(task_t t) { return T(t)->name.data(); }
task_t task_get_by_name(const char* n) { for (auto* t : k().tasks) if (!t->dead && t->name == n) return t; return nullptr; }
task_t task_get_current() { return k().running; }
static void poke(ST* t) { if (t->waitNotify) { t->waitNotify = false; t->wake = sim::st().now; } }
uint32_t task_notify(task_t h) { ST* t = T(h); t->note++; poke(t); return 1; }
void task_join(task_t h) { ST* t = (ST*)h; while (t && !t->dead) sim::sleep(1); }
uint32_t task_notify_ext(task_t h, uint32_t v, notify_action_e_t a, uint32_t* prev) { ST* t = T(h); if (prev) *prev = t->note;
  if (a == E_NOTIFY_ACTION_BITS) t->note |= v; else if (a == E_NOTIFY_ACTION_INCR) t->note++; else if (a == E_NOTIFY_ACTION_OWRITE) t->note = v; else if (a == E_NOTIFY_ACTION_NO_OWRITE) { if (t->note) return 0; t->note = v; } poke(t); return 1; }
uint32_t task_notify_take(bool clear, uint32_t timeout) { ST* t = k().running; if (!t) return 0;
  if (!t->note && timeout) { t->waitNotify = true; t->wake = timeout == TIMEOUT_MAX ? NEVER : (uint64_t)sim::st().now + timeout; block(t); t->waitNotify = false; }
  uint32_t v = t->note; if (v) t->note = clear ? 0 : v - 1; return v; }
bool task_notify_clear(task_t h) { ST* t = T(h); bool r = t->note; t->note = 0; return r; }
mutex_t mutex_create(void) { return new Mtx; }
mutex_t mutex_recursive_create(void) { auto* m = new Mtx; m->recursive = true; return m; }
bool mutex_take(mutex_t h, uint32_t timeout) {
  auto* m = (Mtx*)h; ST* t = k().running; static ST boot; if (!t) t = &boot;
  if (m->recursive && m->owner == t) { m->depth++; return true; }
  uint64_t end = timeout == TIMEOUT_MAX ? NEVER : (uint64_t)sim::st().now + timeout;
  while (m->owner) {
    if (m->owner->dead) { sim::warn_once("A task was deleted while holding a mutex. On the robot the next take() blocks forever."); }
    if (sim::st().now >= end || t == &boot) return false;
    t->waitMtx = m; t->wake = end; t->seq = k().seq++; block(t); t->waitMtx = nullptr;
  }
  m->owner = t; m->depth = 1; return true;
}
bool mutex_give(mutex_t h) { auto* m = (Mtx*)h; if (!m->owner) return false; if (--m->depth > 0) return true; m->owner = nullptr; return true; }
bool mutex_recursive_take(mutex_t m, uint32_t t) { return mutex_take(m, t); }
bool mutex_recursive_give(mutex_t m) { return mutex_give(m); }
void mutex_delete(mutex_t m) { delete (Mtx*)m; }
}}
