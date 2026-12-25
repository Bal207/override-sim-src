// Brain screen text (pros::lcd). Kept apart from api.h because the project may declare it through liblvgl.
#include "kernel.hpp"
#include <cstdarg>
#include <cstdio>
#include "pros/screen.h"
using sim::st;
static bool put(int l, const std::string& s) { if (l < 0 || l > 7) return false; st().lcd[l] = s; st().lcdDirty = true; return true; }
extern "C" bool lcd_vprint(int16_t l, const char* f, va_list a) { char b[256]; vsnprintf(b, sizeof b, f, a); return put(l, b); }
extern "C" bool lcd_print(int16_t l, const char* f, ...) { va_list a; va_start(a, f); bool r = lcd_vprint(l, f, a); va_end(a); return r; }
extern "C" bool lcd_initialize(void) { return true; }
extern "C" bool lcd_set_text(int16_t l, const char* t) { return put(l, t); }
extern "C" bool lcd_clear(void) { for (int i = 0; i < 8; i++) put(i, ""); return true; }
// Text of pros::screen, on the same eight lines. Shapes and colours are not drawn.
namespace pros::c { extern "C" {
uint32_t screen_print(text_format_e_t, const int16_t l, const char* f, ...) { char b[256]; va_list a; va_start(a, f); vsnprintf(b, sizeof b, f, a); va_end(a); put(l, b); return 1; }
uint32_t screen_erase(void) { lcd_clear(); return 1; }
}}
namespace pros::lcd {
using cb = void (*)(void);
bool is_initialized(void) { return true; } bool initialize(void) { return true; } bool shutdown(void) { return true; }
bool set_text(std::int16_t l, std::string t) { return put(l, t); } bool clear(void) { return lcd_clear(); } bool clear_line(std::int16_t l) { return put(l, ""); }
void register_btn0_cb(cb) {} void register_btn1_cb(cb) {} void register_btn2_cb(cb) {} std::uint8_t read_buttons(void) { return 0; }
}
