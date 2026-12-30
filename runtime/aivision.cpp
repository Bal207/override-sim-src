// AI Vision sensor. Kept apart because its header needs C++23 and older PROS kernels do not ship it.
#include "api.h"
#include "kernel.hpp"
#if __has_include("pros/ai_vision.hpp")
#include "pros/ai_vision.hpp"
#include <algorithm>
#include <cerrno>
#include <cmath>
#include <cstring>
#include <optional>
using sim::st;
namespace pros {
static aivision_color_s_t cols[23][8]; static aivision_code_s_t cods[23][9]; static const char* NAMES[] = {"Pin", "Cup"};
static bool ok(int p) { sim::busy(); if (p > 0 && p < 22 && st().cam[p].present && st().cam[p].ai) return true; errno = ENODEV; if (st().now) sim::warn_once("AI Vision sensor on port " + std::to_string(p) + " is not on the simulated robot."); return false; }
static void hs(double r, double g, double b, double& h, double& s) { double M = std::max({r, g, b}), m = std::min({r, g, b}), d = M - m; h = !d ? 0 : M == r ? std::fmod((g - b) / d + 6, 6) : M == g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; s = M ? d / M : 0; }
static bool same(const aivision_color_s_t& c, const sim::Blob& b) { if (!c.id) return false; double h, s, H, S; hs(c.red, c.green, c.blue, h, s); hs(b.r, b.g, b.b, H, S); double d = std::abs(std::fmod(h - H + 540, 360) - 180); return d <= std::max(1.0f, c.hue_range) && std::abs(s - S) <= std::max(0.05f, c.saturation_range); }
static bool near(const sim::Blob& a, const sim::Blob& b) { double m = 0.25 * std::max(a.w, a.h); return a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m; }
static aivision_object_s_t box(const sim::Blob& b, int id, int type) { aivision_object_s_t o; std::memset(&o, 0, sizeof o); o.id = (uint8_t)id; o.type = (uint8_t)type; auto& e = o.object.element; e.xoffset = (uint16_t)std::lround(b.x * 320); e.yoffset = (uint16_t)std::lround(b.y * 240); e.width = (uint16_t)std::max(1l, std::lround(b.w * 320)); e.height = (uint16_t)std::max(1l, std::lround(b.h * 240)); e.score = type == E_AIVISION_DETECTED_OBJECT ? 90 : 0; return o; }
static std::vector<aivision_object_s_t> all(int p) {
  std::vector<aivision_object_s_t> o; auto& c = st().cam[p];
  for (auto& b : c.blobs) {
    if (b.kind == 1 && (c.modes & 4)) o.push_back(box(b, b.id, E_AIVISION_DETECTED_OBJECT));
    if (b.kind == 0 && (c.modes & 2)) for (int i = 1; i < 8; i++) if (same(cols[p][i], b)) { o.push_back(box(b, i, E_AIVISION_DETECTED_COLOR)); break; }
    if (b.kind == 2 && (c.modes & 1)) { aivision_object_s_t t; std::memset(&t, 0, sizeof t); t.id = (uint8_t)b.id; t.type = E_AIVISION_DETECTED_TAG; int16_t v[8]; for (int i = 0; i < 8; i++) v[i] = (int16_t)std::lround(b.tag[i] * (i % 2 ? 240 : 320)); std::memcpy(&t.object.tag, v, sizeof v); o.push_back(t); }
  }
  if (c.modes & 2) for (int k = 1; k < 9; k++) if (cods[p][k].id) { auto& q = cods[p][k]; int16_t w[5] = {q.c1, q.c2, q.c3, q.c4, q.c5};
    for (auto& f : c.blobs) if (!f.kind && w[0] > 0 && w[0] < 8 && same(cols[p][w[0]], f)) { sim::Blob j = f; bool good = q.length > 1; for (int i = 1; i < std::min<int>(q.length, 5) && good; i++) { good = false; for (auto& b : c.blobs) if (&b != &f && !b.kind && w[i] > 0 && w[i] < 8 && same(cols[p][w[i]], b) && near(j, b)) { double x = std::min(j.x, b.x), y = std::min(j.y, b.y); j.w = std::max(j.x + j.w, b.x + b.w) - x; j.h = std::max(j.y + j.h, b.y + b.h) - y; j.x = x; j.y = y; good = true; break; } } if (good) o.push_back(box(j, k, E_AIVISION_DETECTED_CODE)); } }
  if (o.size() > AIVISION_MAX_OBJECT_COUNT) o.resize(AIVISION_MAX_OBJECT_COUNT); return o;
}
namespace c { extern "C" {
int32_t aivision_reset(uint8_t p) { if (p < 1 || p > 21) { errno = ENXIO; return PROS_ERR; } std::memset(cols[p], 0, sizeof cols[p]); std::memset(cods[p], 0, sizeof cods[p]); st().cam[p].modes = 7; return 1; }
int32_t aivision_get_enabled_detection_types(uint8_t p) { if (p < 1 || p > 21) { errno = ENXIO; return PROS_ERR; } return st().cam[p].modes; } int32_t aivision_set_enabled_detection_types(uint8_t p, uint8_t bits, uint8_t mask) { if (p < 1 || p > 21) { errno = ENXIO; return PROS_ERR; } auto& m = st().cam[p].modes; m = (m & ~mask) | (bits & mask); return 1; }
int32_t aivision_enable_detection_types(uint8_t p, uint8_t m) { if (p < 1 || p > 21) { errno = ENXIO; return PROS_ERR; } st().cam[p].modes |= m; return 1; } int32_t aivision_disable_detection_types(uint8_t p, uint8_t m) { if (p < 1 || p > 21) { errno = ENXIO; return PROS_ERR; } st().cam[p].modes &= ~m; return 1; }
int32_t aivision_set_tag_family(uint8_t, aivision_tag_family_e_t) { return 1; } int32_t aivision_set_tag_family_override(uint8_t, aivision_tag_family_e_t) { return 1; } int32_t aivision_set_usb_bounding_box_overlay(uint8_t, bool) { return 1; } int32_t aivision_start_awb(uint8_t) { return 1; } double aivision_get_temperature(uint8_t) { return 35; }
int32_t aivision_set_color(uint8_t p, const aivision_color_s_t* q) { if (p < 1 || p > 21) { errno = ENXIO; return PROS_ERR; } if (!q || q->id < 1 || q->id > 7) { errno = EINVAL; return PROS_ERR; } cols[p][q->id] = *q; return 1; } aivision_color_s_t aivision_get_color(uint8_t p, uint32_t i) { if (p < 1 || p > 21) { errno = ENXIO; return {}; } return cols[p][i & 7]; }
int32_t aivision_set_code(uint8_t p, const aivision_code_s_t* q) { if (p < 1 || p > 21) { errno = ENXIO; return PROS_ERR; } if (!q || q->id < 1 || q->id > 8) { errno = EINVAL; return PROS_ERR; } cods[p][q->id] = *q; return 1; } aivision_code_s_t aivision_get_code(uint8_t p, uint32_t i) { if (p < 1 || p > 21) { errno = ENXIO; return {}; } return cods[p][i < 9 ? i : 0]; }
int32_t aivision_get_class_name(uint8_t, int32_t id, uint8_t* n) { if (id < 0 || id > 1) { errno = EINVAL; return PROS_ERR; } std::strcpy((char*)n, NAMES[id]); return 1; }
int32_t aivision_get_object_count(uint8_t p) { return ok(p) ? (int32_t)all(p).size() : PROS_ERR; }
aivision_object_s_t aivision_get_object(uint8_t p, uint32_t i) { aivision_object_s_t n; std::memset(&n, 0, sizeof n); n.type = 0; if (!ok(p)) return n; auto v = all(p); if (i >= v.size()) { errno = EDOM; return n; } return v[i]; }
}}
inline namespace v5 {
AIVision::AIVision(const std::uint8_t p) : Device(p, DeviceType::aivision) {}
bool AIVision::is_type(const Object& o, AivisionDetectType t) { return o.type == (uint8_t)t; }
int32_t AIVision::reset() { return c::aivision_reset(_port); } int32_t AIVision::get_enabled_detection_types() { return c::aivision_get_enabled_detection_types(_port); } int32_t AIVision::enable_detection_types(AivisionModeType t) { return c::aivision_enable_detection_types(_port, (uint8_t)t); } int32_t AIVision::disable_detection_types(AivisionModeType t) { return c::aivision_disable_detection_types(_port, (uint8_t)t); }
int32_t AIVision::set_tag_family(AivisionTagFamily, bool) { return 1; } int32_t AIVision::set_color(const Color& q) { return c::aivision_set_color(_port, &q); } AIVision::Color AIVision::get_color(uint32_t i) { return c::aivision_get_color(_port, i); } uint32_t AIVision::set_code(const Code& q) { return (uint32_t)c::aivision_set_code(_port, &q); } AIVision::Code AIVision::get_code(uint32_t i) { return c::aivision_get_code(_port, i); }
int32_t AIVision::start_awb() { return 1; } int32_t AIVision::get_class_name(int32_t id, char* n) { return c::aivision_get_class_name(_port, id, (uint8_t*)n); } std::optional<std::string> AIVision::get_class_name(int32_t id) { if (id < 0 || id > 1) return std::nullopt; return std::string(NAMES[id]); }
int32_t AIVision::get_object_count() { return c::aivision_get_object_count(_port); } AIVision::Object AIVision::get_object(uint32_t i) { return c::aivision_get_object(_port, i); } std::vector<AIVision::Object> AIVision::get_all_objects() { return ok(_port) ? all(_port) : std::vector<Object>{}; }
}
}
#endif
