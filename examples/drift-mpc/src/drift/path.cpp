#include "drift/path.hpp"

#include <algorithm>
#include <cmath>

namespace drift {
namespace {
float wrap(float a) {
  while (a > kPi) a -= 2 * kPi;
  while (a < -kPi) a += 2 * kPi;
  return a;
}
}  // namespace

bool DriftPath::build(const Waypoint* p, int n, const RobotModel& robot, const PathLimits& lim) {
  count_ = 0;
  if (n < 2 || n > kMaxWaypoints) return false;

  // Cubic spline by distance between the points. Its curvature has no jumps, so neither has the turning speed.
  // The slopes at the points solve a tridiagonal system; the ends are left free to be straight.
  static float mx[kMaxWaypoints], my[kMaxWaypoints], up[kMaxWaypoints];
  auto chord = [&](int i) { return std::max(1e-3f, std::hypot(p[i + 1].x - p[i].x, p[i + 1].y - p[i].y)); };
  for (int i = 0; i < n; i++) {
    float lo = 0, di = 2, hi = 1, rx, ry;
    if (i == 0 || i == n - 1) {
      const int k = i ? n - 2 : 0;
      if (i) lo = 1, hi = 0;
      rx = 3 * (p[k + 1].x - p[k].x) / chord(k);
      ry = 3 * (p[k + 1].y - p[k].y) / chord(k);
    } else {
      const float a = chord(i - 1), b = chord(i);
      lo = b;
      di = 2 * (a + b);
      hi = a;
      rx = 3 * (b * (p[i].x - p[i - 1].x) / a + a * (p[i + 1].x - p[i].x) / b);
      ry = 3 * (b * (p[i].y - p[i - 1].y) / a + a * (p[i + 1].y - p[i].y) / b);
    }
    const float q = 1.f / (di - (i ? lo * up[i - 1] : 0));
    up[i] = hi * q;
    mx[i] = (rx - (i ? lo * mx[i - 1] : 0)) * q;
    my[i] = (ry - (i ? lo * my[i - 1] : 0)) * q;
  }
  for (int i = n - 2; i >= 0; i--) {
    mx[i] -= up[i] * mx[i + 1];
    my[i] -= up[i] * my[i + 1];
  }

  // Walk the curve twice: once to measure it, once to place evenly spaced samples that end exactly on the last point.
  auto walk = [&](auto visit) {
    for (int i = 0; i < n - 1; i++) {
      const float L = chord(i);
      const int fine = std::max(8, static_cast<int>(L * 8));
      for (int j = 1; j <= fine; j++) {
        const float u = static_cast<float>(j) / fine, u2 = u * u, u3 = u2 * u;
        const float h0 = 2 * u3 - 3 * u2 + 1, h1 = (u3 - 2 * u2 + u) * L, h2 = 3 * u2 - 2 * u3, h3 = (u3 - u2) * L;
        visit(h0 * p[i].x + h1 * mx[i] + h2 * p[i + 1].x + h3 * mx[i + 1], h0 * p[i].y + h1 * my[i] + h2 * p[i + 1].y + h3 * my[i + 1]);
      }
    }
  };
  float px = p[0].x, py = p[0].y, total = 0;
  walk([&](float x, float y) {
    total += std::hypot(x - px, y - py);
    px = x;
    py = y;
  });
  const int steps = static_cast<int>(std::lround(total));
  if (steps < 4 || steps >= kMaxPoints) return false;
  const float gap = total / steps;
  step_ = gap * kInch;
  px = p[0].x;
  py = p[0].y;
  x_[0] = px * kInch;
  y_[0] = py * kInch;
  count_ = 1;
  float gone = 0;
  walk([&](float x, float y) {
    const float d = std::hypot(x - px, y - py);
    while (count_ < steps && gone + d >= count_ * gap) {
      const float f = (count_ * gap - gone) / d;
      x_[count_] = (px + f * (x - px)) * kInch;
      y_[count_++] = (py + f * (y - py)) * kInch;
    }
    gone += d;
    px = x;
    py = y;
  });
  x_[steps] = p[n - 1].x * kInch;
  y_[steps] = p[n - 1].y * kInch;
  count_ = steps + 1;

  static float curvature[kMaxPoints], along[kMaxPoints], work[kMaxPoints];
  const int last = count_ - 1;
  // Weighted average over `half` samples to each side, more in the middle. Near the ends the window shrinks.
  auto smooth = [&](float* v, auto half) {
    for (int i = 0; i <= last; i++) {
      const int h = std::min({static_cast<int>(half(i)), i, last - i});
      float sum = 0, weight = 0;
      for (int j = -h; j <= h; j++) {
        const float w = h + 1 - std::abs(j);
        sum += w * v[i + j];
        weight += w;
      }
      work[i] = sum / weight;
    }
    std::copy(work, work + count_, v);
  };

  for (int i = 0; i <= last; i++) {
    const int a = std::max(0, i - 1), b = std::min(last, i + 1);
    const float t = std::atan2(y_[b] - y_[a], x_[b] - x_[a]);
    tangent_[i] = i == 0 ? t : tangent_[i - 1] + wrap(t - tangent_[i - 1]);
  }
  for (int i = 0; i <= last; i++) {
    const int a = std::max(0, i - 2), b = std::min(last, i + 2);
    curvature[i] = (tangent_[b] - tangent_[a]) / ((b - a) * step_);
  }
  smooth(curvature, [](int) { return 3; });

  // Sliding at slip b, the wheels pull with their full friction f across the nose and the wheels push along it. The push
  // that keeps the speed steady is f tan(b), and together they turn the robot with f / cos(b). So the largest drift angle
  // also sets the hardest corner the robot can hold.
  const float hold = 0.9f * (robot.rollerDrag + robot.treadGrip) * kGravity, inertia = robot.mass + robot.spinMass;
  const float free = 12.f / robot.voltsPerSpeed();  // wheel speed at 12 V, m/s
  const float vmax = std::min(lim.maxSpeed * kInch, 0.86f * free);
  // Rubber holds several times more than rollers, so there the motors set the limit: what they can add along the nose,
  // and, when the rubber is not in the middle of the robot, the twist they have to hold against it.
  const bool rubber = robot.treadGrip > 0;
  const float arm = std::fabs(robot.treadFront + robot.treadBack) / 2, slideMax = hold / std::cos(lim.maxSlip * kPi / 180);
  auto side = [&](float v) {
    if (!rubber) return std::min(lim.cornering * kInch, slideMax);
    const float push = std::min(2 * robot.sideGrip(), robot.totalPush(v));
    float a = std::min(slideMax, std::hypot(hold, 0.6f * push / robot.mass));
    if (arm > 0.01f) a = std::min(a, 0.5f * push * robot.halfTrack / (arm * robot.mass));
    return a * lim.cornering / 80.f;
  };
  auto corner = [&](int i) { return std::fabs(curvature[i]) * speed_[i] * speed_[i]; };
  for (int i = 0; i <= last; i++) {
    const float k = std::max(1e-3f, std::fabs(curvature[i]));
    // The outer wheels go round a bigger circle and must not run out of speed.
    const float top = rubber ? std::min(vmax, 0.9f * free / (1 + robot.halfTrack * k)) : vmax;
    float v = top;
    for (int j = 0; j < 12; j++) v = 0.5f * (v + std::min(top, std::sqrt(side(v) / k)));  // the limit itself depends on the speed
    speed_[i] = v;
  }
  smooth(speed_, [](int) { return 4; });
  speed_[0] = speed_[last] = 0;
  // Speeding up: what the motors have left at this speed. Slowing down: hard on the straights, but in a corner the nose
  // points across the path, so there only the sideways friction brakes.
  for (int i = 1; i <= last; i++) {
    const float v = speed_[i - 1], outer = rubber ? v * (1 + robot.halfTrack * std::fabs(curvature[i - 1])) : v;
    const float most = std::min(lim.maxAccel * kInch, 0.8f * robot.totalPush(outer) / inertia);
    const float a = most * std::sqrt(std::max(0.15f, 1 - corner(i - 1) / side(v)));
    speed_[i] = std::min(speed_[i], std::sqrt(v * v + 2 * step_ * a));
  }
  for (int i = last - 1; i >= 0; i--) {
    const float v = speed_[i + 1], used = corner(i + 1) / side(v);
    const float a = rubber ? 0.9f * lim.maxAccel * kInch * std::sqrt(std::max(0.15f, 1 - used * used))
                           : hold + 0.75f * lim.maxAccel * kInch * std::max(0.f, 1 - corner(i + 1) / (2.5f * hold));
    speed_[i] = std::min(speed_[i], std::sqrt(v * v + 2 * step_ * a));
  }

  // Drift angle: push and friction together have to give exactly the acceleration the path asks for.
  for (int i = 0; i <= last; i++) {
    const int a = std::max(0, i - 1), b = std::min(last, i + 1);
    along[i] = (speed_[b] * speed_[b] - speed_[a] * speed_[a]) / (2 * (b - a) * step_);
  }
  smooth(along, [](int) { return 4; });
  const float most = lim.maxSlip * kPi / 180;
  for (int i = 0; i <= last; i++) {
    const float across = corner(i), forward = std::max(0.f, along[i]), all = std::hypot(across, forward);
    const float push = std::sqrt(std::max(0.f, all * all - hold * hold));
    const float b = std::clamp(std::atan2(across, forward) - std::atan2(hold, push), 0.f, most);
    slip_[i] = curvature[i] > 0 ? b : -b;
  }
  // The nose needs time to swing round, so it starts before the corner does: average over a fifth of a second each way.
  for (int pass = 0; pass < 2; pass++) smooth(slip_, [&](int i) { return 1.5f + lim.swing * speed_[i] / step_; });
  for (int i = 0; i <= last; i++) {
    const int a = std::max(0, i - 1), b = std::min(last, i + 1);
    turn_[i] = (tangent_[b] + slip_[b] - tangent_[a] - slip_[a]) / ((b - a) * step_);
  }
  return true;
}

Reference DriftPath::at(float s) const {
  const float u = std::clamp(s / step_, 0.f, static_cast<float>(count_ - 1));
  const int i = std::min(static_cast<int>(u), count_ - 2);
  const float f = u - i;
  auto mix = [&](const float* a) { return a[i] + (a[i + 1] - a[i]) * f; };
  return {mix(x_), mix(y_), mix(tangent_), mix(slip_), std::sqrt(speed_[i] * speed_[i] * (1 - f) + speed_[i + 1] * speed_[i + 1] * f), mix(turn_)};
}

float DriftPath::nearest(float x, float y, float from) const {
  const int start = std::max(0, static_cast<int>(from / step_) - 6), end = std::min(count_ - 1, start + 24);
  int best = start;
  float d = 1e9f;
  for (int i = start; i <= end; i++) {
    const float dx = x_[i] - x, dy = y_[i] - y, q = dx * dx + dy * dy;
    if (q < d) { d = q; best = i; }
  }
  const float along = (x - x_[best]) * std::cos(tangent_[best]) + (y - y_[best]) * std::sin(tangent_[best]);
  return std::clamp(best * step_ + std::clamp(along, -step_, step_), 0.f, length());
}

}  // namespace drift
