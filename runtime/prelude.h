#pragma once
// GCC's library pulls these in indirectly; Apple's does not. Included first so robot code compiles unchanged.
#ifdef __cplusplus
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdarg>
#include <cstdint>
#include <cstring>
#include <deque>
#include <functional>
#include <iostream>
#include <limits>
#include <map>
#include <memory>
#include <numeric>
#include <optional>
#include <sstream>
#include <string>
#include <utility>
#include <vector>
#else
#include <math.h>
#include <stdint.h>
#include <string.h>
#endif
#ifndef M_TWOPI
#define M_TWOPI 6.283185307179586
#endif
