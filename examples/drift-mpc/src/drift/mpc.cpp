#include "drift/mpc.hpp"

#include <algorithm>
#include <cmath>

namespace drift {
namespace {
// Roller friction against sliding speed: full friction once it slides, smooth through zero so it has a derivative.
constexpr float kSoft = 0.05f;  // m/s
inline float slip(float z, float soft = kSoft) { return z / std::sqrt(z * z + soft * soft); }
inline float slipSlope(float z, float soft = kSoft) {
  const float q = 1.f / (z * z + soft * soft);
  return soft * soft * q * std::sqrt(q);
}
}  // namespace

// ---------------------------------------------------------------- model
// u' =  v w + (L + R) / M - rolling drag
// v' = -u w - sideways friction of all axles / m     <- the only thing that holds the robot sideways
// w' =  (R - L) h / I - sideways friction, front against back
// Rubber grips far harder than rollers, but once it slides it too pulls with a constant force against the slide.
// Rubber holds until it slides. It is softened just enough that one step of the controller can follow it.
float DriftMpc::softness() const {
  const RobotModel& r = robot_;
  const float twist = 0.5f * r.mass * (r.treadFront * r.treadFront + r.treadBack * r.treadBack) / r.yawInertia;
  return std::max(kSoft, r.treadGrip * kGravity * kDt * (1 + twist) / 1.25f);
}

void DriftMpc::derivative(const State& x, const Push& p, State& d) const {
  const RobotModel& r = robot_;
  const float c = std::cos(x.heading), s = std::sin(x.heading);
  const float front = r.halfBase - r.comX, rear = -r.halfBase - r.comX;
  const float half = 0.5f * r.rollerDrag * kGravity;
  const float ff = half * slip(x.v + front * x.w), fr = half * slip(x.v + rear * x.w);
  float hold = 0, twist = 0;  // of the traction wheels
  if (r.treadGrip > 0) {
    const float soft = softness(), a = r.treadFront - r.comX, b = r.treadBack - r.comX, each = 0.5f * r.treadGrip * kGravity;
    const float ta = each * slip(x.v + a * x.w, soft), tb = each * slip(x.v + b * x.w, soft);
    hold = ta + tb;
    twist = a * ta + b * tb;
  }
  const float inertia = r.yawInertia + r.spinMass * r.halfTrack * r.halfTrack;
  d.x = x.u * c - x.v * s;
  d.y = x.u * s + x.v * c;
  d.heading = x.w;
  d.u = x.v * x.w + (p.left + p.right) / (r.mass + r.spinMass) - r.rollingDrag * kGravity * slip(x.u) + du_;
  d.v = -x.u * x.w - ff - fr - hold + dv_;
  d.w = ((p.right - p.left) * r.halfTrack - r.mass * (front * ff + rear * fr + twist)) / inertia + dw_;
}

State DriftMpc::step(const State& x, const Push& p, float dt) const {  // midpoint rule
  State k, m, o;
  derivative(x, p, k);
  const float h = 0.5f * dt;
  m = {x.x + h * k.x, x.y + h * k.y, x.heading + h * k.heading, x.u + h * k.u, x.v + h * k.v, x.w + h * k.w};
  derivative(m, p, k);
  o = {x.x + dt * k.x, x.y + dt * k.y, x.heading + dt * k.heading, x.u + dt * k.u, x.v + dt * k.v, x.w + dt * k.w};
  return o;
}

// x+ = A x + B p around a point. The slopes are taken at the middle of the step.
void DriftMpc::linearize(const State& x0, const Push& p, float a[6][6], float b[6][2]) const {
  const RobotModel& r = robot_;
  State k;
  derivative(x0, p, k);
  const float h = 0.5f * kDt;
  const State x = {x0.x, x0.y, x0.heading + h * k.heading, x0.u + h * k.u, x0.v + h * k.v, x0.w + h * k.w};
  const float c = std::cos(x.heading), s = std::sin(x.heading);
  const float front = r.halfBase - r.comX, rear = -r.halfBase - r.comX;
  const float half = 0.5f * r.rollerDrag * kGravity;
  const float gf = half * slipSlope(x.v + front * x.w), gr = half * slipSlope(x.v + rear * x.w);
  float g0 = gf + gr, g1 = gf * front + gr * rear, g2 = front * front * gf + rear * rear * gr;  // sums of slope, slope x arm, slope x arm^2
  if (r.treadGrip > 0) {
    const float soft = softness(), a = r.treadFront - r.comX, b = r.treadBack - r.comX, each = 0.5f * r.treadGrip * kGravity;
    const float ta = each * slipSlope(x.v + a * x.w, soft), tb = each * slipSlope(x.v + b * x.w, soft);
    g0 += ta + tb;
    g1 += a * ta + b * tb;
    g2 += a * a * ta + b * b * tb;
  }
  const float inertia = r.yawInertia + r.spinMass * r.halfTrack * r.halfTrack, mi = r.mass / inertia;

  // Velocity block, with the friction slopes from above.
  const float fu[3] = {-r.rollingDrag * kGravity * slipSlope(x.u), x.w, x.v};
  const float fv[3] = {-x.w, -g0, -x.u - g1};
  const float fw[3] = {0, -mi * g1, -mi * g2};
  float V[3][3];  // I + dt F + dt^2/2 F^2, as the midpoint rule gives
  const float* F[3] = {fu, fv, fw};
  for (int i = 0; i < 3; i++)
    for (int j = 0; j < 3; j++) {
      const float sq = F[i][0] * F[0][j] + F[i][1] * F[1][j] + F[i][2] * F[2][j];
      V[i][j] = (i == j) + kDt * F[i][j] + 0.5f * kDt * kDt * sq;
    }

  for (int i = 0; i < 6; i++)
    for (int j = 0; j < 6; j++) a[i][j] = i == j;
  a[0][2] = -kDt * (x.u * s + x.v * c);
  a[1][2] = kDt * (x.u * c - x.v * s);
  // Position moves with the speed halfway through the step.
  for (int j = 0; j < 3; j++) {
    const float mu = 0.5f * ((j == 0) + V[0][j]), mv = 0.5f * ((j == 1) + V[1][j]), turn = j == 2 ? h : 0.f;
    a[0][3 + j] = kDt * (c * mu - s * mv) + a[0][2] * turn;
    a[1][3 + j] = kDt * (s * mu + c * mv) + a[1][2] * turn;
    a[2][3 + j] = kDt * 0.5f * ((j == 2) + V[2][j]);
    for (int i = 0; i < 3; i++) a[3 + i][3 + j] = V[i][j];
  }
  const float bu = 1.f / (r.mass + r.spinMass), bw = r.halfTrack / inertia;
  for (int j = 0; j < 2; j++) {
    const float sign = j ? bw : -bw;
    float g[3];
    for (int i = 0; i < 3; i++) g[i] = kDt * ((i == 0 ? bu : 0) + (i == 2 ? sign : 0) + h * (F[i][0] * bu + F[i][2] * sign));
    b[0][j] = h * (c * g[0] - s * g[1]);
    b[1][j] = h * (s * g[0] + c * g[1]);
    b[2][j] = h * g[2];
    b[3][j] = g[0];
    b[4][j] = g[1];
    b[5][j] = g[2];
  }
}

// ---------------------------------------------------------------- motors
// The V5 motor holds 2.5 A at most, and near top speed its 12 V cannot push even that.
DriftMpc::Limits DriftMpc::limits(float wheelSpeed) const {
  const RobotModel& r = robot_;
  const float emf = r.voltsPerSpeed() * wheelSpeed, k = r.forcePerAmp();
  const float grip = r.sideGrip();
  const float high = std::clamp((12.f - emf) / r.resistance, 0.f, r.ampLimit) * k;
  const float low = std::clamp((-12.f - emf) / r.resistance, -r.ampLimit, 0.f) * k;
  return {std::max(low, -grip), std::min(high, grip)};
}

float DriftMpc::volts(float push, float wheelSpeed) const {
  const RobotModel& r = robot_;
  const float amps = push / r.forcePerAmp() + RobotModel::kFrictionAmps * slip(wheelSpeed);
  return std::clamp(amps * r.resistance + r.voltsPerSpeed() * wheelSpeed, -12.f, 12.f);
}

// ---------------------------------------------------------------- cost
float DriftMpc::stageCost(int k, const State& x, const Push& p) const {
  const Weights& q = weights_;
  const Target& t = target_[k];
  const float dx = x.x - t.x, dy = x.y - t.y, al = dx * t.c + dy * t.s, ac = dy * t.c - dx * t.s, dh = x.heading - t.heading, dw = x.w - t.spin;
  const float state = across() * ac * ac + q.along * al * al + q.heading * dh * dh + q.spin * dw * dw + q.slide * x.v * x.v;
  if (k == N) return 0.5f * q.terminal * state;
  const float full = 1.f / (robot_.forcePerAmp() * robot_.ampLimit), l = p.left * full, r = p.right * full;
  const float dl = l - uOld_[k].left * full, dr = r - uOld_[k].right * full;
  return 0.5f * (state + q.effort * (l * l + r * r) + q.change * (dl * dl + dr * dr));
}

float DriftMpc::rollout(const State& start) {
  x_[0] = start;
  float j = 0;
  for (int k = 0; k < N; k++) {
    const Limits l = limits(x_[k].u - robot_.halfTrack * x_[k].w), r = limits(x_[k].u + robot_.halfTrack * x_[k].w);
    u_[k] = {std::clamp(u_[k].left, l.low, l.high), std::clamp(u_[k].right, r.low, r.high)};
    j += stageCost(k, x_[k], u_[k]);
    x_[k + 1] = step(x_[k], u_[k], kDt);
  }
  return j + stageCost(N, x_[N], {});
}

float DriftMpc::tryStep(float alpha) {
  xNew_[0] = x_[0];
  float j = 0;
  for (int k = 0; k < N; k++) {
    const State &x = xNew_[k], &o = x_[k];
    const float e[6] = {x.x - o.x, x.y - o.y, x.heading - o.heading, x.u - o.u, x.v - o.v, x.w - o.w};
    float left = u_[k].left + alpha * ff_[k].left, right = u_[k].right + alpha * ff_[k].right;
    for (int i = 0; i < 6; i++) {
      left += gain_[k][0][i] * e[i];
      right += gain_[k][1][i] * e[i];
    }
    const Limits l = limits(x.u - robot_.halfTrack * x.w), r = limits(x.u + robot_.halfTrack * x.w);
    uNew_[k] = {std::clamp(left, l.low, l.high), std::clamp(right, r.low, r.high)};
    j += stageCost(k, x, uNew_[k]);
    xNew_[k + 1] = step(x, uNew_[k], kDt);
  }
  return j + stageCost(N, xNew_[N], {});
}

// ---------------------------------------------------------------- solver
// One Riccati sweep. The two pushes are kept inside their limits at every step.
void DriftMpc::backward() {
  const Weights& q = weights_;
  const float full = 1.f / (robot_.forcePerAmp() * robot_.ampLimit), effort = q.effort * full * full, change = q.change * full * full;
  float P[6][6] = {}, g[6] = {};

  auto addState = [&](int k, float scale, float M[6][6], float m[6]) {
    const Target& t = target_[k];
    const State& x = x_[k];
    const float dx = x.x - t.x, dy = x.y - t.y, al = dx * t.c + dy * t.s, ac = dy * t.c - dx * t.s;
    const float wa = scale * q.along, wc = scale * across();
    M[0][0] += wa * t.c * t.c + wc * t.s * t.s;
    M[1][1] += wa * t.s * t.s + wc * t.c * t.c;
    M[0][1] += (wa - wc) * t.c * t.s;
    M[1][0] = M[0][1];
    M[2][2] += scale * q.heading;
    M[4][4] += scale * q.slide;
    M[5][5] += scale * q.spin;
    m[0] += wa * al * t.c - wc * ac * t.s;
    m[1] += wa * al * t.s + wc * ac * t.c;
    m[2] += scale * q.heading * (x.heading - t.heading);
    m[4] += scale * q.slide * x.v;
    m[5] += scale * q.spin * (x.w - t.spin);
  };
  addState(N, q.terminal, P, g);

  for (int k = N - 1; k >= 0; k--) {
    float A[6][6], B[6][2], PA[6][6], PB[6][2];
    linearize(x_[k], u_[k], A, B);
    for (int i = 0; i < 6; i++) {
      // Columns 0 and 1 of A are unit vectors, column 2 adds the turn of the travelled distance.
      PA[i][0] = P[i][0];
      PA[i][1] = P[i][1];
      PA[i][2] = P[i][0] * A[0][2] + P[i][1] * A[1][2] + P[i][2];
      for (int j = 3; j < 6; j++) {
        float sum = 0;
        for (int m = 0; m < 6; m++) sum += P[i][m] * A[m][j];
        PA[i][j] = sum;
      }
      for (int j = 0; j < 2; j++) {
        float sum = 0;
        for (int m = 0; m < 6; m++) sum += P[i][m] * B[m][j];
        PB[i][j] = sum;
      }
    }
    float H[2][2] = {{effort + change, 0}, {0, effort + change}}, G[2][6];
    float r[2] = {effort * u_[k].left + change * (u_[k].left - uOld_[k].left), effort * u_[k].right + change * (u_[k].right - uOld_[k].right)};
    for (int a = 0; a < 2; a++) {
      for (int m = 0; m < 6; m++) {
        r[a] += B[m][a] * g[m];
        H[a][0] += B[m][a] * PB[m][0];
        H[a][1] += B[m][a] * PB[m][1];
      }
      for (int j = 0; j < 6; j++) {
        float sum = 0;
        for (int m = 0; m < 6; m++) sum += B[m][a] * PA[m][j];
        G[a][j] = sum;
      }
    }

    // Best change of the two pushes within their limits: a 2-variable box QP, solved by trying each clamp.
    const State& x = x_[k];
    const Limits l = limits(x.u - robot_.halfTrack * x.w), rr = limits(x.u + robot_.halfTrack * x.w);
    const float lo[2] = {l.low - u_[k].left, rr.low - u_[k].right}, hi[2] = {l.high - u_[k].left, rr.high - u_[k].right};
    const float det = 1.f / (H[0][0] * H[1][1] - H[0][1] * H[1][0]);
    float d[2] = {-(H[1][1] * r[0] - H[0][1] * r[1]) * det, -(H[0][0] * r[1] - H[1][0] * r[0]) * det};
    bool free[2] = {true, true};
    if (d[0] < lo[0] || d[0] > hi[0] || d[1] < lo[1] || d[1] > hi[1]) {
      float best = 1e30f, pick[2] = {0, 0};
      for (int a = 0; a < 2; a++) {
        const int o = 1 - a;
        const float ca = std::clamp(d[a], lo[a], hi[a]);
        const float raw = -(r[o] + H[o][a] * ca) / H[o][o], co = std::clamp(raw, lo[o], hi[o]);
        const float c = r[a] * ca + r[o] * co + 0.5f * (H[a][a] * ca * ca + H[o][o] * co * co) + H[a][o] * ca * co;
        if (ca != d[a] && c < best) {
          best = c;
          pick[a] = ca;
          pick[o] = co;
          free[a] = false;
          free[o] = co == raw;
        }
      }
      d[0] = pick[0];
      d[1] = pick[1];
    }
    ff_[k] = {d[0], d[1]};
    float(*K)[6] = gain_[k];
    for (int j = 0; j < 6; j++) {
      if (free[0] && free[1]) {
        K[0][j] = -(H[1][1] * G[0][j] - H[0][1] * G[1][j]) * det;
        K[1][j] = -(H[0][0] * G[1][j] - H[1][0] * G[0][j]) * det;
      } else {
        K[0][j] = free[0] ? -G[0][j] / H[0][0] : 0.f;
        K[1][j] = free[1] ? -G[1][j] / H[1][1] : 0.f;
      }
    }

    // Value of the step before: P = Q + A'PA + K'HK + K'G + G'K, kept symmetric.
    float Pn[6][6], gn[6];
    for (int i = 0; i < 6; i++) {
      const float hk0 = H[0][0] * K[0][i] + H[0][1] * K[1][i] + G[0][i], hk1 = H[1][0] * K[0][i] + H[1][1] * K[1][i] + G[1][i];
      for (int j = i; j < 6; j++) {
        float sum;
        if (i == 0) sum = PA[0][j];
        else if (i == 1) sum = PA[1][j];
        else if (i == 2) sum = A[0][2] * PA[0][j] + A[1][2] * PA[1][j] + PA[2][j];
        else {
          sum = 0;
          for (int m = 0; m < 6; m++) sum += A[m][i] * PA[m][j];
        }
        Pn[i][j] = Pn[j][i] = sum + hk0 * K[0][j] + hk1 * K[1][j] + G[0][j] * K[0][i] + G[1][j] * K[1][i];
      }
      float sum = hk0 * d[0] + hk1 * d[1] + K[0][i] * r[0] + K[1][i] * r[1];
      for (int m = 0; m < 6; m++) sum += A[m][i] * g[m];
      gn[i] = sum;
    }
    std::copy(&Pn[0][0], &Pn[0][0] + 36, &P[0][0]);
    std::copy(gn, gn + 6, g);
    addState(k, 1.f, P, g);
  }
}

void DriftMpc::reset() {
  for (Push& p : u_) p = {0, 0};
}

Push DriftMpc::solve(const State& now, const DriftPath& path, float s, float period) {
  // Reference: walk along the path at its own speed, starting beside the robot.
  constexpr float kCrawl = 0.12f;  // m/s, so it leaves the start, where the planned speed is zero
  float at = s;
  for (int k = 0; k <= N; k++) {
    const Reference r = path.at(at);
    target_[k] = {r.x, r.y, std::cos(r.tangent), std::sin(r.tangent), r.tangent + r.slip, r.turn * r.speed};
    at += std::max(r.speed, kCrawl) * kDt;
  }
  // The estimator's heading may be whole turns away from the path's.
  const float turns = std::round((now.heading - target_[0].heading) / (2 * kPi)) * 2 * kPi;
  for (Target& t : target_) t.heading += turns;

  // Start from the last plan, moved on by the time that has passed.
  const float f = std::clamp(period / kDt, 0.f, 1.f);
  for (int k = 0; k + 1 < N; k++) {
    u_[k].left += f * (u_[k + 1].left - u_[k].left);
    u_[k].right += f * (u_[k + 1].right - u_[k].right);
  }
  std::copy(u_, u_ + N, uOld_);
  cost_ = rollout(now);
  for (int i = 0; i < kIterations; i++) {
    backward();
    float alpha = 1.f, j = tryStep(alpha);
    if (!(j < cost_)) j = tryStep(alpha = 0.35f);  // one shorter try, then keep what we have
    if (!(j < cost_)) break;
    cost_ = j;
    std::copy(xNew_, xNew_ + N + 1, x_);
    std::copy(uNew_, uNew_ + N, u_);
  }
  return u_[0];
}

}  // namespace drift
