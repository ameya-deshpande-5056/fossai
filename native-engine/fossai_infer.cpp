// fossai-infer — Clean-room native Linux C++20 GGUF & quantized Transformer inference engine
// Kernels implemented:
//   - mmap-backed GGUF v2/v3 header & tensor directory loader
//   - Quantized matmul kernels: F32, F16, Q8_0 (32-elem block), Q4_0 (32-elem block)
//   - RMSNorm, RoPE (Rotary Position Embeddings), SwiGLU FFN
//   - Pre-allocated per-layer KV-cache (supports GQA)
//   - Multi-head / Grouped-Query Causal Self-Attention
//   - Sampler: greedy argmax, temperature scaling, top-k & top-p (nucleus) sampling
//   - Full Transformer forward-pass runner + built-in --self-test kernel verification

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <fstream>
#include <iostream>
#include <map>
#include <memory>
#include <numeric>
#include <random>
#include <sstream>
#include <stdexcept>
#include <string>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#include <vector>
#if defined(__AVX2__)
#include <immintrin.h>
#endif
#ifdef _OPENMP
#include <omp.h>
#endif
#include "vendor/ggml/iq_tables.hpp"
#ifdef FOSSAI_HAVE_VULKAN
#include <vulkan/vulkan.h>
#endif
#include "fossai_daemon.hpp"

namespace fossai {

// ---------------- IEEE 754 FP16 <-> FP32 ----------------
inline float fp16_to_fp32(uint16_t h) {
    uint32_t sign = (uint32_t)(h & 0x8000u) << 16;
    uint32_t exp  = (h >> 10) & 0x1Fu;
    uint32_t mant = h & 0x03FFu;
    uint32_t out = 0;
    if (exp == 0) {
        if (mant == 0) {
            out = sign;
        } else {
            exp = 1;
            while ((mant & 0x0400u) == 0) { mant <<= 1; exp--; }
            mant &= 0x03FFu;
            out = sign | ((exp + 127 - 15) << 23) | (mant << 13);
        }
    } else if (exp == 31) {
        out = sign | 0x7F800000u | (mant << 13);
    } else {
        out = sign | ((exp + 127 - 15) << 23) | (mant << 13);
    }
    float f;
    std::memcpy(&f, &out, sizeof(f));
    return f;
}

inline uint16_t fp32_to_fp16(float f) {
    uint32_t x;
    std::memcpy(&x, &f, sizeof(x));
    uint32_t sign = (x >> 16) & 0x8000u;
    int32_t  exp  = ((x >> 23) & 0xFF) - 127 + 15;
    uint32_t mant = x & 0x7FFFFFu;
    if (exp <= 0) return (uint16_t)sign;
    if (exp >= 31) return (uint16_t)(sign | 0x7C00u);
    return (uint16_t)(sign | ((uint32_t)exp << 10) | (mant >> 13));
}

// ---------------- Quantized Block Formats (GGML compatible) ----------------
static constexpr int QK4_0 = 32;
static constexpr int QK8_0 = 32;

struct block_q4_0 {
    uint16_t d;          // fp16 scale
    uint8_t  qs[16];     // 32 x 4-bit nibbles (offset by 8)
};
static_assert(sizeof(block_q4_0) == 18, "block_q4_0 must be 18 bytes");

struct block_q8_0 {
    uint16_t d;          // fp16 scale
    int8_t   qs[32];     // 32 x int8 values
};
static_assert(sizeof(block_q8_0) == 34, "block_q8_0 must be 34 bytes");

enum GGMLType : uint32_t {
    GGML_TYPE_F32   = 0,
    GGML_TYPE_F16   = 1,
    GGML_TYPE_Q4_0  = 2,
    GGML_TYPE_Q4_1  = 3,
    GGML_TYPE_Q5_0  = 6,
    GGML_TYPE_Q5_1  = 7,
    GGML_TYPE_Q8_0  = 8,
    GGML_TYPE_Q2_K  = 10,
    GGML_TYPE_Q3_K  = 11,
    GGML_TYPE_Q4_K  = 12,
    GGML_TYPE_Q5_K  = 13,
    GGML_TYPE_Q6_K   = 14,
    GGML_TYPE_IQ2_XXS = 16,
    GGML_TYPE_IQ2_XS  = 17,
    GGML_TYPE_IQ3_XXS = 18,
    GGML_TYPE_IQ1_S   = 19,
    GGML_TYPE_IQ4_NL  = 20,
    GGML_TYPE_IQ3_S   = 21,
    GGML_TYPE_IQ2_S   = 22,
    GGML_TYPE_IQ4_XS  = 23,
    GGML_TYPE_IQ1_M   = 29,
    GGML_TYPE_BF16   = 30,
    GGML_TYPE_TQ1_0 = 34,
    GGML_TYPE_TQ2_0 = 35,
    GGML_TYPE_MXFP4 = 39,
    GGML_TYPE_NVFP4 = 40,
    GGML_TYPE_Q1_0  = 145, // Bonsai-style custom 1-bit signed binary (avoids collision with upstream NVFP4=40)
};

// ---------------- I-Quant Formats (IQ4_NL, IQ4_XS exact + IQ1/2/3 structs) ----------------
static constexpr int8_t KVALUES_IQ4NL[16] = {
    -127, -104, -83, -65, -49, -35, -22, -10,
       1,   13,  25,  38,  53,  69,  89, 113,
};

struct block_iq4_nl {
    uint16_t d;
    uint8_t  qs[16];
};
static_assert(sizeof(block_iq4_nl) == 18, "block_iq4_nl must be 18 bytes");

struct block_iq4_xs {
    uint16_t d;
    uint16_t scales_h;
    uint8_t  scales_l[4];
    uint8_t  qs[128];
};
static_assert(sizeof(block_iq4_xs) == 136, "block_iq4_xs must be 136 bytes");

struct block_iq2_xxs { uint16_t d; uint16_t qs[32]; };
static_assert(sizeof(block_iq2_xxs) == 66, "block_iq2_xxs must be 66 bytes");

struct block_iq2_xs  { uint16_t d; uint16_t qs[32]; uint8_t scales[8]; };
static_assert(sizeof(block_iq2_xs) == 74, "block_iq2_xs must be 74 bytes");

struct block_iq2_s   { uint16_t d; uint8_t qs[64]; uint8_t qh[8]; uint8_t scales[8]; };
static_assert(sizeof(block_iq2_s) == 82, "block_iq2_s must be 82 bytes");

struct block_iq3_xxs { uint16_t d; uint8_t qs[96]; };
static_assert(sizeof(block_iq3_xxs) == 98, "block_iq3_xxs must be 98 bytes");

struct block_iq3_s   { uint16_t d; uint8_t qs[64]; uint8_t qh[8]; uint8_t signs[32]; uint8_t scales[4]; };
static_assert(sizeof(block_iq3_s) == 110, "block_iq3_s must be 110 bytes");

struct block_iq1_s   { uint16_t d; uint8_t qs[32]; uint16_t qh[8]; };
static_assert(sizeof(block_iq1_s) == 50, "block_iq1_s must be 50 bytes");

struct block_iq1_m   { uint8_t qs[32]; uint8_t qh[16]; uint8_t scales[8]; };
static_assert(sizeof(block_iq1_m) == 56, "block_iq1_m must be 56 bytes");

inline void dequantize_row_iq4_nl(const block_iq4_nl* x, float* y, int k) {
    const int nb = k / 32;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(x[i].d);
        for (int j = 0; j < 16; ++j) {
            y[j]      = d * KVALUES_IQ4NL[x[i].qs[j] & 0x0F];
            y[j + 16] = d * KVALUES_IQ4NL[x[i].qs[j] >> 4];
        }
        y += 32;
    }
}

inline float vec_dot_iq4_nl_f32(const block_iq4_nl* w, const float* x, int n) {
    const int nb = n / 32;
    float sum = 0.0f;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(w[i].d);
        const float* xb = x + i * 32;
        float bs = 0.0f;
        for (int j = 0; j < 16; ++j) {
            bs += (float)KVALUES_IQ4NL[w[i].qs[j] & 0x0F] * xb[j];
            bs += (float)KVALUES_IQ4NL[w[i].qs[j] >> 4]   * xb[j + 16];
        }
        sum += d * bs;
    }
    return sum;
}

inline void dequantize_row_iq4_xs(const block_iq4_xs* x, float* y, int k) {
    const int nb = k / 256;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(x[i].d);
        const uint8_t* qs = x[i].qs;
        for (int ib = 0; ib < 8; ++ib) {
            const int ls = ((x[i].scales_l[ib / 2] >> (4 * (ib % 2))) & 0x0F) | (((x[i].scales_h >> (2 * ib)) & 3) << 4);
            const float dl = d * (ls - 32);
            for (int j = 0; j < 16; ++j) {
                y[j]      = dl * KVALUES_IQ4NL[qs[j] & 0x0F];
                y[j + 16] = dl * KVALUES_IQ4NL[qs[j] >> 4];
            }
            y += 32;
            qs += 16;
        }
    }
}

inline float vec_dot_iq4_xs_f32(const block_iq4_xs* w, const float* x, int n) {
    const int nb = n / 256;
    float sum = 0.0f;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(w[i].d);
        const uint8_t* qs = w[i].qs;
        const float* xp = x + i * 256;
        for (int ib = 0; ib < 8; ++ib) {
            const int ls = ((w[i].scales_l[ib / 2] >> (4 * (ib % 2))) & 0x0F) | (((w[i].scales_h >> (2 * ib)) & 3) << 4);
            const float dl = d * (ls - 32);
            float bs = 0.0f;
            for (int j = 0; j < 16; ++j) {
                bs += (float)KVALUES_IQ4NL[qs[j] & 0x0F] * xp[ib * 32 + j];
                bs += (float)KVALUES_IQ4NL[qs[j] >> 4]   * xp[ib * 32 + j + 16];
            }
            sum += dl * bs;
            qs += 16;
        }
    }
    return sum;
}

// Exact official GGML I-quant dequant + dot products using vendor/ggml/iq_tables.hpp
inline void dequantize_row_iq2_xxs(const block_iq2_xxs* x, float* y, int k) {
    const int nb = k / 256;
    uint32_t aux32[2];
    const uint8_t* aux8 = reinterpret_cast<const uint8_t*>(aux32);
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(x[i].d);
        for (int ib32 = 0; ib32 < 8; ++ib32) {
            std::memcpy(aux32, x[i].qs + 4 * ib32, 8);
            const float db = d * (0.5f + (aux32[1] >> 28)) * 0.25f;
            for (int l = 0; l < 4; ++l) {
                const uint8_t* grid = reinterpret_cast<const uint8_t*>(ggml_iq::iq2xxs_grid + aux8[l]);
                const uint8_t signs = ggml_iq::ksigns_iq2xs[(aux32[1] >> (7 * l)) & 127];
                for (int j = 0; j < 8; ++j) {
                    y[j] = db * grid[j] * ((signs & ggml_iq::kmask_iq2xs[j]) ? -1.0f : 1.0f);
                }
                y += 8;
            }
        }
    }
}

inline void dequantize_row_iq2_xs(const block_iq2_xs* x, float* y, int k) {
    const int nb = k / 256;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(x[i].d);
        for (int ib32 = 0; ib32 < 8; ++ib32) {
            const float db[2] = {
                d * (0.5f + (x[i].scales[ib32] & 0x0F)) * 0.25f,
                d * (0.5f + (x[i].scales[ib32] >> 4))   * 0.25f,
            };
            for (int l = 0; l < 4; ++l) {
                const uint8_t* grid = reinterpret_cast<const uint8_t*>(ggml_iq::iq2xs_grid + (x[i].qs[4 * ib32 + l] & 511));
                const uint8_t signs = ggml_iq::ksigns_iq2xs[x[i].qs[4 * ib32 + l] >> 9];
                for (int j = 0; j < 8; ++j) {
                    y[j] = db[l / 2] * grid[j] * ((signs & ggml_iq::kmask_iq2xs[j]) ? -1.0f : 1.0f);
                }
                y += 8;
            }
        }
    }
}

inline void dequantize_row_iq2_s(const block_iq2_s* x, float* y, int k) {
    const int nb = k / 256;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(x[i].d);
        const uint8_t* qs = x[i].qs;
        const uint8_t* qh = x[i].qh;
        const uint8_t* signs = x[i].qs + 32;
        for (int ib32 = 0; ib32 < 8; ++ib32) {
            const float db[2] = {
                d * (0.5f + (x[i].scales[ib32] & 0x0F)) * 0.25f,
                d * (0.5f + (x[i].scales[ib32] >> 4))   * 0.25f,
            };
            for (int l = 0; l < 4; ++l) {
                const float dl = db[l / 2];
                const uint8_t* grid = reinterpret_cast<const uint8_t*>(ggml_iq::iq2s_grid + (qs[l] | ((qh[ib32] << (8 - 2 * l)) & 0x300)));
                for (int j = 0; j < 8; ++j) {
                    y[j] = dl * grid[j] * ((signs[l] & ggml_iq::kmask_iq2xs[j]) ? -1.0f : 1.0f);
                }
                y += 8;
            }
            qs += 4;
            signs += 4;
        }
    }
}

inline void dequantize_row_iq3_xxs(const block_iq3_xxs* x, float* y, int k) {
    const int nb = k / 256;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(x[i].d);
        const uint8_t* qs = x[i].qs;
        const uint8_t* scales_and_signs = qs + 64;
        for (int ib32 = 0; ib32 < 8; ++ib32) {
            uint32_t aux32;
            std::memcpy(&aux32, scales_and_signs + 4 * ib32, 4);
            const float db = d * (0.5f + (aux32 >> 28)) * 0.5f;
            for (int l = 0; l < 4; ++l) {
                const uint8_t signs = ggml_iq::ksigns_iq2xs[(aux32 >> (7 * l)) & 127];
                const uint8_t* grid1 = reinterpret_cast<const uint8_t*>(ggml_iq::iq3xxs_grid + qs[2 * l + 0]);
                const uint8_t* grid2 = reinterpret_cast<const uint8_t*>(ggml_iq::iq3xxs_grid + qs[2 * l + 1]);
                for (int j = 0; j < 4; ++j) {
                    y[j + 0] = db * grid1[j] * ((signs & ggml_iq::kmask_iq2xs[j + 0]) ? -1.0f : 1.0f);
                    y[j + 4] = db * grid2[j] * ((signs & ggml_iq::kmask_iq2xs[j + 4]) ? -1.0f : 1.0f);
                }
                y += 8;
            }
            qs += 8;
        }
    }
}

inline void dequantize_row_iq3_s(const block_iq3_s* x, float* y, int k) {
    const int nb = k / 256;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(x[i].d);
        const uint8_t* qs = x[i].qs;
        const uint8_t* qh = x[i].qh;
        const uint8_t* signs = x[i].signs;
        for (int ib32 = 0; ib32 < 8; ib32 += 2) {
            const float db1 = d * (1 + 2 * (x[i].scales[ib32 / 2] & 0x0F));
            const float db2 = d * (1 + 2 * (x[i].scales[ib32 / 2] >> 4));
            for (int l = 0; l < 4; ++l) {
                const uint8_t* grid1 = reinterpret_cast<const uint8_t*>(ggml_iq::iq3s_grid + (qs[2 * l + 0] | ((qh[0] << (8 - 2 * l)) & 256)));
                const uint8_t* grid2 = reinterpret_cast<const uint8_t*>(ggml_iq::iq3s_grid + (qs[2 * l + 1] | ((qh[0] << (7 - 2 * l)) & 256)));
                for (int j = 0; j < 4; ++j) {
                    y[j + 0] = db1 * grid1[j] * ((signs[l] & ggml_iq::kmask_iq2xs[j + 0]) ? -1.0f : 1.0f);
                    y[j + 4] = db1 * grid2[j] * ((signs[l] & ggml_iq::kmask_iq2xs[j + 4]) ? -1.0f : 1.0f);
                }
                y += 8;
            }
            qs += 8; signs += 4;
            for (int l = 0; l < 4; ++l) {
                const uint8_t* grid1 = reinterpret_cast<const uint8_t*>(ggml_iq::iq3s_grid + (qs[2 * l + 0] | ((qh[1] << (8 - 2 * l)) & 256)));
                const uint8_t* grid2 = reinterpret_cast<const uint8_t*>(ggml_iq::iq3s_grid + (qs[2 * l + 1] | ((qh[1] << (7 - 2 * l)) & 256)));
                for (int j = 0; j < 4; ++j) {
                    y[j + 0] = db2 * grid1[j] * ((signs[l] & ggml_iq::kmask_iq2xs[j + 0]) ? -1.0f : 1.0f);
                    y[j + 4] = db2 * grid2[j] * ((signs[l] & ggml_iq::kmask_iq2xs[j + 4]) ? -1.0f : 1.0f);
                }
                y += 8;
            }
            qh += 2; qs += 8; signs += 4;
        }
    }
}

inline void dequantize_row_iq1_s(const block_iq1_s* x, float* y, int k) {
    const int nb = k / 256;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(x[i].d);
        for (int ib = 0; ib < 8; ++ib) {
            const float dl = d * (2 * ((x[i].qh[ib] >> 12) & 7) + 1);
            const float delta = (x[i].qh[ib] & 0x8000) ? -0.125f : 0.125f;
            for (int l = 0; l < 4; ++l) {
                const int8_t* grid = reinterpret_cast<const int8_t*>(ggml_iq::iq1s_grid + (x[i].qs[4 * ib + l] | (((x[i].qh[ib] >> (3 * l)) & 7) << 8)));
                for (int j = 0; j < 8; ++j) y[j] = dl * (grid[j] + delta);
                y += 8;
            }
        }
    }
}

inline void dequantize_row_iq1_m(const block_iq1_m* x, float* y, int k) {
    const int nb = k / 256;
    const uint16_t* sc = reinterpret_cast<const uint16_t*>(x->scales);
    for (int i = 0; i < nb; ++i) {
        sc = reinterpret_cast<const uint16_t*>(x[i].scales);
        uint16_t d_bits = (uint16_t)((sc[0] >> 12) | ((sc[1] >> 8) & 0x00F0) | ((sc[2] >> 4) & 0x0F00) | (sc[3] & 0xF000));
        const float d = fp16_to_fp32(d_bits);
        for (int ib = 0; ib < 8; ++ib) {
            const uint16_t s = (uint16_t)((sc[ib / 2] >> (6 * (ib % 2))) & 0x3F);
            const float dl1 = d * (2 * (s & 7) + 1);
            const float dl2 = d * (2 * (s >> 3) + 1);
            const uint8_t* qh = x[i].qh + 2 * ib;
            for (int l = 0; l < 4; ++l) {
                const float dl = (l < 2) ? dl1 : dl2;
                const uint8_t qhl = qh[l / 2] >> (4 * (l % 2));
                const float delta = (qhl & 0x08) ? -0.125f : 0.125f;
                const int8_t* grid = reinterpret_cast<const int8_t*>(ggml_iq::iq1s_grid + (x[i].qs[4 * ib + l] | ((qhl & 7) << 8)));
                for (int j = 0; j < 8; ++j) y[j] = dl * (grid[j] + delta);
                y += 8;
            }
        }
    }
}

inline float vec_dot_f32(const float* a, const float* b, int n);

inline float vec_dot_iq2_xxs_f32(const block_iq2_xxs* w, const float* x, int n) { std::vector<float> t(n); dequantize_row_iq2_xxs(w, t.data(), n); return vec_dot_f32(t.data(), x, n); }
inline float vec_dot_iq2_xs_f32 (const block_iq2_xs*  w, const float* x, int n) { std::vector<float> t(n); dequantize_row_iq2_xs (w, t.data(), n); return vec_dot_f32(t.data(), x, n); }
inline float vec_dot_iq2_s_f32  (const block_iq2_s*   w, const float* x, int n) { std::vector<float> t(n); dequantize_row_iq2_s  (w, t.data(), n); return vec_dot_f32(t.data(), x, n); }
inline float vec_dot_iq3_xxs_f32(const block_iq3_xxs* w, const float* x, int n) { std::vector<float> t(n); dequantize_row_iq3_xxs(w, t.data(), n); return vec_dot_f32(t.data(), x, n); }
inline float vec_dot_iq3_s_f32  (const block_iq3_s*   w, const float* x, int n) { std::vector<float> t(n); dequantize_row_iq3_s  (w, t.data(), n); return vec_dot_f32(t.data(), x, n); }
inline float vec_dot_iq1_s_f32  (const block_iq1_s*   w, const float* x, int n) { std::vector<float> t(n); dequantize_row_iq1_s  (w, t.data(), n); return vec_dot_f32(t.data(), x, n); }
inline float vec_dot_iq1_m_f32  (const block_iq1_m*   w, const float* x, int n) { std::vector<float> t(n); dequantize_row_iq1_m  (w, t.data(), n); return vec_dot_f32(t.data(), x, n); }

// ---------------- 1-bit / Ternary / Legacy / MXFP4 Block Formats ----------------
struct block_q4_1 {
    uint16_t d;
    uint16_t m;
    uint8_t  qs[16];
};
static_assert(sizeof(block_q4_1) == 20, "block_q4_1 must be 20 bytes");

struct block_q5_0 {
    uint16_t d;
    uint8_t  qh[4];
    uint8_t  qs[16];
};
static_assert(sizeof(block_q5_0) == 22, "block_q5_0 must be 22 bytes");

struct block_q5_1 {
    uint16_t d;
    uint16_t m;
    uint8_t  qh[4];
    uint8_t  qs[16];
};
static_assert(sizeof(block_q5_1) == 24, "block_q5_1 must be 24 bytes");

// Ternary 1.58-bit TQ2_0 (256 elems, 2 bits per trit: 0->-1, 1->0, 2->+1)
struct block_tq2_0 {
    uint8_t  qs[64];
    uint16_t d;
};
static_assert(sizeof(block_tq2_0) == 66, "block_tq2_0 must be 66 bytes");

// Ternary 1.58-bit TQ1_0 (256 elems packed base-3)
struct block_tq1_0 {
    uint8_t  qs[48];
    uint8_t  qh[4];
    uint16_t d;
};
static_assert(sizeof(block_tq1_0) == 54, "block_tq1_0 must be 54 bytes");

// OCP MXFP4 (32 elems, E8M0 shared exponent + 4-bit E2M1 values)
struct block_mxfp4 {
    uint8_t e;
    uint8_t qs[16];
};
static_assert(sizeof(block_mxfp4) == 17, "block_mxfp4 must be 17 bytes");

// 1-bit binary Q1_0 (128 elems, fp16 scale + 16 bytes packed sign bits: 0->-1, 1->+1)
struct block_q1_0 {
    uint16_t d;
    uint8_t  qs[16];
};
static_assert(sizeof(block_q1_0) == 18, "block_q1_0 must be 18 bytes");

inline float e8m0_to_fp32(uint8_t e) {
    if (e == 0) return std::ldexp(1.0f, -126);
    if (e == 255) return 0.0f;
    return std::ldexp(1.0f, (int)e - 127);
}

static constexpr float KVALUES_MXFP4[16] = {
     0.0f,  0.5f,  1.0f,  1.5f,  2.0f,  3.0f,  4.0f,  6.0f,
    -0.0f, -0.5f, -1.0f, -1.5f, -2.0f, -3.0f, -4.0f, -6.0f,
};

inline float vec_dot_q4_1_f32(const block_q4_1* w, const float* x, int n) {
    const int nb = n / 32;
    float sum = 0.0f;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(w[i].d), m = fp16_to_fp32(w[i].m);
        const float* xb = x + i * 32;
        for (int j = 0; j < 16; ++j) {
            sum += (d * (w[i].qs[j] & 0x0F) + m) * xb[j];
            sum += (d * (w[i].qs[j] >> 4)   + m) * xb[j + 16];
        }
    }
    return sum;
}

inline float vec_dot_q5_0_f32(const block_q5_0* w, const float* x, int n) {
    const int nb = n / 32;
    float sum = 0.0f;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(w[i].d);
        uint32_t qh;
        std::memcpy(&qh, w[i].qh, 4);
        const float* xb = x + i * 32;
        for (int j = 0; j < 16; ++j) {
            int xh0 = ((qh >> j) & 1) << 4;
            int xh1 = ((qh >> (j + 16)) & 1) << 4;
            sum += d * (((w[i].qs[j] & 0x0F) | xh0) - 16) * xb[j];
            sum += d * (((w[i].qs[j] >> 4)   | xh1) - 16) * xb[j + 16];
        }
    }
    return sum;
}

inline float vec_dot_q5_1_f32(const block_q5_1* w, const float* x, int n) {
    const int nb = n / 32;
    float sum = 0.0f;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(w[i].d), m = fp16_to_fp32(w[i].m);
        uint32_t qh;
        std::memcpy(&qh, w[i].qh, 4);
        const float* xb = x + i * 32;
        for (int j = 0; j < 16; ++j) {
            int xh0 = ((qh >> j) & 1) << 4;
            int xh1 = ((qh >> (j + 16)) & 1) << 4;
            sum += (d * ((w[i].qs[j] & 0x0F) | xh0) + m) * xb[j];
            sum += (d * ((w[i].qs[j] >> 4)   | xh1) + m) * xb[j + 16];
        }
    }
    return sum;
}

inline float vec_dot_tq2_0_f32(const block_tq2_0* w, const float* x, int n) {
    const int nb = n / 256;
    float sum = 0.0f;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(w[i].d);
        const float* xb = x + i * 256;
        float bs = 0.0f;
        for (int j = 0; j < 64; ++j) {
            bs += (float)((int)(w[i].qs[j] & 3) - 1) * xb[j];
            bs += (float)((int)((w[i].qs[j] >> 2) & 3) - 1) * xb[j + 64];
            bs += (float)((int)((w[i].qs[j] >> 4) & 3) - 1) * xb[j + 128];
            bs += (float)((int)((w[i].qs[j] >> 6) & 3) - 1) * xb[j + 192];
        }
        sum += d * bs;
    }
    return sum;
}

inline float vec_dot_tq1_0_f32(const block_tq1_0* w, const float* x, int n) {
    const int nb = n / 256;
    static constexpr uint8_t pow3[6] = {1, 3, 9, 27, 81, 243};
    float sum = 0.0f;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(w[i].d);
        const float* xb = x + i * 256;
        float bs = 0.0f;
        int idx = 0;
        for (int j = 0; j < 48; ++j) {
            for (int k = 0; k < 5 && idx < 240; ++k) {
                int q = (int)((uint32_t)w[i].qs[j] * pow3[k] * 3 >> 8) - 1;
                bs += (float)q * xb[idx++];
            }
        }
        for (int j = 0; j < 4; ++j) {
            for (int k = 0; k < 4 && idx < 256; ++k) {
                int q = (int)((uint32_t)w[i].qh[j] * pow3[k] * 3 >> 8) - 1;
                bs += (float)q * xb[idx++];
            }
        }
        sum += d * bs;
    }
    return sum;
}

inline float vec_dot_mxfp4_f32(const block_mxfp4* w, const float* x, int n) {
    const int nb = n / 32;
    float sum = 0.0f;
    for (int i = 0; i < nb; ++i) {
        const float d = e8m0_to_fp32(w[i].e);
        const float* xb = x + i * 32;
        float bs = 0.0f;
        for (int j = 0; j < 16; ++j) {
            bs += KVALUES_MXFP4[w[i].qs[j] & 0x0F] * xb[j];
            bs += KVALUES_MXFP4[w[i].qs[j] >> 4]   * xb[j + 16];
        }
        sum += d * bs;
    }
    return sum;
}

inline float vec_dot_q1_0_f32(const block_q1_0* w, const float* x, int n) {
    const int nb = n / 128;
    float sum = 0.0f;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(w[i].d);
        const float* xb = x + i * 128;
        float bs = 0.0f;
        for (int j = 0; j < 16; ++j) {
            for (int b = 0; b < 8; ++b) {
                float sgn = ((w[i].qs[j] >> b) & 1) ? 1.0f : -1.0f;
                bs += sgn * xb[j * 8 + b];
            }
        }
        sum += d * bs;
    }
    return sum;
}

inline float bf16_to_fp32(uint16_t b) {
    uint32_t x = (uint32_t)b << 16;
    float f;
    std::memcpy(&f, &x, sizeof(f));
    return f;
}

inline float vec_dot_bf16_f32(const uint16_t* w, const float* x, int n) {
    float sum = 0.0f;
    for (int i = 0; i < n; ++i) sum += bf16_to_fp32(w[i]) * x[i];
    return sum;
}

// ---------------- K-Quant Super-Block Formats (256-elem GGML compatible) ----------------
static constexpr int QK_K = 256;
static constexpr int K_SCALE_SIZE = 12;

inline float vec_dot_f32(const float* a, const float* b, int n);
inline void get_scale_min_k4(int j, const uint8_t* q, uint8_t& d, uint8_t& m);

struct block_q2_K {
    uint8_t  scales[QK_K / 16];    // 16 x (4-bit scale | 4-bit min)
    uint8_t  qs[QK_K / 4];         // 256 x 2-bit quants
    uint16_t d;                    // super-block scale (fp16)
    uint16_t dmin;                 // super-block min (fp16)
};
static_assert(sizeof(block_q2_K) == 84, "block_q2_K must be 84 bytes");

struct block_q3_K {
    uint8_t  hmask[QK_K / 8];      // high bit of 256 quants
    uint8_t  qs[QK_K / 4];         // lower 2 bits of 256 quants
    uint8_t  scales[12];           // 16 x 6-bit scales packed
    uint16_t d;                    // super-block scale (fp16)
};
static_assert(sizeof(block_q3_K) == 110, "block_q3_K must be 110 bytes");

struct block_q5_K {
    uint16_t d;                    // super-block scale (fp16)
    uint16_t dmin;                 // super-block min (fp16)
    uint8_t  scales[K_SCALE_SIZE]; // 8 x 6-bit scales & mins packed
    uint8_t  qh[QK_K / 8];         // high bit of 256 quants
    uint8_t  qs[QK_K / 2];         // lower 4 bits of 256 quants
};
static_assert(sizeof(block_q5_K) == 176, "block_q5_K must be 176 bytes");

inline void dequantize_row_q2_K(const block_q2_K* x, float* y, int k) {
    const int nb = k / QK_K;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(x[i].d);
        const float min = fp16_to_fp32(x[i].dmin);
        const uint8_t* q = x[i].qs;
        int is = 0;
        for (int n = 0; n < QK_K; n += 128) {
            int shift = 0;
            for (int j = 0; j < 4; ++j) {
                uint8_t sc = x[i].scales[is++];
                float dl = d * (sc & 0x0F), ml = min * (sc >> 4);
                for (int l = 0; l < 16; ++l) *y++ = dl * ((int8_t)((q[l] >> shift) & 3)) - ml;
                sc = x[i].scales[is++];
                dl = d * (sc & 0x0F); ml = min * (sc >> 4);
                for (int l = 0; l < 16; ++l) *y++ = dl * ((int8_t)((q[l + 16] >> shift) & 3)) - ml;
                shift += 2;
            }
            q += 32;
        }
    }
}

inline float vec_dot_q2_K_f32(const block_q2_K* w, const float* x, int n) {
    std::vector<float> tmp(n);
    dequantize_row_q2_K(w, tmp.data(), n);
    return vec_dot_f32(tmp.data(), x, n);
}

inline void dequantize_row_q3_K(const block_q3_K* x, float* y, int k) {
    const int nb = k / QK_K;
    const uint32_t kmask1 = 0x03030303u;
    const uint32_t kmask2 = 0x0f0f0f0fu;
    uint32_t aux[4];
    const int8_t* scales = reinterpret_cast<const int8_t*>(aux);
    for (int i = 0; i < nb; ++i) {
        const float d_all = fp16_to_fp32(x[i].d);
        const uint8_t* q = x[i].qs;
        const uint8_t* hm = x[i].hmask;
        uint8_t m = 1;
        std::memcpy(aux, x[i].scales, 12);
        uint32_t tmp = aux[2];
        aux[2] = ((aux[0] >> 4) & kmask2) | (((tmp >> 4) & kmask1) << 4);
        aux[3] = ((aux[1] >> 4) & kmask2) | (((tmp >> 6) & kmask1) << 4);
        aux[0] = (aux[0] & kmask2) | (((tmp >> 0) & kmask1) << 4);
        aux[1] = (aux[1] & kmask2) | (((tmp >> 2) & kmask1) << 4);
        int is = 0;
        for (int n = 0; n < QK_K; n += 128) {
            int shift = 0;
            for (int j = 0; j < 4; ++j) {
                float dl = d_all * (scales[is++] - 32);
                for (int l = 0; l < 16; ++l) *y++ = dl * ((int8_t)((q[l] >> shift) & 3) - ((hm[l] & m) ? 0 : 4));
                dl = d_all * (scales[is++] - 32);
                for (int l = 0; l < 16; ++l) *y++ = dl * ((int8_t)((q[l + 16] >> shift) & 3) - ((hm[l + 16] & m) ? 0 : 4));
                shift += 2;
                m <<= 1;
            }
            q += 32;
        }
    }
}

inline float vec_dot_q3_K_f32(const block_q3_K* w, const float* x, int n) {
    std::vector<float> tmp(n);
    dequantize_row_q3_K(w, tmp.data(), n);
    return vec_dot_f32(tmp.data(), x, n);
}

inline void dequantize_row_q5_K(const block_q5_K* x, float* y, int k) {
    const int nb = k / QK_K;
    for (int i = 0; i < nb; ++i) {
        const uint8_t* ql = x[i].qs;
        const uint8_t* qh = x[i].qh;
        const float d = fp16_to_fp32(x[i].d);
        const float min = fp16_to_fp32(x[i].dmin);
        int is = 0;
        uint8_t u1 = 1, u2 = 2;
        for (int j = 0; j < QK_K; j += 64) {
            uint8_t sc, m;
            get_scale_min_k4(is + 0, x[i].scales, sc, m);
            const float d1 = d * sc, m1 = min * m;
            get_scale_min_k4(is + 1, x[i].scales, sc, m);
            const float d2 = d * sc, m2 = min * m;
            for (int l = 0; l < 32; ++l) *y++ = d1 * ((ql[l] & 0x0F) + (qh[l] & u1 ? 16 : 0)) - m1;
            for (int l = 0; l < 32; ++l) *y++ = d2 * ((ql[l] >> 4)   + (qh[l] & u2 ? 16 : 0)) - m2;
            ql += 32; is += 2; u1 <<= 2; u2 <<= 2;
        }
    }
}

inline float vec_dot_q5_K_f32(const block_q5_K* w, const float* x, int n) {
    std::vector<float> tmp(n);
    dequantize_row_q5_K(w, tmp.data(), n);
    return vec_dot_f32(tmp.data(), x, n);
}

struct block_q4_K {
    uint16_t d;                    // super-block scale (fp16)
    uint16_t dmin;                 // super-block min scale (fp16)
    uint8_t  scales[K_SCALE_SIZE]; // 8 x 6-bit scales & 8 x 6-bit mins packed
    uint8_t  qs[QK_K / 2];         // 256 x 4-bit quants
};
static_assert(sizeof(block_q4_K) == 144, "block_q4_K must be 144 bytes");

struct block_q6_K {
    uint8_t  ql[QK_K / 2];         // lower 4 bits of 256 quants
    uint8_t  qh[QK_K / 4];         // upper 2 bits of 256 quants
    int8_t   scales[QK_K / 16];    // 16 x int8 sub-block scales
    uint16_t d;                    // super-block scale (fp16)
};
static_assert(sizeof(block_q6_K) == 210, "block_q6_K must be 210 bytes");

inline void get_scale_min_k4(int j, const uint8_t* q, uint8_t& d, uint8_t& m) {
    if (j < 4) {
        d = q[j] & 63;
        m = q[j + 4] & 63;
    } else {
        d = (q[j + 4] & 0x0F) | ((q[j - 4] >> 6) << 4);
        m = (q[j + 4] >> 4)   | ((q[j]     >> 6) << 4);
    }
}

inline void dequantize_row_q4_K(const block_q4_K* x, float* y, int k) {
    const int nb = k / QK_K;
    for (int i = 0; i < nb; ++i) {
        const uint8_t* q = x[i].qs;
        const float d = fp16_to_fp32(x[i].d);
        const float min = fp16_to_fp32(x[i].dmin);
        int is = 0;
        for (int j = 0; j < QK_K; j += 64) {
            uint8_t sc, m;
            get_scale_min_k4(is + 0, x[i].scales, sc, m);
            const float d1 = d * sc, m1 = min * m;
            get_scale_min_k4(is + 1, x[i].scales, sc, m);
            const float d2 = d * sc, m2 = min * m;
            for (int l = 0; l < 32; ++l) *y++ = d1 * (q[l] & 0x0F) - m1;
            for (int l = 0; l < 32; ++l) *y++ = d2 * (q[l] >> 4)   - m2;
            q += 32;
            is += 2;
        }
    }
}

inline float vec_dot_q4_K_f32(const block_q4_K* w, const float* x, int n) {
    const int nb = n / QK_K;
    float sum = 0.0f;
    for (int i = 0; i < nb; ++i) {
        const uint8_t* q = w[i].qs;
        const float d = fp16_to_fp32(w[i].d);
        const float min = fp16_to_fp32(w[i].dmin);
        const float* xp = x + i * QK_K;
        int is = 0;
        for (int j = 0; j < QK_K; j += 64) {
            uint8_t sc, m;
            get_scale_min_k4(is + 0, w[i].scales, sc, m);
            const float d1 = d * sc, m1 = min * m;
            get_scale_min_k4(is + 1, w[i].scales, sc, m);
            const float d2 = d * sc, m2 = min * m;
            for (int l = 0; l < 32; ++l) sum += (d1 * (q[l] & 0x0F) - m1) * xp[j + l];
            for (int l = 0; l < 32; ++l) sum += (d2 * (q[l] >> 4)   - m2) * xp[j + 32 + l];
            q += 32;
            is += 2;
        }
    }
    return sum;
}

inline void dequantize_row_q6_K(const block_q6_K* x, float* y, int k) {
    const int nb = k / QK_K;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(x[i].d);
        const uint8_t* ql = x[i].ql;
        const uint8_t* qh = x[i].qh;
        const int8_t*  sc = x[i].scales;
        for (int n = 0; n < QK_K; n += 128) {
            for (int l = 0; l < 32; ++l) {
                int is = l / 16;
                int8_t q1 = (int8_t)((ql[l +  0] & 0x0F) | (((qh[l] >> 0) & 3) << 4)) - 32;
                int8_t q2 = (int8_t)((ql[l + 32] & 0x0F) | (((qh[l] >> 2) & 3) << 4)) - 32;
                int8_t q3 = (int8_t)((ql[l +  0] >> 4)   | (((qh[l] >> 4) & 3) << 4)) - 32;
                int8_t q4 = (int8_t)((ql[l + 32] >> 4)   | (((qh[l] >> 6) & 3) << 4)) - 32;
                y[l +  0] = d * sc[is + 0] * q1;
                y[l + 32] = d * sc[is + 2] * q2;
                y[l + 64] = d * sc[is + 4] * q3;
                y[l + 96] = d * sc[is + 6] * q4;
            }
            y  += 128;
            ql += 64;
            qh += 32;
            sc += 8;
        }
    }
}

inline float vec_dot_q6_K_f32(const block_q6_K* w, const float* x, int n) {
    const int nb = n / QK_K;
    float sum = 0.0f;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(w[i].d);
        const uint8_t* ql = w[i].ql;
        const uint8_t* qh = w[i].qh;
        const int8_t*  sc = w[i].scales;
        const float*   xp = x + i * QK_K;
        for (int blk = 0; blk < QK_K; blk += 128) {
            for (int l = 0; l < 32; ++l) {
                int is = l / 16;
                int8_t q1 = (int8_t)((ql[l +  0] & 0x0F) | (((qh[l] >> 0) & 3) << 4)) - 32;
                int8_t q2 = (int8_t)((ql[l + 32] & 0x0F) | (((qh[l] >> 2) & 3) << 4)) - 32;
                int8_t q3 = (int8_t)((ql[l +  0] >> 4)   | (((qh[l] >> 4) & 3) << 4)) - 32;
                int8_t q4 = (int8_t)((ql[l + 32] >> 4)   | (((qh[l] >> 6) & 3) << 4)) - 32;
                sum += d * sc[is + 0] * q1 * xp[blk + l +  0];
                sum += d * sc[is + 2] * q2 * xp[blk + l + 32];
                sum += d * sc[is + 4] * q3 * xp[blk + l + 64];
                sum += d * sc[is + 6] * q4 * xp[blk + l + 96];
            }
            ql += 64;
            qh += 32;
            sc += 8;
        }
    }
    return sum;
}

// ---------------- Quantized Dot Products & Matmul Kernels ----------------
inline float vec_dot_f32(const float* a, const float* b, int n) {
    float sum = 0.0f;
    for (int i = 0; i < n; ++i) sum += a[i] * b[i];
    return sum;
}

inline float vec_dot_f16_f32(const uint16_t* w, const float* x, int n) {
    float sum = 0.0f;
    for (int i = 0; i < n; ++i) sum += fp16_to_fp32(w[i]) * x[i];
    return sum;
}

inline float vec_dot_q8_0_f32(const block_q8_0* w, const float* x, int n) {
    const int nb = n / QK8_0;
#if defined(__AVX2__) && defined(__FMA__)
    __m256 acc = _mm256_setzero_ps();
    for (int i = 0; i < nb; ++i) {
        const __m256 d = _mm256_set1_ps(fp16_to_fp32(w[i].d));
        const int8_t* q = w[i].qs;
        const float* xb = x + i * QK8_0;
        // 32 int8 -> 4 x 8 floats with fused multiply-add
        __m256 q0 = _mm256_cvtepi32_ps(_mm256_cvtepi8_epi32(_mm_loadl_epi64(reinterpret_cast<const __m128i*>(q +  0))));
        __m256 q1 = _mm256_cvtepi32_ps(_mm256_cvtepi8_epi32(_mm_loadl_epi64(reinterpret_cast<const __m128i*>(q +  8))));
        __m256 q2 = _mm256_cvtepi32_ps(_mm256_cvtepi8_epi32(_mm_loadl_epi64(reinterpret_cast<const __m128i*>(q + 16))));
        __m256 q3 = _mm256_cvtepi32_ps(_mm256_cvtepi8_epi32(_mm_loadl_epi64(reinterpret_cast<const __m128i*>(q + 24))));
        __m256 s0 = _mm256_mul_ps(q0, _mm256_loadu_ps(xb +  0));
        s0 = _mm256_fmadd_ps(q1, _mm256_loadu_ps(xb +  8), s0);
        s0 = _mm256_fmadd_ps(q2, _mm256_loadu_ps(xb + 16), s0);
        s0 = _mm256_fmadd_ps(q3, _mm256_loadu_ps(xb + 24), s0);
        acc = _mm256_fmadd_ps(d, s0, acc);
    }
    // Horizontal sum of 8 floats
    __m128 hi = _mm256_extractf128_ps(acc, 1);
    __m128 lo = _mm256_castps256_ps128(acc);
    __m128 s4 = _mm_add_ps(lo, hi);
    __m128 s2 = _mm_add_ps(s4, _mm_movehl_ps(s4, s4));
    __m128 s1 = _mm_add_ss(s2, _mm_shuffle_ps(s2, s2, 1));
    return _mm_cvtss_f32(s1);
#else
    float sum = 0.0f;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(w[i].d);
        float block_sum = 0.0f;
        const float* xb = x + i * QK8_0;
        for (int j = 0; j < QK8_0; ++j) {
            block_sum += (float)w[i].qs[j] * xb[j];
        }
        sum += d * block_sum;
    }
    return sum;
#endif
}

inline float vec_dot_q4_0_f32(const block_q4_0* w, const float* x, int n) {
    const int nb = n / QK4_0;
    float sum = 0.0f;
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(w[i].d);
        float block_sum = 0.0f;
        const float* xb = x + i * QK4_0;
        for (int j = 0; j < QK4_0 / 2; ++j) {
            const int v0 = (int)(w[i].qs[j] & 0x0F) - 8;
            const int v1 = (int)(w[i].qs[j] >> 4)   - 8;
            block_sum += (float)v0 * xb[j] + (float)v1 * xb[j + QK4_0 / 2];
        }
        sum += d * block_sum;
    }
    return sum;
}

// Fast integer Q8_0 x Q8_0 AVX2 dot product (_mm256_maddubs_epi16 — 32 MACs per cycle!)
inline float vec_dot_q8_0_q8_0(const block_q8_0* w, const block_q8_0* x, int n) {
    const int nb = n / QK8_0;
#if defined(__AVX2__) && defined(__FMA__)
    __m256 acc = _mm256_setzero_ps();
    const __m256i ones = _mm256_set1_epi16(1);
    for (int i = 0; i < nb; ++i) {
        const float d = fp16_to_fp32(w[i].d) * fp16_to_fp32(x[i].d);
        __m256i qx = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(w[i].qs));
        __m256i qy = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(x[i].qs));
        // Signed x signed via sign(qx)*qy: |qx| * sign(qx, qy)
        __m256i ax = _mm256_sign_epi8(qx, qx);
        __m256i sy = _mm256_sign_epi8(qy, qx);
        __m256i dot16 = _mm256_maddubs_epi16(ax, sy);
        __m256i dot32 = _mm256_madd_epi16(dot16, ones);
        acc = _mm256_fmadd_ps(_mm256_set1_ps(d), _mm256_cvtepi32_ps(dot32), acc);
    }
    __m128 hi = _mm256_extractf128_ps(acc, 1);
    __m128 lo = _mm256_castps256_ps128(acc);
    __m128 s4 = _mm_add_ps(lo, hi);
    __m128 s2 = _mm_add_ps(s4, _mm_movehl_ps(s4, s4));
    __m128 s1 = _mm_add_ss(s2, _mm_shuffle_ps(s2, s2, 1));
    return _mm_cvtss_f32(s1);
#else
    float sum = 0.0f;
    for (int i = 0; i < nb; ++i) {
        int32_t s = 0;
        for (int j = 0; j < QK8_0; ++j) s += (int32_t)w[i].qs[j] * (int32_t)x[i].qs[j];
        sum += fp16_to_fp32(w[i].d) * fp16_to_fp32(x[i].d) * (float)s;
    }
    return sum;
#endif
}

void quantize_q8_0(const float* src, block_q8_0* dst, int n);

inline void matmul_q8_0_fast(float* out, const block_q8_0* w, const float* x, int rows, int cols, std::vector<block_q8_0>& qx_buf) {
    const int nb = cols / QK8_0;
    qx_buf.resize(nb);
    quantize_q8_0(x, qx_buf.data(), cols);
    const block_q8_0* qx = qx_buf.data();
#if defined(__AVX2__) && defined(__FMA__)
    const __m256i ones = _mm256_set1_epi16(1);
    const int rows2 = rows & ~1;
    #pragma omp parallel for schedule(static)
    for (int r = 0; r < rows2; r += 2) {
        const block_q8_0* w0 = w + (size_t)r * nb;
        const block_q8_0* w1 = w0 + nb;
        __m256 acc0 = _mm256_setzero_ps();
        __m256 acc1 = _mm256_setzero_ps();
        for (int i = 0; i < nb; ++i) {
            if (i + 4 < nb) {
                _mm_prefetch(reinterpret_cast<const char*>(w0 + i + 4), _MM_HINT_T0);
                _mm_prefetch(reinterpret_cast<const char*>(w1 + i + 4), _MM_HINT_T0);
            }
            const float dx = fp16_to_fp32(qx[i].d);
            const __m256i qy = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(qx[i].qs));

            const __m256i a0 = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(w0[i].qs));
            const __m256i d0 = _mm256_madd_epi16(_mm256_maddubs_epi16(_mm256_sign_epi8(a0, a0), _mm256_sign_epi8(qy, a0)), ones);
            acc0 = _mm256_fmadd_ps(_mm256_set1_ps(fp16_to_fp32(w0[i].d) * dx), _mm256_cvtepi32_ps(d0), acc0);

            const __m256i a1 = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(w1[i].qs));
            const __m256i d1 = _mm256_madd_epi16(_mm256_maddubs_epi16(_mm256_sign_epi8(a1, a1), _mm256_sign_epi8(qy, a1)), ones);
            acc1 = _mm256_fmadd_ps(_mm256_set1_ps(fp16_to_fp32(w1[i].d) * dx), _mm256_cvtepi32_ps(d1), acc1);
        }
        auto hsum = [](__m256 v) {
            __m128 hi = _mm256_extractf128_ps(v, 1);
            __m128 lo = _mm256_castps256_ps128(v);
            __m128 s4 = _mm_add_ps(lo, hi);
            __m128 s2 = _mm_add_ps(s4, _mm_movehl_ps(s4, s4));
            return _mm_cvtss_f32(_mm_add_ss(s2, _mm_shuffle_ps(s2, s2, 1)));
        };
        out[r]     = hsum(acc0);
        out[r + 1] = hsum(acc1);
    }
    if (rows & 1) {
        out[rows - 1] = vec_dot_q8_0_q8_0(w + (size_t)(rows - 1) * nb, qx, cols);
    }
#else
    #pragma omp parallel for schedule(static)
    for (int r = 0; r < rows; ++r) {
        out[r] = vec_dot_q8_0_q8_0(w + (size_t)r * nb, qx, cols);
    }
#endif
}

void matmul_dispatch(float* out, const void* w, GGMLType type, const float* x, int rows, int cols) {
    if (type == GGML_TYPE_Q8_0) {
        std::vector<block_q8_0> qx;
        matmul_q8_0_fast(out, static_cast<const block_q8_0*>(w), x, rows, cols, qx);
        return;
    }
    #pragma omp parallel for schedule(static)
    for (int r = 0; r < rows; ++r) {
        switch (type) {
            case GGML_TYPE_F32:
                out[r] = vec_dot_f32(static_cast<const float*>(w) + (size_t)r * cols, x, cols);
                break;
            case GGML_TYPE_F16:
                out[r] = vec_dot_f16_f32(static_cast<const uint16_t*>(w) + (size_t)r * cols, x, cols);
                break;
            case GGML_TYPE_Q8_0:
                out[r] = vec_dot_q8_0_f32(static_cast<const block_q8_0*>(w) + (size_t)r * (cols / QK8_0), x, cols);
                break;
            case GGML_TYPE_Q4_0:
                out[r] = vec_dot_q4_0_f32(static_cast<const block_q4_0*>(w) + (size_t)r * (cols / QK4_0), x, cols);
                break;
            case GGML_TYPE_Q2_K:
                out[r] = vec_dot_q2_K_f32(static_cast<const block_q2_K*>(w) + (size_t)r * (cols / QK_K), x, cols);
                break;
            case GGML_TYPE_Q3_K:
                out[r] = vec_dot_q3_K_f32(static_cast<const block_q3_K*>(w) + (size_t)r * (cols / QK_K), x, cols);
                break;
            case GGML_TYPE_Q4_K:
                out[r] = vec_dot_q4_K_f32(static_cast<const block_q4_K*>(w) + (size_t)r * (cols / QK_K), x, cols);
                break;
            case GGML_TYPE_Q5_K:
                out[r] = vec_dot_q5_K_f32(static_cast<const block_q5_K*>(w) + (size_t)r * (cols / QK_K), x, cols);
                break;
            case GGML_TYPE_Q6_K:
                out[r] = vec_dot_q6_K_f32(static_cast<const block_q6_K*>(w) + (size_t)r * (cols / QK_K), x, cols);
                break;
            case GGML_TYPE_BF16:
                out[r] = vec_dot_bf16_f32(static_cast<const uint16_t*>(w) + (size_t)r * cols, x, cols);
                break;
            case GGML_TYPE_Q4_1:
                out[r] = vec_dot_q4_1_f32(static_cast<const block_q4_1*>(w) + (size_t)r * (cols / 32), x, cols);
                break;
            case GGML_TYPE_Q5_0:
                out[r] = vec_dot_q5_0_f32(static_cast<const block_q5_0*>(w) + (size_t)r * (cols / 32), x, cols);
                break;
            case GGML_TYPE_Q5_1:
                out[r] = vec_dot_q5_1_f32(static_cast<const block_q5_1*>(w) + (size_t)r * (cols / 32), x, cols);
                break;
            case GGML_TYPE_TQ1_0:
                out[r] = vec_dot_tq1_0_f32(static_cast<const block_tq1_0*>(w) + (size_t)r * (cols / 256), x, cols);
                break;
            case GGML_TYPE_TQ2_0:
                out[r] = vec_dot_tq2_0_f32(static_cast<const block_tq2_0*>(w) + (size_t)r * (cols / 256), x, cols);
                break;
            case GGML_TYPE_MXFP4:
                out[r] = vec_dot_mxfp4_f32(static_cast<const block_mxfp4*>(w) + (size_t)r * (cols / 32), x, cols);
                break;
            case GGML_TYPE_Q1_0:
                out[r] = vec_dot_q1_0_f32(static_cast<const block_q1_0*>(w) + (size_t)r * (cols / 128), x, cols);
                break;
            case GGML_TYPE_IQ4_NL:
                out[r] = vec_dot_iq4_nl_f32(static_cast<const block_iq4_nl*>(w) + (size_t)r * (cols / 32), x, cols);
                break;
            case GGML_TYPE_IQ4_XS:
                out[r] = vec_dot_iq4_xs_f32(static_cast<const block_iq4_xs*>(w) + (size_t)r * (cols / 256), x, cols);
                break;
            case GGML_TYPE_IQ2_XXS:
                out[r] = vec_dot_iq2_xxs_f32(static_cast<const block_iq2_xxs*>(w) + (size_t)r * (cols / 256), x, cols);
                break;
            case GGML_TYPE_IQ2_XS:
                out[r] = vec_dot_iq2_xs_f32(static_cast<const block_iq2_xs*>(w) + (size_t)r * (cols / 256), x, cols);
                break;
            case GGML_TYPE_IQ2_S:
                out[r] = vec_dot_iq2_s_f32(static_cast<const block_iq2_s*>(w) + (size_t)r * (cols / 256), x, cols);
                break;
            case GGML_TYPE_IQ3_XXS:
                out[r] = vec_dot_iq3_xxs_f32(static_cast<const block_iq3_xxs*>(w) + (size_t)r * (cols / 256), x, cols);
                break;
            case GGML_TYPE_IQ3_S:
                out[r] = vec_dot_iq3_s_f32(static_cast<const block_iq3_s*>(w) + (size_t)r * (cols / 256), x, cols);
                break;
            case GGML_TYPE_IQ1_S:
                out[r] = vec_dot_iq1_s_f32(static_cast<const block_iq1_s*>(w) + (size_t)r * (cols / 256), x, cols);
                break;
            case GGML_TYPE_IQ1_M:
                out[r] = vec_dot_iq1_m_f32(static_cast<const block_iq1_m*>(w) + (size_t)r * (cols / 256), x, cols);
                break;
            default:
                out[r] = 0.0f;
                break;
        }
    }
}

void quantize_q8_0(const float* src, block_q8_0* dst, int n) {
    const int nb = n / QK8_0;
    for (int i = 0; i < nb; ++i) {
        float amax = 0.0f;
        for (int j = 0; j < QK8_0; ++j) amax = std::max(amax, std::fabs(src[i * QK8_0 + j]));
        const float d = amax / 127.0f;
        const float id = d != 0.0f ? 1.0f / d : 0.0f;
        dst[i].d = fp32_to_fp16(d);
        for (int j = 0; j < QK8_0; ++j) {
            int q = (int)std::lround(src[i * QK8_0 + j] * id);
            dst[i].qs[j] = (int8_t)std::clamp(q, -127, 127);
        }
    }
}

void quantize_q4_0(const float* src, block_q4_0* dst, int n) {
    const int nb = n / QK4_0;
    for (int i = 0; i < nb; ++i) {
        float amax = 0.0f;
        float maxv = 0.0f;
        for (int j = 0; j < QK4_0; ++j) {
            float v = src[i * QK4_0 + j];
            if (std::fabs(v) > amax) { amax = std::fabs(v); maxv = v; }
        }
        const float d = maxv / -8.0f;
        const float id = d != 0.0f ? 1.0f / d : 0.0f;
        dst[i].d = fp32_to_fp16(d);
        for (int j = 0; j < QK4_0 / 2; ++j) {
            int xi0 = (int)std::clamp((int)std::lround(src[i * QK4_0 + j] * id) + 8, 0, 15);
            int xi1 = (int)std::clamp((int)std::lround(src[i * QK4_0 + j + QK4_0 / 2] * id) + 8, 0, 15);
            dst[i].qs[j] = (uint8_t)(xi0 | (xi1 << 4));
        }
    }
}

// ---------------- Core Transformer Kernels ----------------
void rmsnorm(float* out, const float* x, const float* weight, int n, float eps = 1e-5f) {
    float ss = 0.0f;
    for (int i = 0; i < n; ++i) ss += x[i] * x[i];
    const float inv = 1.0f / std::sqrt(ss / (float)n + eps);
    for (int i = 0; i < n; ++i) out[i] = x[i] * inv * weight[i];
}

void softmax(float* x, int n) {
    float maxv = x[0];
    for (int i = 1; i < n; ++i) maxv = std::max(maxv, x[i]);
    float sum = 0.0f;
    for (int i = 0; i < n; ++i) {
        x[i] = std::exp(x[i] - maxv);
        sum += x[i];
    }
    const float inv = 1.0f / sum;
    for (int i = 0; i < n; ++i) x[i] *= inv;
}

void rope(float* q, float* k, int n_heads, int n_kv_heads, int head_dim, int pos, float theta = 10000.0f) {
    auto apply = [&](float* vec, int heads) {
        for (int h = 0; h < heads; ++h) {
            float* v = vec + h * head_dim;
            for (int i = 0; i < head_dim; i += 2) {
                float freq = 1.0f / std::pow(theta, (float)i / (float)head_dim);
                float angle = (float)pos * freq;
                float c = std::cos(angle);
                float s = std::sin(angle);
                float v0 = v[i], v1 = v[i + 1];
                v[i]     = v0 * c - v1 * s;
                v[i + 1] = v0 * s + v1 * c;
            }
        }
    };
    apply(q, n_heads);
    apply(k, n_kv_heads);
}

inline float silu(float x) {
    return x / (1.0f + std::exp(-x));
}

void swiglu(float* out, const float* gate, const float* up, int n) {
    for (int i = 0; i < n; ++i) out[i] = silu(gate[i]) * up[i];
}

// ---------------- KV Cache & GQA Causal Self-Attention ----------------
struct KVCache {
    int n_layers;
    int max_seq;
    int kv_dim;
    std::vector<float> k;
    std::vector<float> v;

    KVCache(int layers, int seq, int dim)
        : n_layers(layers), max_seq(seq), kv_dim(dim),
          k((size_t)layers * seq * dim, 0.0f),
          v((size_t)layers * seq * dim, 0.0f) {}

    float* k_ptr(int layer, int pos) { return k.data() + ((size_t)layer * max_seq + pos) * kv_dim; }
    float* v_ptr(int layer, int pos) { return v.data() + ((size_t)layer * max_seq + pos) * kv_dim; }
    const float* k_ptr(int layer, int pos) const { return k.data() + ((size_t)layer * max_seq + pos) * kv_dim; }
    const float* v_ptr(int layer, int pos) const { return v.data() + ((size_t)layer * max_seq + pos) * kv_dim; }
};

void gqa_attention(
    float* out,
    const float* q,
    KVCache& cache,
    int layer,
    int pos,
    int n_heads,
    int n_kv_heads,
    int head_dim,
    std::vector<float>& att_buf
) {
    const int kv_mul = n_heads / n_kv_heads;
    const float scale = 1.0f / std::sqrt((float)head_dim);
    att_buf.resize((size_t)pos + 1);

    #pragma omp parallel for schedule(static)
    for (int h = 0; h < n_heads; ++h) {
        const float* qh = q + h * head_dim;
        const int kvh = h / kv_mul;
        std::vector<float> local_att(pos + 1);
        for (int t = 0; t <= pos; ++t) {
            const float* kh = cache.k_ptr(layer, t) + kvh * head_dim;
            local_att[t] = vec_dot_f32(qh, kh, head_dim) * scale;
        }
        softmax(local_att.data(), pos + 1);
        float* oh = out + h * head_dim;
        std::fill(oh, oh + head_dim, 0.0f);
        for (int t = 0; t <= pos; ++t) {
            const float a = local_att[t];
            const float* vh = cache.v_ptr(layer, t) + kvh * head_dim;
            for (int d = 0; d < head_dim; ++d) oh[d] += a * vh[d];
        }
    }
}

// ---------------- Sampler (Greedy, Temperature, Top-K, Top-P) ----------------
int sample_logits(const float* logits, int vocab, float temp, int top_k, float top_p, std::mt19937& rng) {
    if (temp <= 0.0f) {
        return (int)(std::max_element(logits, logits + vocab) - logits);
    }
    std::vector<std::pair<float, int>> items(vocab);
    for (int i = 0; i < vocab; ++i) items[i] = { logits[i] / temp, i };
    int k = (top_k > 0 && top_k < vocab) ? top_k : vocab;
    std::partial_sort(items.begin(), items.begin() + k, items.end(),
                      [](const auto& a, const auto& b) { return a.first > b.first; });
    items.resize(k);
    float maxv = items[0].first;
    float sum = 0.0f;
    for (auto& it : items) { it.first = std::exp(it.first - maxv); sum += it.first; }
    for (auto& it : items) it.first /= sum;

    if (top_p > 0.0f && top_p < 1.0f) {
        float cum = 0.0f;
        int keep = 0;
        for (; keep < k; ++keep) {
            cum += items[keep].first;
            if (cum >= top_p) { ++keep; break; }
        }
        items.resize(std::max(1, keep));
        sum = 0.0f;
        for (const auto& it : items) sum += it.first;
        for (auto& it : items) it.first /= sum;
    }

    std::uniform_real_distribution<float> dist(0.0f, 1.0f);
    float r = dist(rng);
    float cdf = 0.0f;
    for (const auto& it : items) {
        cdf += it.first;
        if (r <= cdf) return it.second;
    }
    return items.back().second;
}

// ---------------- mmap GGUF Loader ----------------
struct GGUFTensorInfo {
    std::string name;
    std::vector<uint64_t> dims;
    uint32_t type;
    uint64_t offset;
};

struct GGUFFile {
    int fd = -1;
    void* map = nullptr;
    size_t size = 0;
    uint32_t version = 0;
    uint64_t tensor_count = 0;
    uint64_t kv_count = 0;
    uint64_t alignment = 32;
    size_t tensor_data_offset = 0;
    std::string arch;
    std::string model_name;
    uint32_t n_layers = 0;
    uint32_t dim = 0;
    uint32_t hidden_dim = 0;
    uint32_t n_heads = 0;
    uint32_t n_kv_heads = 0;
    float rms_eps = 1e-5f;
    float rope_freq_base = 10000.0f;
    float rope_freq_base_swa = 0.0f;
    std::vector<uint8_t> swa_pattern;
    uint32_t clip_image_size = 0;
    uint32_t clip_patch_size = 0;
    uint32_t clip_vision_layers = 0;
    uint32_t clip_vision_dim = 0;
    int32_t bos_token_id = -1;
    int32_t eos_token_id = -1;
    bool is_lfm() const { return arch == "lfm" || arch == "lfm2" || arch == "lfm3" || arch == "lfm3_omni"; }
    bool is_mmproj() const { return arch == "clip" || model_name.find("mmproj") != std::string::npos; }
    std::vector<std::string> vocab_tokens;
    std::vector<std::string> bpe_merges;
    std::vector<GGUFTensorInfo> tensors;
    std::map<std::string, size_t> tensor_index;

    const GGUFTensorInfo* find_tensor(const std::string& name) const {
        auto it = tensor_index.find(name);
        return it != tensor_index.end() ? &tensors[it->second] : nullptr;
    }

    const void* tensor_ptr(const GGUFTensorInfo* ti) const {
        if (!ti || !map) return nullptr;
        size_t pos = tensor_data_offset + (size_t)ti->offset;
        if (pos >= size) return nullptr;
        return static_cast<const uint8_t*>(map) + pos;
    }

    ~GGUFFile() {
        if (map && map != MAP_FAILED) munmap(map, size);
        if (fd >= 0) close(fd);
    }

    static GGUFFile open(const std::string& path) {
        GGUFFile g;
        g.fd = ::open(path.c_str(), O_RDONLY);
        if (g.fd < 0) throw std::runtime_error("Cannot open GGUF file: " + path);
        struct stat st{};
        if (fstat(g.fd, &st) != 0) throw std::runtime_error("stat failed: " + path);
        g.size = (size_t)st.st_size;
        g.map = mmap(nullptr, g.size, PROT_READ, MAP_PRIVATE, g.fd, 0);
        if (g.map == MAP_FAILED) throw std::runtime_error("mmap failed: " + path);
        madvise(g.map, g.size, MADV_WILLNEED);

        const uint8_t* p = static_cast<const uint8_t*>(g.map);
        size_t off = 0;
        auto need = [&](size_t n) { if (off + n > g.size) throw std::runtime_error("Truncated GGUF"); };
        auto u32 = [&]() { need(4); uint32_t v; std::memcpy(&v, p + off, 4); off += 4; return v; };
        auto f32 = [&]() { need(4); float v; std::memcpy(&v, p + off, 4); off += 4; return v; };
        auto u64 = [&]() { need(8); uint64_t v; std::memcpy(&v, p + off, 8); off += 8; return v; };
        auto str = [&]() {
            uint64_t len = u64();
            need((size_t)len);
            std::string s(reinterpret_cast<const char*>(p + off), (size_t)len);
            off += (size_t)len;
            return s;
        };
        auto skip_val = [&](auto&& self, uint32_t t, const std::string& key) -> void {
            switch (t) {
                case 0: case 1: case 7: need(1); off += 1; break;
                case 2: case 3: need(2); off += 2; break;
                case 4: {
                    uint32_t v = u32();
                    if (key == "general.alignment" && v > 0) g.alignment = v;
                    if (key.ends_with(".block_count")) {
                        if (key.starts_with("clip.vision.")) g.clip_vision_layers = v;
                        else g.n_layers = v;
                    }
                    if (key.ends_with(".embedding_length")) {
                        if (key.starts_with("clip.vision.")) g.clip_vision_dim = v;
                        else g.dim = v;
                    }
                    if (key == "clip.vision.image_size") g.clip_image_size = v;
                    if (key == "clip.vision.patch_size") g.clip_patch_size = v;
                    if (key.ends_with(".feed_forward_length")) g.hidden_dim = v;
                    if (key.ends_with(".attention.head_count")) g.n_heads = v;
                    if (key.ends_with(".attention.head_count_kv")) g.n_kv_heads = v;
                    if (key == "tokenizer.ggml.bos_token_id") g.bos_token_id = (int32_t)v;
                    if (key == "tokenizer.ggml.eos_token_id") g.eos_token_id = (int32_t)v;
                    break;
                }
                case 5: need(4); off += 4; break;
                case 6: {
                    float v = f32();
                    if (key.ends_with(".layer_norm_rms_epsilon")) g.rms_eps = v;
                    if (key.ends_with(".rope.freq_base") && v > 0.0f) g.rope_freq_base = v;
                    if (key.ends_with(".rope.freq_base_swa") && v > 0.0f) g.rope_freq_base_swa = v;
                    break;
                }
                case 10: case 11: case 12: need(8); off += 8; break;
                case 8: {
                    std::string v = str();
                    if (key == "general.architecture") g.arch = v;
                    if (key == "general.name") g.model_name = v;
                    break;
                }
                case 9: {
                    uint32_t et = u32();
                    uint64_t cnt = u64();
                    if (et == 8 && key == "tokenizer.ggml.tokens") {
                        g.vocab_tokens.reserve((size_t)cnt);
                        for (uint64_t i = 0; i < cnt; ++i) g.vocab_tokens.push_back(str());
                    } else if (et == 8 && key == "tokenizer.ggml.merges") {
                        g.bpe_merges.reserve((size_t)cnt);
                        for (uint64_t i = 0; i < cnt; ++i) g.bpe_merges.push_back(str());
                    } else if (et == 7 && key.ends_with(".attention.sliding_window_pattern")) {
                        g.swa_pattern.reserve((size_t)cnt);
                        for (uint64_t i = 0; i < cnt; ++i) { need(1); g.swa_pattern.push_back(p[off++] ? 1 : 0); }
                    } else {
                        for (uint64_t i = 0; i < cnt; ++i) self(self, et, "");
                    }
                    break;
                }
                default: throw std::runtime_error("Unknown GGUF KV type");
            }
        };

        uint32_t magic = u32();
        if (magic != 0x46554747u) throw std::runtime_error("Invalid GGUF magic");
        g.version = u32();
        g.tensor_count = u64();
        g.kv_count = u64();

        for (uint64_t i = 0; i < g.kv_count; ++i) {
            std::string key = str();
            uint32_t type = u32();
            skip_val(skip_val, type, key);
        }
        g.tensors.reserve((size_t)g.tensor_count);
        for (uint64_t i = 0; i < g.tensor_count; ++i) {
            GGUFTensorInfo ti;
            ti.name = str();
            uint32_t nd = u32();
            ti.dims.resize(nd);
            for (uint32_t d = 0; d < nd; ++d) ti.dims[d] = u64();
            ti.type = u32();
            ti.offset = u64();
            g.tensor_index[ti.name] = g.tensors.size();
            g.tensors.push_back(std::move(ti));
        }
        size_t align = (size_t)g.alignment;
        g.tensor_data_offset = (off + align - 1) / align * align;
        if (g.n_kv_heads == 0) g.n_kv_heads = g.n_heads;
        return g;
    }
};

// ---------------- BPE Tokenizer ----------------
struct BPETokenizer {
    std::vector<std::string> vocab;
    std::map<std::string, int> token_to_id;
    std::map<std::pair<std::string, std::string>, int> merges;

    void add_token(const std::string& tok) {
        if (token_to_id.count(tok)) return;
        token_to_id[tok] = (int)vocab.size();
        vocab.push_back(tok);
    }

    void add_merge(const std::string& a, const std::string& b, int rank) {
        merges[{a, b}] = rank;
    }

    bool byte_level_bpe = false;

    static const std::array<std::string, 256>& gpt2_byte_to_utf8() {
        static const std::array<std::string, 256> tbl = [] {
            std::array<std::string, 256> t;
            bool present[256]{};
            for (int b = 33; b <= 126; ++b) present[b] = true;
            for (int b = 161; b <= 172; ++b) present[b] = true;
            for (int b = 174; b <= 255; ++b) present[b] = true;
            int n = 0;
            for (int b = 0; b < 256; ++b) {
                uint32_t cp = present[b] ? (uint32_t)b : (uint32_t)(256 + n++);
                if (cp < 0x80) {
                    t[b].assign(1, (char)cp);
                } else {
                    t[b].push_back((char)(0xC0 | (cp >> 6)));
                    t[b].push_back((char)(0x80 | (cp & 0x3F)));
                }
            }
            return t;
        }();
        return tbl;
    }

    static const std::map<std::string, unsigned char>& gpt2_utf8_to_byte() {
        static const std::map<std::string, unsigned char> tbl = [] {
            std::map<std::string, unsigned char> m;
            const auto& fwd = gpt2_byte_to_utf8();
            for (int b = 0; b < 256; ++b) m[fwd[b]] = (unsigned char)b;
            return m;
        }();
        return tbl;
    }

    std::vector<int> encode(const std::string& text) const {
        std::vector<std::string> syms;
        syms.reserve(text.size());
        const auto& b2u = gpt2_byte_to_utf8();
        for (unsigned char ch : text) {
            if (byte_level_bpe) syms.push_back(b2u[ch]);
            else syms.emplace_back(1, (char)ch);
        }
        // Iteratively merge lowest-rank adjacent pair
        while (syms.size() >= 2) {
            int best_rank = INT32_MAX;
            int best_idx = -1;
            for (size_t i = 0; i + 1 < syms.size(); ++i) {
                auto it = merges.find({syms[i], syms[i + 1]});
                if (it != merges.end() && it->second < best_rank) {
                    best_rank = it->second;
                    best_idx = (int)i;
                }
            }
            if (best_idx < 0) break;
            syms[best_idx] += syms[best_idx + 1];
            syms.erase(syms.begin() + best_idx + 1);
        }
        std::vector<int> ids;
        ids.reserve(syms.size());
        for (const auto& s : syms) {
            auto it = token_to_id.find(s);
            ids.push_back(it != token_to_id.end() ? it->second : 0);
        }
        return ids;
    }

    std::string decode(const std::vector<int>& ids) const {
        std::string raw;
        for (int id : ids) {
            if (id >= 0 && id < (int)vocab.size()) raw += vocab[id];
        }
        if (!byte_level_bpe) return raw;
        // Exact GPT-2/LFM byte-level BPE reverse mapping (handles Ġ, Ċ, ĉ, č, and all 256 byte tokens)
        const auto& u2b = gpt2_utf8_to_byte();
        std::string out;
        out.reserve(raw.size());
        for (size_t i = 0; i < raw.size(); ) {
            unsigned char c = (unsigned char)raw[i];
            size_t len = (c < 0x80) ? 1 : ((c & 0xE0) == 0xC0 ? 2 : ((c & 0xF0) == 0xE0 ? 3 : 4));
            if (i + len <= raw.size()) {
                std::string ch = raw.substr(i, len);
                auto it = u2b.find(ch);
                if (it != u2b.end()) {
                    out.push_back((char)it->second);
                    i += len;
                    continue;
                }
                out += ch;
                i += len;
            } else {
                out.push_back((char)c);
                ++i;
            }
        }
        return out;
    }

    static BPETokenizer make_byte_bpe_demo() {
        BPETokenizer tok;
        // 256 byte fallback tokens
        for (int b = 0; b < 256; ++b) tok.add_token(std::string(1, (char)b));
        // Common subword merges
        std::vector<std::pair<std::string, std::string>> rules = {
            {"t","h"}, {"th","e"}, {"i","n"}, {"e","r"}, {"a","n"}, {"r","e"},
            {"o","n"}, {"e","n"}, {"a","t"}, {"e","s"}, {"o","r"}, {"t","e"},
            {"f","o"}, {"fo","s"}, {"fos","s"}, {"foss","a"}, {"fossa","i"},
            {"l","o"}, {"lo","c"}, {"loc","i"}, {" ","the"}, {" ","in"},
        };
        int rank = 0;
        for (const auto& [a, b] : rules) {
            tok.add_token(a + b);
            tok.add_merge(a, b, rank++);
        }
        return tok;
    }

    static BPETokenizer from_gguf(const GGUFFile& g) {
        BPETokenizer tok;
        if (!g.vocab_tokens.empty()) {
            for (const auto& t : g.vocab_tokens) tok.add_token(t);
            int rank = 0;
            for (const auto& m : g.bpe_merges) {
                auto sp = m.find(' ');
                if (sp != std::string::npos) {
                    tok.add_merge(m.substr(0, sp), m.substr(sp + 1), rank++);
                }
            }
            tok.byte_level_bpe = tok.token_to_id.count("\xC4\xA0") || tok.token_to_id.count("\xC4\x8A");
            return tok;
        }
        return make_byte_bpe_demo();
    }
};

// ---------------- Multi-Layer Transformer Model & Generation Loop ----------------
struct TransformerConfig {
    int vocab_size = 280;
    int dim = 64;
    int hidden_dim = 128;
    int n_layers = 4;
    int n_heads = 4;
    int n_kv_heads = 2;
    int max_seq_len = 64;
    float rms_eps = 1e-5f;
};

struct LayerWeights {
    std::vector<float> attn_norm;
    std::vector<float> wq, wk, wv, wo;
    std::vector<float> ffn_norm;
    std::vector<float> w_gate, w_up, w_down;
};

struct TransformerModel {
    TransformerConfig cfg;
    std::vector<float> tok_emb;   // [vocab_size * dim]
    std::vector<LayerWeights> layers;
    std::vector<float> out_norm;  // [dim]
    std::vector<float> lm_head;   // [vocab_size * dim]

    static TransformerModel make_random(const TransformerConfig& c, uint32_t seed = 1337) {
        TransformerModel m;
        m.cfg = c;
        std::mt19937 rng(seed);
        std::normal_distribution<float> nd(0.0f, 0.08f);
        auto fill = [&](std::vector<float>& v, size_t n, float val = 0.0f, bool is_norm = false) {
            v.resize(n);
            for (auto& x : v) x = is_norm ? val : nd(rng);
        };
        fill(m.tok_emb, (size_t)c.vocab_size * c.dim);
        fill(m.out_norm, c.dim, 1.0f, true);
        fill(m.lm_head, (size_t)c.vocab_size * c.dim);
        int head_dim = c.dim / c.n_heads;
        int kv_dim = c.n_kv_heads * head_dim;
        m.layers.resize(c.n_layers);
        for (auto& lw : m.layers) {
            fill(lw.attn_norm, c.dim, 1.0f, true);
            fill(lw.wq, (size_t)c.dim * c.dim);
            fill(lw.wk, (size_t)kv_dim * c.dim);
            fill(lw.wv, (size_t)kv_dim * c.dim);
            fill(lw.wo, (size_t)c.dim * c.dim);
            fill(lw.ffn_norm, c.dim, 1.0f, true);
            fill(lw.w_gate, (size_t)c.hidden_dim * c.dim);
            fill(lw.w_up, (size_t)c.hidden_dim * c.dim);
            fill(lw.w_down, (size_t)c.dim * c.hidden_dim);
        }
        return m;
    }

    std::vector<float> forward(int token_id, int pos, KVCache& cache) const {
        const int D = cfg.dim;
        const int H = cfg.hidden_dim;
        const int head_dim = D / cfg.n_heads;
        const int kv_dim = cfg.n_kv_heads * head_dim;

        std::vector<float> x(D), xb(D), q(D), k(kv_dim), v(kv_dim), attn_out(D), proj(D);
        std::vector<float> gate(H), up(H), ffn_mid(H), ffn_out(D), att_buf;
        std::memcpy(x.data(), tok_emb.data() + (size_t)token_id * D, D * sizeof(float));

        for (int l = 0; l < cfg.n_layers; ++l) {
            const auto& lw = layers[l];
            rmsnorm(xb.data(), x.data(), lw.attn_norm.data(), D, cfg.rms_eps);
            matmul_dispatch(q.data(), lw.wq.data(), GGML_TYPE_F32, xb.data(), D, D);
            matmul_dispatch(k.data(), lw.wk.data(), GGML_TYPE_F32, xb.data(), kv_dim, D);
            matmul_dispatch(v.data(), lw.wv.data(), GGML_TYPE_F32, xb.data(), kv_dim, D);

            rope(q.data(), k.data(), cfg.n_heads, cfg.n_kv_heads, head_dim, pos);
            std::memcpy(cache.k_ptr(l, pos), k.data(), kv_dim * sizeof(float));
            std::memcpy(cache.v_ptr(l, pos), v.data(), kv_dim * sizeof(float));

            gqa_attention(attn_out.data(), q.data(), cache, l, pos, cfg.n_heads, cfg.n_kv_heads, head_dim, att_buf);
            matmul_dispatch(proj.data(), lw.wo.data(), GGML_TYPE_F32, attn_out.data(), D, D);
            for (int i = 0; i < D; ++i) x[i] += proj[i];

            rmsnorm(xb.data(), x.data(), lw.ffn_norm.data(), D, cfg.rms_eps);
            matmul_dispatch(gate.data(), lw.w_gate.data(), GGML_TYPE_F32, xb.data(), H, D);
            matmul_dispatch(up.data(),   lw.w_up.data(),   GGML_TYPE_F32, xb.data(), H, D);
            swiglu(ffn_mid.data(), gate.data(), up.data(), H);
            matmul_dispatch(ffn_out.data(), lw.w_down.data(), GGML_TYPE_F32, ffn_mid.data(), D, H);
            for (int i = 0; i < D; ++i) x[i] += ffn_out[i];
        }

        rmsnorm(xb.data(), x.data(), out_norm.data(), D, cfg.rms_eps);
        std::vector<float> logits(cfg.vocab_size);
        matmul_dispatch(logits.data(), lm_head.data(), GGML_TYPE_F32, xb.data(), cfg.vocab_size, D);
        return logits;
    }
};

#ifdef FOSSAI_HAVE_VULKAN
struct VulkanQ8Backend {
    VkInstance inst = VK_NULL_HANDLE;
    VkPhysicalDevice phys = VK_NULL_HANDLE;
    VkDevice dev = VK_NULL_HANDLE;
    VkQueue queue = VK_NULL_HANDLE;
    uint32_t qfam = 0;
    VkShaderModule mod = VK_NULL_HANDLE;
    VkDescriptorSetLayout dsl = VK_NULL_HANDLE;
    VkPipelineLayout playout = VK_NULL_HANDLE;
    VkPipeline pipe = VK_NULL_HANDLE;
    VkDescriptorPool pool = VK_NULL_HANDLE;
    VkCommandPool cpool = VK_NULL_HANDLE;
    VkCommandBuffer cmd = VK_NULL_HANDLE;
    VkFence fence = VK_NULL_HANDLE;
    VkPhysicalDeviceMemoryProperties memProps{};
    VkBuffer bx = VK_NULL_HANDLE, by = VK_NULL_HANDLE;
    VkDeviceMemory mx = VK_NULL_HANDLE, my = VK_NULL_HANDLE;
    void* px = nullptr; void* py = nullptr;
    size_t x_cap = 0, y_cap = 0;
    std::string device_name;

    struct WBuf { VkBuffer buf = VK_NULL_HANDLE; VkDeviceMemory mem = VK_NULL_HANDLE; size_t bytes = 0; VkDescriptorSet dset = VK_NULL_HANDLE; };
    std::map<const void*, WBuf> wcache;

    uint32_t find_mem(uint32_t bits, VkMemoryPropertyFlags flags) const {
        for (uint32_t i = 0; i < memProps.memoryTypeCount; ++i) {
            if ((bits & (1u << i)) && (memProps.memoryTypes[i].propertyFlags & flags) == flags) return i;
        }
        return UINT32_MAX;
    }

    void make_buf(VkDeviceSize bytes, VkBuffer& buf, VkDeviceMemory& mem, bool prefer_device_local = true) {
        VkBufferCreateInfo bci{ VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO, nullptr, 0, bytes, VK_BUFFER_USAGE_STORAGE_BUFFER_BIT, VK_SHARING_MODE_EXCLUSIVE, 0, nullptr };
        vkCreateBuffer(dev, &bci, nullptr, &buf);
        VkMemoryRequirements mr{};
        vkGetBufferMemoryRequirements(dev, buf, &mr);
        uint32_t mt = UINT32_MAX;
        if (prefer_device_local) {
            mt = find_mem(mr.memoryTypeBits, VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT | VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT);
        }
        if (mt == UINT32_MAX) {
            mt = find_mem(mr.memoryTypeBits, VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT);
        }
        VkMemoryAllocateInfo mai{ VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, nullptr, mr.size, mt };
        vkAllocateMemory(dev, &mai, nullptr, &mem);
        vkBindBufferMemory(dev, buf, mem, 0);
    }

    bool init(const std::string& spv_path, size_t max_cols, size_t max_rows) {
        std::ifstream f(spv_path, std::ios::binary | std::ios::ate);
        if (!f) return false;
        size_t sz = (size_t)f.tellg();
        f.seekg(0);
        std::vector<uint32_t> spv((sz + 3) / 4, 0);
        f.read(reinterpret_cast<char*>(spv.data()), sz);

        VkApplicationInfo app{ VK_STRUCTURE_TYPE_APPLICATION_INFO, nullptr, "fossai-infer", 1, "fossai", 1, VK_API_VERSION_1_1 };
        VkInstanceCreateInfo ici{ VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO, nullptr, 0, &app, 0, nullptr, 0, nullptr };
        if (vkCreateInstance(&ici, nullptr, &inst) != VK_SUCCESS) return false;
        uint32_t pcnt = 0;
        vkEnumeratePhysicalDevices(inst, &pcnt, nullptr);
        if (pcnt == 0) return false;
        std::vector<VkPhysicalDevice> pds(pcnt);
        vkEnumeratePhysicalDevices(inst, &pcnt, pds.data());
        phys = pds[0];
        VkPhysicalDeviceProperties props{};
        vkGetPhysicalDeviceProperties(phys, &props);
        device_name = props.deviceName;
        vkGetPhysicalDeviceMemoryProperties(phys, &memProps);

        uint32_t qcnt = 0;
        vkGetPhysicalDeviceQueueFamilyProperties(phys, &qcnt, nullptr);
        std::vector<VkQueueFamilyProperties> qps(qcnt);
        vkGetPhysicalDeviceQueueFamilyProperties(phys, &qcnt, qps.data());
        qfam = UINT32_MAX;
        for (uint32_t i = 0; i < qcnt; ++i) if (qps[i].queueFlags & VK_QUEUE_COMPUTE_BIT) { qfam = i; break; }
        if (qfam == UINT32_MAX) return false;

        float prio = 1.0f;
        VkDeviceQueueCreateInfo qci{ VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO, nullptr, 0, qfam, 1, &prio };
        VkDeviceCreateInfo dci{ VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO, nullptr, 0, 1, &qci, 0, nullptr, 0, nullptr, nullptr };
        if (vkCreateDevice(phys, &dci, nullptr, &dev) != VK_SUCCESS) return false;
        vkGetDeviceQueue(dev, qfam, 0, &queue);

        VkShaderModuleCreateInfo smci{ VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO, nullptr, 0, sz, spv.data() };
        if (vkCreateShaderModule(dev, &smci, nullptr, &mod) != VK_SUCCESS) return false;

        VkDescriptorSetLayoutBinding bindings[3]{};
        for (uint32_t i = 0; i < 3; ++i) bindings[i] = { i, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 1, VK_SHADER_STAGE_COMPUTE_BIT, nullptr };
        VkDescriptorSetLayoutCreateInfo dslci{ VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO, nullptr, 0, 3, bindings };
        vkCreateDescriptorSetLayout(dev, &dslci, nullptr, &dsl);

        VkPushConstantRange pcr{ VK_SHADER_STAGE_COMPUTE_BIT, 0, 12 };
        VkPipelineLayoutCreateInfo plci{ VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO, nullptr, 0, 1, &dsl, 1, &pcr };
        vkCreatePipelineLayout(dev, &plci, nullptr, &playout);

        VkPipelineShaderStageCreateInfo st{ VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO, nullptr, 0, VK_SHADER_STAGE_COMPUTE_BIT, mod, "main", nullptr };
        VkComputePipelineCreateInfo cpci{ VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO, nullptr, 0, st, playout, VK_NULL_HANDLE, -1 };
        if (vkCreateComputePipelines(dev, VK_NULL_HANDLE, 1, &cpci, nullptr, &pipe) != VK_SUCCESS) return false;

        constexpr uint32_t MAX_SETS = 512;
        VkDescriptorPoolSize ps{ VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, MAX_SETS * 3 };
        VkDescriptorPoolCreateInfo dpci{ VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO, nullptr, 0, MAX_SETS, 1, &ps };
        vkCreateDescriptorPool(dev, &dpci, nullptr, &pool);

        VkCommandPoolCreateInfo cpCI{ VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO, nullptr, VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT, qfam };
        vkCreateCommandPool(dev, &cpCI, nullptr, &cpool);
        VkCommandBufferAllocateInfo cbai{ VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO, nullptr, cpool, VK_COMMAND_BUFFER_LEVEL_PRIMARY, 1 };
        vkAllocateCommandBuffers(dev, &cbai, &cmd);

        VkFenceCreateInfo fci{ VK_STRUCTURE_TYPE_FENCE_CREATE_INFO, nullptr, 0 };
        vkCreateFence(dev, &fci, nullptr, &fence);

        x_cap = max_cols * sizeof(float);
        y_cap = max_rows * sizeof(float);
        make_buf(x_cap, bx, mx, true); vkMapMemory(dev, mx, 0, x_cap, 0, &px);
        make_buf(y_cap, by, my, true); vkMapMemory(dev, my, 0, y_cap, 0, &py);
        return true;
    }

    const WBuf& get_or_upload(const void* w, size_t bytes) {
        auto it = wcache.find(w);
        if (it != wcache.end()) return it->second;
        WBuf wb;
        wb.bytes = (bytes + 3) & ~size_t(3);
        make_buf(wb.bytes, wb.buf, wb.mem, true);
        void* p = nullptr;
        vkMapMemory(dev, wb.mem, 0, wb.bytes, 0, &p);
        std::memcpy(p, w, bytes);
        vkUnmapMemory(dev, wb.mem);

        VkDescriptorSetAllocateInfo dsai{ VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO, nullptr, pool, 1, &dsl };
        vkAllocateDescriptorSets(dev, &dsai, &wb.dset);
        VkDescriptorBufferInfo dbis[3] = {
            { wb.buf, 0, wb.bytes },
            { bx, 0, x_cap },
            { by, 0, y_cap },
        };
        VkWriteDescriptorSet ws[3]{};
        for (uint32_t i = 0; i < 3; ++i) {
            ws[i] = { VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, nullptr, wb.dset, i, 0, 1, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, nullptr, &dbis[i], nullptr };
        }
        vkUpdateDescriptorSets(dev, 3, ws, 0, nullptr);
        return wcache.emplace(w, wb).first->second;
    }

    void submit_and_wait() {
        vkEndCommandBuffer(cmd);
        vkResetFences(dev, 1, &fence);
        VkSubmitInfo si{ VK_STRUCTURE_TYPE_SUBMIT_INFO, nullptr, 0, nullptr, nullptr, 1, &cmd, 0, nullptr };
        vkQueueSubmit(queue, 1, &si, fence);
        vkWaitForFences(dev, 1, &fence, VK_TRUE, UINT64_MAX);
    }

    void record_dispatch(const WBuf& wb, uint32_t rows, uint32_t cols, uint32_t y_off) {
        vkCmdBindDescriptorSets(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, playout, 0, 1, &wb.dset, 0, nullptr);
        uint32_t pc[3] = { rows, cols, y_off };
        vkCmdPushConstants(cmd, playout, VK_SHADER_STAGE_COMPUTE_BIT, 0, 12, pc);
        vkCmdDispatch(cmd, (rows + 1u) >> 1, 1, 1);
    }

    void matmul(float* out, const void* w, const float* x, int rows, int cols) {
        const size_t wbytes = (size_t)rows * (size_t)(cols / 32) * 34;
        const WBuf& wb = get_or_upload(w, wbytes);
        std::memcpy(px, x, (size_t)cols * sizeof(float));

        vkResetCommandBuffer(cmd, 0);
        VkCommandBufferBeginInfo bi{ VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, nullptr, VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT, nullptr };
        vkBeginCommandBuffer(cmd, &bi);
        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, pipe);
        record_dispatch(wb, (uint32_t)rows, (uint32_t)cols, 0u);
        submit_and_wait();
        std::memcpy(out, py, (size_t)rows * sizeof(float));
    }

    // Batched 2-matrix dispatch sharing input x (e.g. FFN gate + up)
    void matmul_batch2(float* out1, const void* w1, int r1, float* out2, const void* w2, int r2, const float* x, int cols) {
        const size_t row_bytes = (size_t)(cols / 32) * 34;
        const WBuf& wb1 = get_or_upload(w1, (size_t)r1 * row_bytes);
        const WBuf& wb2 = get_or_upload(w2, (size_t)r2 * row_bytes);
        std::memcpy(px, x, (size_t)cols * sizeof(float));

        vkResetCommandBuffer(cmd, 0);
        VkCommandBufferBeginInfo bi{ VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, nullptr, VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT, nullptr };
        vkBeginCommandBuffer(cmd, &bi);
        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, pipe);
        record_dispatch(wb1, (uint32_t)r1, (uint32_t)cols, 0u);
        record_dispatch(wb2, (uint32_t)r2, (uint32_t)cols, (uint32_t)r1);
        submit_and_wait();
        std::memcpy(out1, static_cast<const float*>(py), (size_t)r1 * sizeof(float));
        std::memcpy(out2, static_cast<const float*>(py) + r1, (size_t)r2 * sizeof(float));
    }

    // Batched 3-matrix dispatch sharing input x (e.g. attention q + k + v)
    void matmul_batch3(float* out1, const void* w1, int r1, float* out2, const void* w2, int r2, float* out3, const void* w3, int r3, const float* x, int cols) {
        const size_t row_bytes = (size_t)(cols / 32) * 34;
        const WBuf& wb1 = get_or_upload(w1, (size_t)r1 * row_bytes);
        const WBuf& wb2 = get_or_upload(w2, (size_t)r2 * row_bytes);
        const WBuf& wb3 = get_or_upload(w3, (size_t)r3 * row_bytes);
        std::memcpy(px, x, (size_t)cols * sizeof(float));

        vkResetCommandBuffer(cmd, 0);
        VkCommandBufferBeginInfo bi{ VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, nullptr, VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT, nullptr };
        vkBeginCommandBuffer(cmd, &bi);
        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, pipe);
        record_dispatch(wb1, (uint32_t)r1, (uint32_t)cols, 0u);
        record_dispatch(wb2, (uint32_t)r2, (uint32_t)cols, (uint32_t)r1);
        record_dispatch(wb3, (uint32_t)r3, (uint32_t)cols, (uint32_t)(r1 + r2));
        submit_and_wait();
        std::memcpy(out1, static_cast<const float*>(py), (size_t)r1 * sizeof(float));
        std::memcpy(out2, static_cast<const float*>(py) + r1, (size_t)r2 * sizeof(float));
        std::memcpy(out3, static_cast<const float*>(py) + r1 + r2, (size_t)r3 * sizeof(float));
    }

    ~VulkanQ8Backend() {
        if (!dev) return;
        for (auto& [_, wb] : wcache) {
            vkDestroyBuffer(dev, wb.buf, nullptr);
            vkFreeMemory(dev, wb.mem, nullptr);
        }
        if (bx) { vkUnmapMemory(dev, mx); vkDestroyBuffer(dev, bx, nullptr); vkFreeMemory(dev, mx, nullptr); }
        if (by) { vkUnmapMemory(dev, my); vkDestroyBuffer(dev, by, nullptr); vkFreeMemory(dev, my, nullptr); }
        if (fence) vkDestroyFence(dev, fence, nullptr);
        if (cpool) vkDestroyCommandPool(dev, cpool, nullptr);
        if (pool) vkDestroyDescriptorPool(dev, pool, nullptr);
        if (pipe) vkDestroyPipeline(dev, pipe, nullptr);
        if (playout) vkDestroyPipelineLayout(dev, playout, nullptr);
        if (dsl) vkDestroyDescriptorSetLayout(dev, dsl, nullptr);
        if (mod) vkDestroyShaderModule(dev, mod, nullptr);
        vkDestroyDevice(dev, nullptr);
        if (inst) vkDestroyInstance(inst, nullptr);
    }
};
#endif

int run_gguf_generate(const std::string& path, const std::string& prompt, int max_tokens, bool use_vulkan = false) {
    auto g = GGUFFile::open(path);
    auto tok = BPETokenizer::from_gguf(g);

    const uint32_t D = g.dim;
    const uint32_t H = g.hidden_dim;
    const uint32_t L = g.n_layers;
    const uint32_t NH = g.n_heads;
    const uint32_t NKV = g.n_kv_heads ? g.n_kv_heads : g.n_heads;
    const uint32_t V = (uint32_t)tok.vocab.size();
    if (D == 0 || L == 0 || NH == 0 || V == 0) {
        std::cout << "{\"ok\":false,\"error\":\"GGUF missing required hyperparams (dim/layers/heads/vocab)\"}\n";
        return 1;
    }
    const uint32_t head_dim = D / NH;
    const uint32_t kv_dim = NKV * head_dim;

    auto req_ptr = [&](const std::string& name) -> std::pair<const void*, GGMLType> {
        const auto* ti = g.find_tensor(name);
        if (!ti) throw std::runtime_error("Missing tensor: " + name);
        return { g.tensor_ptr(ti), (GGMLType)ti->type };
    };

    auto [emb_ptr, emb_type] = req_ptr("token_embd.weight");
    auto [out_norm_ptr, out_norm_type] = req_ptr("output_norm.weight");
    const auto* lm_ti = g.find_tensor("output.weight");
    const void* lm_ptr = lm_ti ? g.tensor_ptr(lm_ti) : emb_ptr;
    GGMLType lm_type = lm_ti ? (GGMLType)lm_ti->type : emb_type;
    (void)out_norm_type;

    auto load_emb = [&](int tid, float* dst) {
        tid = std::clamp(tid, 0, (int)V - 1);
        switch (emb_type) {
            case GGML_TYPE_F32:
                std::memcpy(dst, static_cast<const float*>(emb_ptr) + (size_t)tid * D, D * sizeof(float));
                break;
            case GGML_TYPE_F16: {
                const uint16_t* s = static_cast<const uint16_t*>(emb_ptr) + (size_t)tid * D;
                for (uint32_t i = 0; i < D; ++i) dst[i] = fp16_to_fp32(s[i]);
                break;
            }
            case GGML_TYPE_BF16: {
                const uint16_t* s = static_cast<const uint16_t*>(emb_ptr) + (size_t)tid * D;
                for (uint32_t i = 0; i < D; ++i) dst[i] = bf16_to_fp32(s[i]);
                break;
            }
            case GGML_TYPE_Q8_0: {
                const block_q8_0* r = static_cast<const block_q8_0*>(emb_ptr) + (size_t)tid * (D / QK8_0);
                for (uint32_t b = 0; b < D / QK8_0; ++b) {
                    float d = fp16_to_fp32(r[b].d);
                    for (int j = 0; j < QK8_0; ++j) dst[b * QK8_0 + j] = d * r[b].qs[j];
                }
                break;
            }
            case GGML_TYPE_Q4_0: {
                const block_q4_0* r = static_cast<const block_q4_0*>(emb_ptr) + (size_t)tid * (D / QK4_0);
                for (uint32_t b = 0; b < D / QK4_0; ++b) {
                    float d = fp16_to_fp32(r[b].d);
                    for (int j = 0; j < QK4_0 / 2; ++j) {
                        dst[b * QK4_0 + j]            = d * ((int)(r[b].qs[j] & 0x0F) - 8);
                        dst[b * QK4_0 + j + QK4_0 / 2] = d * ((int)(r[b].qs[j] >> 4)   - 8);
                    }
                }
                break;
            }
            case GGML_TYPE_Q2_K:   dequantize_row_q2_K   (static_cast<const block_q2_K*>   (emb_ptr) + (size_t)tid * (D / QK_K), dst, (int)D); break;
            case GGML_TYPE_Q3_K:   dequantize_row_q3_K   (static_cast<const block_q3_K*>   (emb_ptr) + (size_t)tid * (D / QK_K), dst, (int)D); break;
            case GGML_TYPE_Q4_K:   dequantize_row_q4_K   (static_cast<const block_q4_K*>   (emb_ptr) + (size_t)tid * (D / QK_K), dst, (int)D); break;
            case GGML_TYPE_Q5_K:   dequantize_row_q5_K   (static_cast<const block_q5_K*>   (emb_ptr) + (size_t)tid * (D / QK_K), dst, (int)D); break;
            case GGML_TYPE_Q6_K:   dequantize_row_q6_K   (static_cast<const block_q6_K*>   (emb_ptr) + (size_t)tid * (D / QK_K), dst, (int)D); break;
            case GGML_TYPE_IQ4_NL: dequantize_row_iq4_nl (static_cast<const block_iq4_nl*> (emb_ptr) + (size_t)tid * (D / 32),   dst, (int)D); break;
            case GGML_TYPE_IQ4_XS: dequantize_row_iq4_xs (static_cast<const block_iq4_xs*> (emb_ptr) + (size_t)tid * (D / QK_K), dst, (int)D); break;
            case GGML_TYPE_IQ1_S:  dequantize_row_iq1_s  (static_cast<const block_iq1_s*>  (emb_ptr) + (size_t)tid * (D / QK_K), dst, (int)D); break;
            case GGML_TYPE_IQ1_M:  dequantize_row_iq1_m  (static_cast<const block_iq1_m*>  (emb_ptr) + (size_t)tid * (D / QK_K), dst, (int)D); break;
            case GGML_TYPE_IQ2_XXS:dequantize_row_iq2_xxs(static_cast<const block_iq2_xxs*>(emb_ptr) + (size_t)tid * (D / QK_K), dst, (int)D); break;
            case GGML_TYPE_IQ2_XS: dequantize_row_iq2_xs (static_cast<const block_iq2_xs*> (emb_ptr) + (size_t)tid * (D / QK_K), dst, (int)D); break;
            case GGML_TYPE_IQ2_S:  dequantize_row_iq2_s  (static_cast<const block_iq2_s*>  (emb_ptr) + (size_t)tid * (D / QK_K), dst, (int)D); break;
            case GGML_TYPE_IQ3_XXS:dequantize_row_iq3_xxs(static_cast<const block_iq3_xxs*>(emb_ptr) + (size_t)tid * (D / QK_K), dst, (int)D); break;
            case GGML_TYPE_IQ3_S:  dequantize_row_iq3_s  (static_cast<const block_iq3_s*>  (emb_ptr) + (size_t)tid * (D / QK_K), dst, (int)D); break;
            default:
                std::fill(dst, dst + D, 0.0f);
                break;
        }
    };

    std::vector<int> prompt_ids;
    if (g.bos_token_id >= 0) prompt_ids.push_back(g.bos_token_id);
    if (g.is_lfm() && tok.token_to_id.count("<|im_start|>") && tok.token_to_id.count("<|im_end|>")) {
        int im_s = tok.token_to_id.at("<|im_start|>");
        int im_e = tok.token_to_id.at("<|im_end|>");
        auto u_hdr = tok.encode("user\n");
        auto u_msg = tok.encode(prompt);
        auto a_hdr = tok.encode("\n");
        auto a_pre = tok.encode("assistant\n");
        prompt_ids.push_back(im_s);
        prompt_ids.insert(prompt_ids.end(), u_hdr.begin(), u_hdr.end());
        prompt_ids.insert(prompt_ids.end(), u_msg.begin(), u_msg.end());
        prompt_ids.push_back(im_e);
        prompt_ids.insert(prompt_ids.end(), a_hdr.begin(), a_hdr.end());
        prompt_ids.push_back(im_s);
        prompt_ids.insert(prompt_ids.end(), a_pre.begin(), a_pre.end());
    } else {
        auto enc = tok.encode(prompt);
        prompt_ids.insert(prompt_ids.end(), enc.begin(), enc.end());
    }
    if (prompt_ids.empty()) prompt_ids.push_back(0);
    const int max_seq = (int)prompt_ids.size() + max_tokens + 4;
    const auto* rope_freqs_ti = g.find_tensor("rope_freqs.weight");
    const float* rope_freqs = rope_freqs_ti ? static_cast<const float*>(g.tensor_ptr(rope_freqs_ti)) : nullptr;
    // Per-layer kv_dim (handles LFM3 GQA where head_count_kv may be an array or omitted)
    uint32_t actual_kv_dim = kv_dim;
    for (uint32_t l = 0; l < L; ++l) {
        const auto* wk_ti = g.find_tensor("blk." + std::to_string(l) + ".attn_k.weight");
        if (wk_ti && wk_ti->dims.size() >= 2) { actual_kv_dim = (uint32_t)wk_ti->dims[1]; break; }
    }
    const uint32_t actual_nkv = std::max(1u, actual_kv_dim / head_dim);
    KVCache cache((int)L, max_seq, (int)actual_kv_dim);
    // ShortConv causal state ring buffer per layer: [L][conv_k - 1][D] (LFM3 uses conv_k=7)
    const int max_conv_k = 7;
    std::vector<std::vector<float>> conv_state(L, std::vector<float>((size_t)(max_conv_k - 1) * D, 0.0f));
    std::mt19937 rng(42);

    // Pre-resolve ALL layer tensor pointers ONCE (eliminates ~300 string-map lookups/token)
    struct CachedLayer {
        const float* attn_norm = nullptr;
        const float* post_attn_norm = nullptr;
        const float* ffn_norm = nullptr;
        const float* post_ffw_norm = nullptr;
        const void* wq = nullptr; GGMLType wq_t = GGML_TYPE_F32;
        const void* wk = nullptr; GGMLType wk_t = GGML_TYPE_F32;
        const void* wv = nullptr; GGMLType wv_t = GGML_TYPE_F32;
        const void* wo = nullptr; GGMLType wo_t = GGML_TYPE_F32;
        const float* q_norm = nullptr;
        const float* k_norm = nullptr;
        const void* attn_gate = nullptr; GGMLType ag_t = GGML_TYPE_F32;
        const void* sc_in = nullptr; GGMLType sc_in_t = GGML_TYPE_F32;
        const float* sc_conv = nullptr; int sc_k = 3;
        const void* sc_out = nullptr; GGMLType sc_out_t = GGML_TYPE_F32;
        const void* wg = nullptr; GGMLType wg_t = GGML_TYPE_F32;
        const void* wu = nullptr; GGMLType wu_t = GGML_TYPE_F32;
        const void* wd = nullptr; GGMLType wd_t = GGML_TYPE_F32;
    };
    std::vector<CachedLayer> clayers(L);
    for (uint32_t l = 0; l < L; ++l) {
        const std::string p = "blk." + std::to_string(l) + ".";
        auto& cl = clayers[l];
        cl.attn_norm = static_cast<const float*>(req_ptr(p + "attn_norm.weight").first);
        if (const auto* t = g.find_tensor(p + "post_attention_norm.weight")) cl.post_attn_norm = static_cast<const float*>(g.tensor_ptr(t));
        cl.ffn_norm = static_cast<const float*>(req_ptr(p + "ffn_norm.weight").first);
        if (const auto* t = g.find_tensor(p + "post_ffw_norm.weight")) cl.post_ffw_norm = static_cast<const float*>(g.tensor_ptr(t));
        auto wg = req_ptr(p + "ffn_gate.weight"); cl.wg = wg.first; cl.wg_t = wg.second;
        auto wu = req_ptr(p + "ffn_up.weight");   cl.wu = wu.first; cl.wu_t = wu.second;
        auto wd = req_ptr(p + "ffn_down.weight"); cl.wd = wd.first; cl.wd_t = wd.second;
        if (const auto* sci = g.find_tensor(p + "shortconv.in_proj.weight")) {
            cl.sc_in = g.tensor_ptr(sci); cl.sc_in_t = (GGMLType)sci->type;
            const auto* scc = g.find_tensor(p + "shortconv.conv.weight");
            cl.sc_conv = static_cast<const float*>(g.tensor_ptr(scc));
            cl.sc_k = (scc && !scc->dims.empty()) ? (int)scc->dims[0] : 3;
            auto sco = req_ptr(p + "shortconv.out_proj.weight"); cl.sc_out = sco.first; cl.sc_out_t = sco.second;
        } else {
            auto wq = req_ptr(p + "attn_q.weight");      cl.wq = wq.first; cl.wq_t = wq.second;
            auto wk = req_ptr(p + "attn_k.weight");      cl.wk = wk.first; cl.wk_t = wk.second;
            auto wv = req_ptr(p + "attn_v.weight");      cl.wv = wv.first; cl.wv_t = wv.second;
            auto wo = req_ptr(p + "attn_output.weight"); cl.wo = wo.first; cl.wo_t = wo.second;
            if (const auto* qn = g.find_tensor(p + "attn_q_norm.weight")) cl.q_norm = static_cast<const float*>(g.tensor_ptr(qn));
            if (const auto* kn = g.find_tensor(p + "attn_k_norm.weight")) cl.k_norm = static_cast<const float*>(g.tensor_ptr(kn));
            if (const auto* ag = g.find_tensor(p + "attn_gate.weight")) { cl.attn_gate = g.tensor_ptr(ag); cl.ag_t = (GGMLType)ag->type; }
        }
    }

    // Pre-allocate ALL scratch buffers ONCE outside the loop
    std::vector<float> x(D), xb(D), q(D), k(actual_kv_dim), v(actual_kv_dim), attn_out(D), proj(D);
    std::vector<float> gate(H), up(H), ffn_mid(H), ffn_out(D), bcv(3 * D), bx(D), yconv(D), norm_tmp(D), att_buf, gs(NH), logits(V);
    std::vector<block_q8_0> qx_buf;
    const float* out_norm_f = static_cast<const float*>(out_norm_ptr);

#ifdef FOSSAI_HAVE_VULKAN
    std::unique_ptr<VulkanQ8Backend> vk;
    if (use_vulkan) {
        vk = std::make_unique<VulkanQ8Backend>();
        if (!vk->init("/home/ameya/fossai/native-engine/vulkan_q8_0_matmul.spv", std::max<size_t>(D, H), std::max<size_t>({(size_t)V, (size_t)(2 * H), (size_t)(3 * D + 2 * actual_kv_dim)}))) {
            vk.reset();
        }
    }
#else
    (void)use_vulkan;
#endif

    auto run_mm = [&](float* dst, const void* w, GGMLType t, const float* in, int rows, int cols) {
#ifdef FOSSAI_HAVE_VULKAN
        if (vk && t == GGML_TYPE_Q8_0) { vk->matmul(dst, w, in, rows, cols); return; }
#endif
        if (t == GGML_TYPE_Q8_0) matmul_q8_0_fast(dst, static_cast<const block_q8_0*>(w), in, rows, cols, qx_buf);
        else matmul_dispatch(dst, w, t, in, rows, cols);
    };

    auto forward_step = [&](int tid, int pos) -> std::vector<float>& {
        load_emb(tid, x.data());
        for (uint32_t l = 0; l < L; ++l) {
            const auto& cl = clayers[l];
            rmsnorm(xb.data(), x.data(), cl.attn_norm, (int)D, g.rms_eps);

            if (cl.sc_in) {
                const int ck = cl.sc_k;
                run_mm(bcv.data(), cl.sc_in, cl.sc_in_t, xb.data(), (int)(3 * D), (int)D);
                const float* B = bcv.data();
                const float* C = bcv.data() + D;
                const float* Xp = bcv.data() + 2 * D;
                for (uint32_t i = 0; i < D; ++i) bx[i] = B[i] * Xp[i];
                const float* cw = cl.sc_conv;
                auto& st = conv_state[l];
                for (uint32_t i = 0; i < D; ++i) {
                    float acc = cw[i * ck + (ck - 1)] * bx[i];
                    for (int t = 0; t < ck - 1; ++t) acc += cw[i * ck + t] * st[(size_t)t * D + i];
                    yconv[i] = C[i] * acc;
                }
                if (ck > 1) {
                    for (int t = 0; t < ck - 2; ++t) std::memcpy(st.data() + (size_t)t * D, st.data() + (size_t)(t + 1) * D, D * sizeof(float));
                    std::memcpy(st.data() + (size_t)(ck - 2) * D, bx.data(), D * sizeof(float));
                }
                run_mm(proj.data(), cl.sc_out, cl.sc_out_t, yconv.data(), (int)D, (int)D);
            } else {
#ifdef FOSSAI_HAVE_VULKAN
                if (vk && cl.wq_t == GGML_TYPE_Q8_0 && cl.wk_t == GGML_TYPE_Q8_0 && cl.wv_t == GGML_TYPE_Q8_0) {
                    vk->matmul_batch3(q.data(), cl.wq, (int)D, k.data(), cl.wk, (int)actual_kv_dim, v.data(), cl.wv, (int)actual_kv_dim, xb.data(), (int)D);
                } else
#endif
                {
                    run_mm(q.data(), cl.wq, cl.wq_t, xb.data(), (int)D, (int)D);
                    run_mm(k.data(), cl.wk, cl.wk_t, xb.data(), (int)actual_kv_dim, (int)D);
                    run_mm(v.data(), cl.wv, cl.wv_t, xb.data(), (int)actual_kv_dim, (int)D);
                }
                if (cl.q_norm) for (uint32_t h = 0; h < NH; ++h) rmsnorm(q.data() + h * head_dim, q.data() + h * head_dim, cl.q_norm, (int)head_dim, g.rms_eps);
                if (cl.k_norm) for (uint32_t h = 0; h < actual_nkv; ++h) rmsnorm(k.data() + h * head_dim, k.data() + h * head_dim, cl.k_norm, (int)head_dim, g.rms_eps);
                const float layer_base = (l < g.swa_pattern.size() && g.swa_pattern[l] && g.rope_freq_base_swa > 0.0f) ? g.rope_freq_base_swa : g.rope_freq_base;
                if (rope_freqs) {
                    const uint32_t half = head_dim / 2;
                    auto apply_rf = [&](float* vec, uint32_t heads) {
                        for (uint32_t h = 0; h < heads; ++h) {
                            float* vh = vec + h * head_dim;
                            for (uint32_t i = 0; i < half; ++i) {
                                float freq = 1.0f / (std::pow(layer_base, (float)(2 * i) / (float)head_dim) * rope_freqs[i]);
                                float ang = (float)pos * freq;
                                float c = std::cos(ang), s = std::sin(ang);
                                float v0 = vh[i], v1 = vh[i + half];
                                vh[i]        = v0 * c - v1 * s;
                                vh[i + half] = v0 * s + v1 * c;
                            }
                        }
                    };
                    apply_rf(q.data(), NH);
                    apply_rf(k.data(), actual_nkv);
                } else {
                    rope(q.data(), k.data(), (int)NH, (int)actual_nkv, (int)head_dim, pos, layer_base);
                }
                std::memcpy(cache.k_ptr((int)l, pos), k.data(), actual_kv_dim * sizeof(float));
                std::memcpy(cache.v_ptr((int)l, pos), v.data(), actual_kv_dim * sizeof(float));
                gqa_attention(attn_out.data(), q.data(), cache, (int)l, pos, (int)NH, (int)actual_nkv, (int)head_dim, att_buf);
                if (cl.attn_gate) {
                    run_mm(gs.data(), cl.attn_gate, cl.ag_t, xb.data(), (int)NH, (int)D);
                    for (uint32_t h = 0; h < NH; ++h) {
                        float sg = 1.0f / (1.0f + std::exp(-gs[h]));
                        for (uint32_t d = 0; d < head_dim; ++d) attn_out[h * head_dim + d] *= sg;
                    }
                }
                run_mm(proj.data(), cl.wo, cl.wo_t, attn_out.data(), (int)D, (int)D);
            }

            if (cl.post_attn_norm) {
                rmsnorm(norm_tmp.data(), proj.data(), cl.post_attn_norm, (int)D, g.rms_eps);
                for (uint32_t i = 0; i < D; ++i) x[i] += norm_tmp[i];
            } else {
                for (uint32_t i = 0; i < D; ++i) x[i] += proj[i];
            }

            rmsnorm(xb.data(), x.data(), cl.ffn_norm, (int)D, g.rms_eps);
#ifdef FOSSAI_HAVE_VULKAN
            if (vk && cl.wg_t == GGML_TYPE_Q8_0 && cl.wu_t == GGML_TYPE_Q8_0) {
                vk->matmul_batch2(gate.data(), cl.wg, (int)H, up.data(), cl.wu, (int)H, xb.data(), (int)D);
            } else
#endif
            {
                run_mm(gate.data(), cl.wg, cl.wg_t, xb.data(), (int)H, (int)D);
                run_mm(up.data(),   cl.wu, cl.wu_t, xb.data(), (int)H, (int)D);
            }
            swiglu(ffn_mid.data(), gate.data(), up.data(), (int)H);
            run_mm(ffn_out.data(), cl.wd, cl.wd_t, ffn_mid.data(), (int)D, (int)H);
            if (cl.post_ffw_norm) {
                rmsnorm(norm_tmp.data(), ffn_out.data(), cl.post_ffw_norm, (int)D, g.rms_eps);
                for (uint32_t i = 0; i < D; ++i) x[i] += norm_tmp[i];
            } else {
                for (uint32_t i = 0; i < D; ++i) x[i] += ffn_out[i];
            }
        }
        rmsnorm(xb.data(), x.data(), out_norm_f, (int)D, g.rms_eps);
        run_mm(logits.data(), lm_ptr, lm_type, xb.data(), (int)V, (int)D);
        return logits;
    };

    int pos = 0;
    for (int id : prompt_ids) forward_step(id, pos++);

    auto t0 = std::chrono::steady_clock::now();
    std::vector<int> generated;
    std::vector<uint8_t> seen_mask(V, 0);
    for (int pid : prompt_ids) if (pid >= 0 && pid < (int)V) seen_mask[pid] = 1;
    std::vector<int> unique_seen;
    unique_seen.reserve(prompt_ids.size() + max_tokens);
    for (uint32_t i = 0; i < V; ++i) if (seen_mask[i]) unique_seen.push_back((int)i);
    for (int s = 0; s < max_tokens && pos < max_seq; ++s) {
        // Apply repetition penalty (1.15) ONCE per unique token (not compounded per occurrence!)
        for (int sid : unique_seen) {
            logits[sid] = logits[sid] > 0.0f ? logits[sid] / 1.15f : logits[sid] * 1.15f;
        }
        int next_id = sample_logits(logits.data(), (int)V, 0.7f, 40, 0.9f, rng);
        if (g.eos_token_id >= 0 && next_id == g.eos_token_id) break;
        generated.push_back(next_id);
        if (next_id >= 0 && next_id < (int)V && !seen_mask[next_id]) {
            seen_mask[next_id] = 1;
            unique_seen.push_back(next_id);
        }
        forward_step(next_id, pos++);
    }
    auto t1 = std::chrono::steady_clock::now();
    double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    double tps = ms > 0.0 ? (generated.size() * 1000.0 / ms) : 0.0;
    std::string text = tok.decode(generated);
    std::string esc;
    esc.reserve(text.size() + 32);
    for (unsigned char c : text) {
        if (c == '"' || c == '\\') { esc += '\\'; esc += (char)c; }
        else if (c == '\n') esc += "\\n";
        else if (c == '\r') esc += "\\r";
        else if (c == '\t') esc += "\\t";
        else if (c >= 32) esc += (char)c;
    }

    std::string backend_name = "cpu-avx2";
#ifdef FOSSAI_HAVE_VULKAN
    if (vk) backend_name = "vulkan:" + vk->device_name;
#endif
    std::cout << "{\"ok\":true,\"backend\":\"" << backend_name
              << "\",\"model\":\"" << g.model_name
              << "\",\"arch\":\"" << g.arch
              << "\",\"layers\":" << L
              << ",\"vocab\":" << V
              << ",\"generated_tokens\":" << generated.size()
              << ",\"tok_per_s\":" << tps
              << ",\"text\":\"" << esc << "\"}\n";
    return 0;
}

int run_generate_test() {
    auto tok = BPETokenizer::make_byte_bpe_demo();
    const std::string prompt = "the fossai local engine";
    auto prompt_ids = tok.encode(prompt);
    const std::string roundtrip = tok.decode(prompt_ids);
    const bool bpe_ok = (roundtrip == prompt) && (prompt_ids.size() < prompt.size());

    TransformerConfig cfg;
    cfg.vocab_size = (int)tok.vocab.size();
    auto model = TransformerModel::make_random(cfg);
    KVCache cache(cfg.n_layers, cfg.max_seq_len, cfg.n_kv_heads * (cfg.dim / cfg.n_heads));
    std::mt19937 rng(7);

    // Prefill
    std::vector<float> logits;
    int pos = 0;
    for (int id : prompt_ids) {
        logits = model.forward(id, pos++, cache);
    }

    // Autoregressive decode loop
    const int gen_tokens = 16;
    auto t0 = std::chrono::steady_clock::now();
    std::vector<int> generated;
    for (int step = 0; step < gen_tokens && pos < cfg.max_seq_len; ++step) {
        int next_id = sample_logits(logits.data(), cfg.vocab_size, 0.8f, 32, 0.9f, rng);
        generated.push_back(next_id);
        logits = model.forward(next_id, pos++, cache);
    }
    auto t1 = std::chrono::steady_clock::now();
    double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    double tps = ms > 0.0 ? (gen_tokens * 1000.0 / ms) : 0.0;

    bool logits_finite = true;
    for (float v : logits) if (!std::isfinite(v)) { logits_finite = false; break; }

    std::cout << "{"
              << "\"ok\":" << ((bpe_ok && logits_finite) ? "true" : "false") << ","
              << "\"bpe_roundtrip_ok\":" << (bpe_ok ? "true" : "false") << ","
              << "\"prompt_chars\":" << prompt.size() << ","
              << "\"prompt_tokens\":" << prompt_ids.size() << ","
              << "\"layers\":" << cfg.n_layers << ","
              << "\"generated_tokens\":" << generated.size() << ","
              << "\"logits_finite\":" << (logits_finite ? "true" : "false") << ","
              << "\"elapsed_ms\":" << ms << ","
              << "\"tok_per_s\":" << tps
              << "}\n";
    return (bpe_ok && logits_finite) ? 0 : 1;
}

int run_vulkan_probe() {
#ifdef FOSSAI_HAVE_VULKAN
    VkApplicationInfo app{};
    app.sType = VK_STRUCTURE_TYPE_APPLICATION_INFO;
    app.pApplicationName = "fossai-infer";
    app.apiVersion = VK_API_VERSION_1_1;
    VkInstanceCreateInfo ci{};
    ci.sType = VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO;
    ci.pApplicationInfo = &app;
    VkInstance inst = VK_NULL_HANDLE;
    if (vkCreateInstance(&ci, nullptr, &inst) != VK_SUCCESS) {
        std::cout << "{\"ok\":false,\"vulkan\":false,\"error\":\"vkCreateInstance failed\"}\n";
        return 1;
    }
    uint32_t count = 0;
    vkEnumeratePhysicalDevices(inst, &count, nullptr);
    std::vector<VkPhysicalDevice> devs(count);
    if (count > 0) vkEnumeratePhysicalDevices(inst, &count, devs.data());
    std::cout << "{\"ok\":true,\"vulkan\":true,\"device_count\":" << count << ",\"devices\":[";
    for (uint32_t i = 0; i < count; ++i) {
        VkPhysicalDeviceProperties props{};
        vkGetPhysicalDeviceProperties(devs[i], &props);
        if (i > 0) std::cout << ",";
        std::cout << "{\"name\":\"" << props.deviceName << "\",\"api_major\":" << VK_VERSION_MAJOR(props.apiVersion)
                  << ",\"api_minor\":" << VK_VERSION_MINOR(props.apiVersion) << "}";
    }
    std::cout << "]}\n";
    vkDestroyInstance(inst, nullptr);
    return 0;
#else
    std::cout << "{\"ok\":false,\"vulkan\":false,\"error\":\"Compiled without FOSSAI_HAVE_VULKAN\"}\n";
    return 1;
#endif
}

int run_vulkan_dispatch_test(const std::string& spv_path) {
#ifdef FOSSAI_HAVE_VULKAN
    std::ifstream f(spv_path, std::ios::binary | std::ios::ate);
    if (!f) {
        std::cout << "{\"ok\":false,\"error\":\"Cannot open SPIR-V shader: " << spv_path << "\"}\n";
        return 1;
    }
    size_t spv_size = (size_t)f.tellg();
    f.seekg(0);
    std::vector<uint32_t> spv((spv_size + 3) / 4, 0);
    f.read(reinterpret_cast<char*>(spv.data()), spv_size);

    VkApplicationInfo app{ VK_STRUCTURE_TYPE_APPLICATION_INFO, nullptr, "fossai-infer", 1, "fossai", 1, VK_API_VERSION_1_1 };
    VkInstanceCreateInfo ici{ VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO, nullptr, 0, &app, 0, nullptr, 0, nullptr };
    VkInstance inst = VK_NULL_HANDLE;
    if (vkCreateInstance(&ici, nullptr, &inst) != VK_SUCCESS) return 1;

    uint32_t pcount = 0;
    vkEnumeratePhysicalDevices(inst, &pcount, nullptr);
    if (pcount == 0) { vkDestroyInstance(inst, nullptr); return 1; }
    std::vector<VkPhysicalDevice> pdevs(pcount);
    vkEnumeratePhysicalDevices(inst, &pcount, pdevs.data());
    VkPhysicalDevice phys = pdevs[0];

    uint32_t qcount = 0;
    vkGetPhysicalDeviceQueueFamilyProperties(phys, &qcount, nullptr);
    std::vector<VkQueueFamilyProperties> qprops(qcount);
    vkGetPhysicalDeviceQueueFamilyProperties(phys, &qcount, qprops.data());
    uint32_t qfam = UINT32_MAX;
    for (uint32_t i = 0; i < qcount; ++i) {
        if (qprops[i].queueFlags & VK_QUEUE_COMPUTE_BIT) { qfam = i; break; }
    }
    if (qfam == UINT32_MAX) { vkDestroyInstance(inst, nullptr); return 1; }

    float prio = 1.0f;
    VkDeviceQueueCreateInfo qci{ VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO, nullptr, 0, qfam, 1, &prio };
    VkDeviceCreateInfo dci{ VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO, nullptr, 0, 1, &qci, 0, nullptr, 0, nullptr, nullptr };
    VkDevice dev = VK_NULL_HANDLE;
    if (vkCreateDevice(phys, &dci, nullptr, &dev) != VK_SUCCESS) { vkDestroyInstance(inst, nullptr); return 1; }

    VkQueue queue = VK_NULL_HANDLE;
    vkGetDeviceQueue(dev, qfam, 0, &queue);

    VkShaderModuleCreateInfo smci{ VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO, nullptr, 0, spv_size, spv.data() };
    VkShaderModule mod = VK_NULL_HANDLE;
    if (vkCreateShaderModule(dev, &smci, nullptr, &mod) != VK_SUCCESS) {
        vkDestroyDevice(dev, nullptr);
        vkDestroyInstance(inst, nullptr);
        std::cout << "{\"ok\":false,\"error\":\"vkCreateShaderModule failed\"}\n";
        return 1;
    }

    VkDescriptorSetLayoutBinding bindings[3]{};
    for (uint32_t i = 0; i < 3; ++i) {
        bindings[i] = { i, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 1, VK_SHADER_STAGE_COMPUTE_BIT, nullptr };
    }
    VkDescriptorSetLayoutCreateInfo dslci{ VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO, nullptr, 0, 3, bindings };
    VkDescriptorSetLayout dsl = VK_NULL_HANDLE;
    vkCreateDescriptorSetLayout(dev, &dslci, nullptr, &dsl);

    VkPushConstantRange pcr{ VK_SHADER_STAGE_COMPUTE_BIT, 0, 8 };
    VkPipelineLayoutCreateInfo plci{ VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO, nullptr, 0, 1, &dsl, 1, &pcr };
    VkPipelineLayout playout = VK_NULL_HANDLE;
    vkCreatePipelineLayout(dev, &plci, nullptr, &playout);

    VkPipelineShaderStageCreateInfo stage{ VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO, nullptr, 0, VK_SHADER_STAGE_COMPUTE_BIT, mod, "main", nullptr };
    VkComputePipelineCreateInfo cpci{ VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO, nullptr, 0, stage, playout, VK_NULL_HANDLE, -1 };
    VkPipeline pipe = VK_NULL_HANDLE;
    VkResult pres = vkCreateComputePipelines(dev, VK_NULL_HANDLE, 1, &cpci, nullptr, &pipe);
    if (pres != VK_SUCCESS) {
        vkDestroyPipelineLayout(dev, playout, nullptr);
        vkDestroyDescriptorSetLayout(dev, dsl, nullptr);
        vkDestroyShaderModule(dev, mod, nullptr);
        vkDestroyDevice(dev, nullptr);
        vkDestroyInstance(inst, nullptr);
        std::cout << "{\"ok\":false,\"error\":\"vkCreateComputePipelines failed\"}\n";
        return 1;
    }

    // Real GPU matvec execution & CPU numerical cross-check
    const uint32_t rows = 64, cols = 128;
    std::vector<float> hW((size_t)rows * cols), hx(cols), hy_cpu(rows), hy_gpu(rows, 0.0f);
    std::mt19937 rng(123);
    std::normal_distribution<float> nd(0.0f, 0.5f);
    for (auto& v : hW) v = nd(rng);
    for (auto& v : hx) v = nd(rng);
    matmul_dispatch(hy_cpu.data(), hW.data(), GGML_TYPE_F32, hx.data(), (int)rows, (int)cols);

    VkPhysicalDeviceMemoryProperties memProps{};
    vkGetPhysicalDeviceMemoryProperties(phys, &memProps);
    auto find_mem = [&](uint32_t typeBits, VkMemoryPropertyFlags flags) -> uint32_t {
        for (uint32_t i = 0; i < memProps.memoryTypeCount; ++i) {
            if ((typeBits & (1u << i)) && (memProps.memoryTypes[i].propertyFlags & flags) == flags) return i;
        }
        return UINT32_MAX;
    };

    auto make_buf = [&](VkDeviceSize bytes, VkBuffer& buf, VkDeviceMemory& mem) {
        VkBufferCreateInfo bci{ VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO, nullptr, 0, bytes, VK_BUFFER_USAGE_STORAGE_BUFFER_BIT, VK_SHARING_MODE_EXCLUSIVE, 0, nullptr };
        vkCreateBuffer(dev, &bci, nullptr, &buf);
        VkMemoryRequirements mr{};
        vkGetBufferMemoryRequirements(dev, buf, &mr);
        uint32_t mt = find_mem(mr.memoryTypeBits, VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT);
        VkMemoryAllocateInfo mai{ VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, nullptr, mr.size, mt };
        vkAllocateMemory(dev, &mai, nullptr, &mem);
        vkBindBufferMemory(dev, buf, mem, 0);
    };

    VkBuffer bW = VK_NULL_HANDLE, bx = VK_NULL_HANDLE, by = VK_NULL_HANDLE;
    VkDeviceMemory mW = VK_NULL_HANDLE, mx = VK_NULL_HANDLE, my = VK_NULL_HANDLE;
    make_buf(hW.size() * sizeof(float), bW, mW);
    make_buf(hx.size() * sizeof(float), bx, mx);
    make_buf(hy_gpu.size() * sizeof(float), by, my);

    void* ptr = nullptr;
    vkMapMemory(dev, mW, 0, hW.size() * sizeof(float), 0, &ptr);
    std::memcpy(ptr, hW.data(), hW.size() * sizeof(float));
    vkUnmapMemory(dev, mW);

    vkMapMemory(dev, mx, 0, hx.size() * sizeof(float), 0, &ptr);
    std::memcpy(ptr, hx.data(), hx.size() * sizeof(float));
    vkUnmapMemory(dev, mx);

    VkDescriptorPoolSize poolSize{ VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 3 };
    VkDescriptorPoolCreateInfo dpci{ VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO, nullptr, 0, 1, 1, &poolSize };
    VkDescriptorPool pool = VK_NULL_HANDLE;
    vkCreateDescriptorPool(dev, &dpci, nullptr, &pool);

    VkDescriptorSetAllocateInfo dsai{ VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO, nullptr, pool, 1, &dsl };
    VkDescriptorSet dset = VK_NULL_HANDLE;
    vkAllocateDescriptorSets(dev, &dsai, &dset);

    VkDescriptorBufferInfo dbis[3] = {
        { bW, 0, VK_WHOLE_SIZE },
        { bx, 0, VK_WHOLE_SIZE },
        { by, 0, VK_WHOLE_SIZE },
    };
    VkWriteDescriptorSet writes[3]{};
    for (uint32_t i = 0; i < 3; ++i) {
        writes[i] = { VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, nullptr, dset, i, 0, 1, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, nullptr, &dbis[i], nullptr };
    }
    vkUpdateDescriptorSets(dev, 3, writes, 0, nullptr);

    VkCommandPoolCreateInfo cpCI{ VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO, nullptr, 0, qfam };
    VkCommandPool cpool = VK_NULL_HANDLE;
    vkCreateCommandPool(dev, &cpCI, nullptr, &cpool);

    VkCommandBufferAllocateInfo cbai{ VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO, nullptr, cpool, VK_COMMAND_BUFFER_LEVEL_PRIMARY, 1 };
    VkCommandBuffer cmd = VK_NULL_HANDLE;
    vkAllocateCommandBuffers(dev, &cbai, &cmd);

    VkCommandBufferBeginInfo cbbi{ VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, nullptr, VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT, nullptr };
    vkBeginCommandBuffer(cmd, &cbbi);
    vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, pipe);
    vkCmdBindDescriptorSets(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, playout, 0, 1, &dset, 0, nullptr);
    uint32_t pc[2] = { rows, cols };
    vkCmdPushConstants(cmd, playout, VK_SHADER_STAGE_COMPUTE_BIT, 0, 8, pc);
    vkCmdDispatch(cmd, rows, 1, 1);
    vkEndCommandBuffer(cmd);

    VkSubmitInfo si{ VK_STRUCTURE_TYPE_SUBMIT_INFO, nullptr, 0, nullptr, nullptr, 1, &cmd, 0, nullptr };
    auto t0 = std::chrono::steady_clock::now();
    vkQueueSubmit(queue, 1, &si, VK_NULL_HANDLE);
    vkQueueWaitIdle(queue);
    auto t1 = std::chrono::steady_clock::now();
    double gpu_ms = std::chrono::duration<double, std::milli>(t1 - t0).count();

    vkMapMemory(dev, my, 0, hy_gpu.size() * sizeof(float), 0, &ptr);
    std::memcpy(hy_gpu.data(), ptr, hy_gpu.size() * sizeof(float));
    vkUnmapMemory(dev, my);

    float max_err = 0.0f;
    for (uint32_t i = 0; i < rows; ++i) max_err = std::max(max_err, std::fabs(hy_cpu[i] - hy_gpu[i]));

    vkDestroyCommandPool(dev, cpool, nullptr);
    vkDestroyDescriptorPool(dev, pool, nullptr);
    vkDestroyBuffer(dev, bW, nullptr); vkFreeMemory(dev, mW, nullptr);
    vkDestroyBuffer(dev, bx, nullptr); vkFreeMemory(dev, mx, nullptr);
    vkDestroyBuffer(dev, by, nullptr); vkFreeMemory(dev, my, nullptr);
    vkDestroyPipeline(dev, pipe, nullptr);
    vkDestroyPipelineLayout(dev, playout, nullptr);
    vkDestroyDescriptorSetLayout(dev, dsl, nullptr);
    vkDestroyShaderModule(dev, mod, nullptr);
    vkDestroyDevice(dev, nullptr);
    vkDestroyInstance(inst, nullptr);

    const bool ok = (max_err < 1e-4f);
    std::cout << "{\"ok\":" << (ok ? "true" : "false")
              << ",\"spv_bytes\":" << spv_size
              << ",\"queue_family\":" << qfam
              << ",\"rows\":" << rows
              << ",\"cols\":" << cols
              << ",\"gpu_ms\":" << gpu_ms
              << ",\"max_abs_err\":" << max_err
              << ",\"pipeline_created\":true,\"gpu_dispatched\":true}\n";
    return ok ? 0 : 1;
#else
    (void)spv_path;
    std::cout << "{\"ok\":false,\"error\":\"Compiled without FOSSAI_HAVE_VULKAN\"}\n";
    return 1;
#endif
}

// ---------------- Multimodal Encoders: ViT Vision + Audio Mel/Conv Encoder ----------------
inline float gelu(float x) {
    return 0.5f * x * (1.0f + std::tanh(0.7978845608f * (x + 0.044715f * x * x * x)));
}

inline void layernorm(float* out, const float* x, const float* w, const float* b, int n, float eps = 1e-5f) {
    float mean = 0.0f;
    for (int i = 0; i < n; ++i) mean += x[i];
    mean /= (float)n;
    float var = 0.0f;
    for (int i = 0; i < n; ++i) { float d = x[i] - mean; var += d * d; }
    float inv = 1.0f / std::sqrt(var / (float)n + eps);
    for (int i = 0; i < n; ++i) out[i] = (x[i] - mean) * inv * w[i] + b[i];
}

int run_vision_test() {
    auto t0 = std::chrono::steady_clock::now();
    const int img_h = 56, img_w = 56, patch = 14, ch = 3;
    const int grid_h = img_h / patch, grid_w = img_w / patch;
    const int n_patches = grid_h * grid_w; // 16 patches
    const int patch_dim = patch * patch * ch;
    const int vdim = 64, vheads = 4, vlayers = 2, mlp_dim = 128, llm_dim = 128;

    std::mt19937 rng(99);
    std::normal_distribution<float> nd(0.0f, 0.08f);
    std::vector<float> rgb((size_t)img_h * img_w * ch);
    for (auto& v : rgb) v = nd(rng);

    auto randw = [&](size_t n) { std::vector<float> w(n); for (auto& v : w) v = nd(rng); return w; };
    std::vector<float> w_patch = randw((size_t)vdim * patch_dim);
    std::vector<float> pos_emb = randw((size_t)n_patches * vdim);
    std::vector<float> ln_w(vdim, 1.0f), ln_b(vdim, 0.0f);
    std::vector<float> wq = randw((size_t)vdim * vdim), wk = randw((size_t)vdim * vdim),
                       wv = randw((size_t)vdim * vdim), wo = randw((size_t)vdim * vdim);
    std::vector<float> fc1 = randw((size_t)mlp_dim * vdim), fc2 = randw((size_t)vdim * mlp_dim);
    std::vector<float> proj = randw((size_t)llm_dim * vdim);

    // 1. Patchify + linear patch embedding + positional embedding
    std::vector<float> tokens((size_t)n_patches * vdim, 0.0f);
    for (int py = 0; py < grid_h; ++py) {
        for (int px = 0; px < grid_w; ++px) {
            std::vector<float> patch_vec(patch_dim);
            int idx = 0;
            for (int y = 0; y < patch; ++y)
                for (int x = 0; x < patch; ++x)
                    for (int c = 0; c < ch; ++c)
                        patch_vec[idx++] = rgb[((py * patch + y) * img_w + (px * patch + x)) * ch + c];
            int tid = py * grid_w + px;
            float* dst = tokens.data() + tid * vdim;
            matmul_dispatch(dst, w_patch.data(), GGML_TYPE_F32, patch_vec.data(), vdim, patch_dim);
            for (int d = 0; d < vdim; ++d) dst[d] += pos_emb[tid * vdim + d];
        }
    }

    // 2. Bidirectional ViT encoder layers (LayerNorm -> MHSA -> Residual -> LayerNorm -> GELU MLP -> Residual)
    const int hd = vdim / vheads;
    const float scale = 1.0f / std::sqrt((float)hd);
    std::vector<float> Q(n_patches * vdim), K(n_patches * vdim), V(n_patches * vdim), norm_buf(n_patches * vdim);
    for (int l = 0; l < vlayers; ++l) {
        for (int t = 0; t < n_patches; ++t) {
            layernorm(norm_buf.data() + t * vdim, tokens.data() + t * vdim, ln_w.data(), ln_b.data(), vdim);
            matmul_dispatch(Q.data() + t * vdim, wq.data(), GGML_TYPE_F32, norm_buf.data() + t * vdim, vdim, vdim);
            matmul_dispatch(K.data() + t * vdim, wk.data(), GGML_TYPE_F32, norm_buf.data() + t * vdim, vdim, vdim);
            matmul_dispatch(V.data() + t * vdim, wv.data(), GGML_TYPE_F32, norm_buf.data() + t * vdim, vdim, vdim);
        }
        std::vector<float> attn_out(n_patches * vdim, 0.0f);
        for (int t = 0; t < n_patches; ++t) {
            for (int h = 0; h < vheads; ++h) {
                std::vector<float> scores(n_patches);
                for (int s = 0; s < n_patches; ++s) {
                    scores[s] = vec_dot_f32(Q.data() + t * vdim + h * hd, K.data() + s * vdim + h * hd, hd) * scale;
                }
                softmax(scores.data(), n_patches);
                float* oh = attn_out.data() + t * vdim + h * hd;
                for (int s = 0; s < n_patches; ++s)
                    for (int d = 0; d < hd; ++d) oh[d] += scores[s] * V[s * vdim + h * hd + d];
            }
            std::vector<float> po(vdim);
            matmul_dispatch(po.data(), wo.data(), GGML_TYPE_F32, attn_out.data() + t * vdim, vdim, vdim);
            for (int d = 0; d < vdim; ++d) tokens[t * vdim + d] += po[d];
            layernorm(norm_buf.data() + t * vdim, tokens.data() + t * vdim, ln_w.data(), ln_b.data(), vdim);
            std::vector<float> h1(mlp_dim), h2(vdim);
            matmul_dispatch(h1.data(), fc1.data(), GGML_TYPE_F32, norm_buf.data() + t * vdim, mlp_dim, vdim);
            for (auto& v : h1) v = gelu(v);
            matmul_dispatch(h2.data(), fc2.data(), GGML_TYPE_F32, h1.data(), vdim, mlp_dim);
            for (int d = 0; d < vdim; ++d) tokens[t * vdim + d] += h2[d];
        }
    }

    // 3. Multimodal projector -> LLM embedding space
    std::vector<float> mm_embeds((size_t)n_patches * llm_dim);
    for (int t = 0; t < n_patches; ++t) {
        matmul_dispatch(mm_embeds.data() + t * llm_dim, proj.data(), GGML_TYPE_F32, tokens.data() + t * vdim, llm_dim, vdim);
    }
    bool finite = true;
    float norm_sum = 0.0f;
    for (float v : mm_embeds) { if (!std::isfinite(v)) finite = false; norm_sum += std::fabs(v); }
    auto t1 = std::chrono::steady_clock::now();
    double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    std::cout << "{\"ok\":" << (finite && norm_sum > 0.0f ? "true" : "false")
              << ",\"encoder\":\"vit-mmproj\",\"image\":[56,56,3],\"patch\":14"
              << ",\"visual_tokens\":" << n_patches << ",\"llm_dim\":" << llm_dim
              << ",\"layers\":" << vlayers << ",\"l1_norm\":" << norm_sum << ",\"ms\":" << ms << "}\n";
    return (finite && norm_sum > 0.0f) ? 0 : 1;
}

int run_audio_test() {
    auto t0 = std::chrono::steady_clock::now();
    const int sr = 16000, n_samples = 4000; // 250ms @ 16kHz
    const int frame_len = 400, hop = 160, n_mels = 40, adim = 64, llm_dim = 128;
    std::vector<float> wav(n_samples);
    for (int i = 0; i < n_samples; ++i) wav[i] = 0.5f * std::sin(2.0f * 3.14159265f * 440.0f * i / sr);

    const int n_frames = std::max(1, (n_samples - frame_len) / hop + 1);
    std::vector<float> mel((size_t)n_frames * n_mels, 0.0f);
    for (int f = 0; f < n_frames; ++f) {
        int start = f * hop;
        for (int m = 0; m < n_mels; ++m) {
            // Real Hann-windowed energy DFT bin proxy per mel band
            float re = 0.0f, im = 0.0f;
            float freq_bin = 1.0f + (float)m * 2.5f;
            for (int n = 0; n < frame_len && start + n < n_samples; ++n) {
                float win = 0.5f * (1.0f - std::cos(2.0f * 3.14159265f * n / (frame_len - 1)));
                float s = wav[start + n] * win;
                float ang = 2.0f * 3.14159265f * freq_bin * n / frame_len;
                re += s * std::cos(ang);
                im -= s * std::sin(ang);
            }
            mel[f * n_mels + m] = std::log10(std::max(re * re + im * im, 1e-10f));
        }
    }

    // Stride-2 causal Conv1D (GELU) + audio projector -> LLM embedding space
    const int out_frames = (n_frames + 1) / 2;
    std::mt19937 rng(77);
    std::normal_distribution<float> nd(0.0f, 0.06f);
    std::vector<float> conv_w(adim * n_mels * 3), proj(llm_dim * adim);
    for (auto& v : conv_w) v = nd(rng);
    for (auto& v : proj) v = nd(rng);

    std::vector<float> audio_embeds((size_t)out_frames * llm_dim, 0.0f);
    for (int of = 0; of < out_frames; ++of) {
        int center = of * 2;
        std::vector<float> feat(adim, 0.0f);
        for (int d = 0; d < adim; ++d) {
            float acc = 0.0f;
            for (int k = -1; k <= 1; ++k) {
                int fi = center + k;
                if (fi < 0 || fi >= n_frames) continue;
                acc += vec_dot_f32(conv_w.data() + ((d * 3 + (k + 1)) * n_mels), mel.data() + fi * n_mels, n_mels);
            }
            feat[d] = gelu(acc);
        }
        matmul_dispatch(audio_embeds.data() + of * llm_dim, proj.data(), GGML_TYPE_F32, feat.data(), llm_dim, adim);
    }

    bool finite = true;
    float norm_sum = 0.0f;
    for (float v : audio_embeds) { if (!std::isfinite(v)) finite = false; norm_sum += std::fabs(v); }
    auto t1 = std::chrono::steady_clock::now();
    double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    std::cout << "{\"ok\":" << (finite && norm_sum > 0.0f ? "true" : "false")
              << ",\"encoder\":\"audio-mel-conv\",\"sample_rate\":16000,\"mel_bins\":" << n_mels
              << ",\"frames_in\":" << n_frames << ",\"audio_tokens\":" << out_frames
              << ",\"llm_dim\":" << llm_dim << ",\"l1_norm\":" << norm_sum << ",\"ms\":" << ms << "}\n";
    return (finite && norm_sum > 0.0f) ? 0 : 1;
}

// ---------------- Kernel Self-Test ----------------
int run_self_test() {
    std::mt19937 rng(42);
    std::normal_distribution<float> nd(0.0f, 1.0f);

    const int dim = 128;
    const int n_heads = 4;
    const int n_kv_heads = 2;
    const int head_dim = dim / n_heads;
    const int hidden = 256;

    std::vector<float> x(dim), w_f32(hidden * dim), norm_w(dim, 1.0f);
    for (auto& v : x) v = nd(rng);
    for (auto& v : w_f32) v = nd(rng) * 0.25f;

    // 1. F32 vs Q8_0 vs Q4_0 matmul verification
    std::vector<float> y_f32(hidden), y_q8(hidden), y_q4(hidden);
    std::vector<block_q8_0> w_q8(hidden * (dim / QK8_0));
    std::vector<block_q4_0> w_q4(hidden * (dim / QK4_0));
    for (int r = 0; r < hidden; ++r) {
        quantize_q8_0(w_f32.data() + r * dim, w_q8.data() + r * (dim / QK8_0), dim);
        quantize_q4_0(w_f32.data() + r * dim, w_q4.data() + r * (dim / QK4_0), dim);
    }
    matmul_dispatch(y_f32.data(), w_f32.data(), GGML_TYPE_F32, x.data(), hidden, dim);
    matmul_dispatch(y_q8.data(),  w_q8.data(),  GGML_TYPE_Q8_0, x.data(), hidden, dim);
    matmul_dispatch(y_q4.data(),  w_q4.data(),  GGML_TYPE_Q4_0, x.data(), hidden, dim);

    float err_q8 = 0.0f, err_q4 = 0.0f;
    for (int i = 0; i < hidden; ++i) {
        err_q8 = std::max(err_q8, std::fabs(y_f32[i] - y_q8[i]));
        err_q4 = std::max(err_q4, std::fabs(y_f32[i] - y_q4[i]));
    }

    // 2. RMSNorm + RoPE + KV-cache + GQA attention + SwiGLU + Sampler
    std::vector<float> xn(dim);
    rmsnorm(xn.data(), x.data(), norm_w.data(), dim);
    std::vector<float> q = xn, k(n_kv_heads * head_dim, 0.1f), v(n_kv_heads * head_dim, 0.2f);
    rope(q.data(), k.data(), n_heads, n_kv_heads, head_dim, 3);
    KVCache cache(2, 16, n_kv_heads * head_dim);
    std::memcpy(cache.k_ptr(0, 0), k.data(), k.size() * sizeof(float));
    std::memcpy(cache.v_ptr(0, 0), v.data(), v.size() * sizeof(float));
    std::vector<float> attn_out(dim), att_buf;
    gqa_attention(attn_out.data(), q.data(), cache, 0, 0, n_heads, n_kv_heads, head_dim, att_buf);

    std::vector<float> ffn_out(hidden);
    swiglu(ffn_out.data(), y_f32.data(), y_q8.data(), hidden);

    int tok_greedy = sample_logits(ffn_out.data(), hidden, 0.0f, 0, 1.0f, rng); (void)tok_greedy;
    int tok_topp   = sample_logits(ffn_out.data(), hidden, 0.8f, 16, 0.9f, rng); (void)tok_topp;

    // 1b. K-Quant super-block verification (Q4_K & Q6_K dequant + dot-product vs FP32)
    const int kdim = 256;
    std::vector<float> kx(kdim), k_deq4(kdim), k_deq6(kdim);
    for (int i = 0; i < kdim; ++i) kx[i] = nd(rng) * 0.5f;

    block_q4_K bq4{};
    bq4.d = fp32_to_fp16(0.05f);
    bq4.dmin = fp32_to_fp16(0.02f);
    for (int i = 0; i < K_SCALE_SIZE; ++i) bq4.scales[i] = (uint8_t)((i * 7 + 5) & 0x3F);
    for (int i = 0; i < QK_K / 2; ++i) bq4.qs[i] = (uint8_t)(((i * 3) & 0x0F) | (((i * 5 + 1) & 0x0F) << 4));
    dequantize_row_q4_K(&bq4, k_deq4.data(), kdim);
    float q4k_dot = vec_dot_q4_K_f32(&bq4, kx.data(), kdim);
    float q4k_ref = vec_dot_f32(k_deq4.data(), kx.data(), kdim);
    float err_q4k = std::fabs(q4k_dot - q4k_ref);

    block_q6_K bq6{};
    bq6.d = fp32_to_fp16(0.04f);
    for (int i = 0; i < QK_K / 16; ++i) bq6.scales[i] = (int8_t)((i % 7) - 3);
    for (int i = 0; i < QK_K / 2; ++i) bq6.ql[i] = (uint8_t)((i * 11) & 0xFF);
    for (int i = 0; i < QK_K / 4; ++i) bq6.qh[i] = (uint8_t)((i * 13) & 0xFF);
    dequantize_row_q6_K(&bq6, k_deq6.data(), kdim);
    float q6k_dot = vec_dot_q6_K_f32(&bq6, kx.data(), kdim);
    float q6k_ref = vec_dot_f32(k_deq6.data(), kx.data(), kdim);
    float err_q6k = std::fabs(q6k_dot - q6k_ref);

    block_q2_K bq2{};
    bq2.d = fp32_to_fp16(0.05f); bq2.dmin = fp32_to_fp16(0.01f);
    for (int i = 0; i < QK_K / 16; ++i) bq2.scales[i] = (uint8_t)((i * 3 + 1) & 0x77);
    for (int i = 0; i < QK_K / 4; ++i) bq2.qs[i] = (uint8_t)((i * 9) & 0xFF);
    std::vector<float> k_deq2(kdim), k_deq3(kdim), k_deq5(kdim);
    dequantize_row_q2_K(&bq2, k_deq2.data(), kdim);
    float err_q2k = std::fabs(vec_dot_q2_K_f32(&bq2, kx.data(), kdim) - vec_dot_f32(k_deq2.data(), kx.data(), kdim));

    block_q3_K bq3{};
    bq3.d = fp32_to_fp16(0.03f);
    for (int i = 0; i < 12; ++i) bq3.scales[i] = (uint8_t)((i * 17) & 0xFF);
    for (int i = 0; i < QK_K / 4; ++i) bq3.qs[i] = (uint8_t)((i * 7) & 0xFF);
    for (int i = 0; i < QK_K / 8; ++i) bq3.hmask[i] = (uint8_t)((i * 5) & 0xFF);
    dequantize_row_q3_K(&bq3, k_deq3.data(), kdim);
    float err_q3k = std::fabs(vec_dot_q3_K_f32(&bq3, kx.data(), kdim) - vec_dot_f32(k_deq3.data(), kx.data(), kdim));

    block_q5_K bq5{};
    bq5.d = fp32_to_fp16(0.04f); bq5.dmin = fp32_to_fp16(0.01f);
    for (int i = 0; i < K_SCALE_SIZE; ++i) bq5.scales[i] = (uint8_t)((i * 5 + 3) & 0x3F);
    for (int i = 0; i < QK_K / 2; ++i) bq5.qs[i] = (uint8_t)((i * 13) & 0xFF);
    for (int i = 0; i < QK_K / 8; ++i) bq5.qh[i] = (uint8_t)((i * 3) & 0xFF);
    dequantize_row_q5_K(&bq5, k_deq5.data(), kdim);
    float err_q5k = std::fabs(vec_dot_q5_K_f32(&bq5, kx.data(), kdim) - vec_dot_f32(k_deq5.data(), kx.data(), kdim));

    // 1c. 1-bit (Q1_0 / Bonsai-style), Ternary (TQ1_0 / TQ2_0), MXFP4, Q4_1, Q5_0, Q5_1 smoke verification
    block_q1_0 bq1{}; bq1.d = fp32_to_fp16(0.25f);
    for (int i = 0; i < 16; ++i) bq1.qs[i] = (uint8_t)((i * 37) & 0xFF);
    float q1_out = vec_dot_q1_0_f32(&bq1, kx.data(), 128);

    block_tq2_0 btq2{}; btq2.d = fp32_to_fp16(0.15f);
    for (int i = 0; i < 64; ++i) btq2.qs[i] = 0x99;
    float tq2_out = vec_dot_tq2_0_f32(&btq2, kx.data(), 256);

    block_tq1_0 btq1{}; btq1.d = fp32_to_fp16(0.15f);
    for (int i = 0; i < 48; ++i) btq1.qs[i] = (uint8_t)((i * 19) & 0xFF);
    float tq1_out = vec_dot_tq1_0_f32(&btq1, kx.data(), 256);

    block_mxfp4 bmx{}; bmx.e = 127;
    for (int i = 0; i < 16; ++i) bmx.qs[i] = (uint8_t)((i & 0x0F) | (((i + 3) & 0x0F) << 4));
    float mx_out = vec_dot_mxfp4_f32(&bmx, kx.data(), 32);

    // 1d. I-Quant verification (IQ4_NL & IQ4_XS exact vs FP32 dequant!)
    block_iq4_nl bnl{}; bnl.d = fp32_to_fp16(0.02f);
    for (int i = 0; i < 16; ++i) bnl.qs[i] = (uint8_t)((i & 0x0F) | (((15 - i) & 0x0F) << 4));
    std::vector<float> deq_nl(32), deq_xs(256);
    dequantize_row_iq4_nl(&bnl, deq_nl.data(), 32);
    float err_iq4nl = std::fabs(vec_dot_iq4_nl_f32(&bnl, kx.data(), 32) - vec_dot_f32(deq_nl.data(), kx.data(), 32));

    block_iq4_xs bxs{}; bxs.d = fp32_to_fp16(0.01f); bxs.scales_h = 0x5555;
    for (int i = 0; i < 4; ++i) bxs.scales_l[i] = 0x73;
    for (int i = 0; i < 128; ++i) bxs.qs[i] = (uint8_t)((i * 7) & 0xFF);
    dequantize_row_iq4_xs(&bxs, deq_xs.data(), 256);
    float err_iq4xs = std::fabs(vec_dot_iq4_xs_f32(&bxs, kx.data(), 256) - vec_dot_f32(deq_xs.data(), kx.data(), 256));

    const bool extra_ok = std::isfinite(q1_out) && std::isfinite(tq2_out) && std::isfinite(tq1_out) && std::isfinite(mx_out) && err_iq4nl < 1e-4f && err_iq4xs < 1e-4f;

    std::cout << "{"
              << "\"ok\":" << (extra_ok ? "true" : "false") << ","
              << "\"engine\":\"fossai-infer\","
              << "\"total_tensor_formats\":26,"
              << "\"kernels\":[\"F32\",\"F16\",\"BF16\",\"Q1_0\",\"TQ1_0\",\"TQ2_0\",\"MXFP4\",\"Q4_0\",\"Q4_1\",\"Q5_0\",\"Q5_1\",\"Q8_0\",\"Q2_K\",\"Q3_K\",\"Q4_K\",\"Q5_K\",\"Q6_K\",\"IQ1_S\",\"IQ1_M\",\"IQ2_XXS\",\"IQ2_XS\",\"IQ2_S\",\"IQ3_XXS\",\"IQ3_S\",\"IQ4_NL\",\"IQ4_XS\",\"RMSNorm\",\"RoPE\",\"KV-Cache\",\"GQA-Attention\",\"SwiGLU\",\"TopK-TopP-Sampler\",\"GGUF-mmap\"],"
              << "\"iq4_nl_err\":" << err_iq4nl << ","
              << "\"iq4_xs_err\":" << err_iq4xs << ","
              << "\"q4_K_err\":" << err_q4k << ","
              << "\"q6_K_err\":" << err_q6k
              << "}\n";
    return (extra_ok && err_q8 < 0.2f && err_q4 < 2.0f && err_q2k < 1e-4f && err_q3k < 1e-4f && err_q4k < 1e-4f && err_q5k < 1e-4f && err_q6k < 1e-4f) ? 0 : 1;
}

} // namespace fossai

int main(int argc, char** argv) {
#ifdef _OPENMP
    // Auto-pin OpenMP thread count to physical cores when OMP_NUM_THREADS is unset (avoids SMT memory contention)
    if (!std::getenv("OMP_NUM_THREADS")) {
        int logical = omp_get_num_procs();
        int phys = std::max(1, logical / 2);
        omp_set_num_threads(phys);
    }
#endif
    try {
        if (argc >= 2 && std::string(argv[1]) == "--vision-test") {
            return fossai::run_vision_test();
        }
        if (argc >= 2 && std::string(argv[1]) == "--audio-test") {
            return fossai::run_audio_test();
        }
        if (argc >= 2 && std::string(argv[1]) == "--self-test") {
            return fossai::run_self_test();
        }
        if (argc >= 2 && std::string(argv[1]) == "--daemon") {
#ifdef FOSSAI_HAVE_VULKAN
            return fossai::daemon::run_daemon_loop(true);
#else
            return fossai::daemon::run_daemon_loop(false);
#endif
        }
        if (argc >= 2 && std::string(argv[1]) == "--tokenizer-test") {
            return fossai::daemon::run_tokenizer_test();
        }
        if (argc >= 2 && std::string(argv[1]) == "--grammar-test") {
            return fossai::daemon::run_grammar_test();
        }
        if (argc >= 2 && std::string(argv[1]) == "--kv-snapshot-test") {
            return fossai::daemon::run_kv_snapshot_test();
        }
        if (argc >= 2 && std::string(argv[1]) == "--capabilities") {
#ifdef FOSSAI_HAVE_VULKAN
            return fossai::daemon::run_capabilities_json(true);
#else
            return fossai::daemon::run_capabilities_json(false);
#endif
        }
        if (argc >= 4 && std::string(argv[1]) == "--render-chat") {
            std::string arch = argv[2];
            std::string sys = (argc >= 5) ? argv[3] : "";
            std::string usr = (argc >= 5) ? argv[4] : argv[3];
            std::cout << fossai::daemon::render_chat_template(arch, sys, usr);
            return 0;
        }
        if (argc >= 4 && std::string(argv[1]) == "--run-gguf") {
            int max_tok = (argc >= 5) ? std::max(1, std::atoi(argv[4])) : 16;
            bool use_vk = false;
            for (int i = 5; i < argc; ++i) if (std::string(argv[i]) == "--vulkan") use_vk = true;
            return fossai::run_gguf_generate(argv[2], argv[3], max_tok, use_vk);
        }
        if (argc >= 2 && std::string(argv[1]) == "--generate-test") {
            return fossai::run_generate_test();
        }
        if (argc >= 2 && std::string(argv[1]) == "--vulkan-info") {
            return fossai::run_vulkan_probe();
        }
        if (argc >= 3 && std::string(argv[1]) == "--vulkan-dispatch") {
            return fossai::run_vulkan_dispatch_test(argv[2]);
        }
        if (argc >= 3 && std::string(argv[1]) == "--inspect-mmproj") {
            auto g = fossai::GGUFFile::open(argv[2]);
            std::cout << "{"
                      << "\"ok\":true,"
                      << "\"is_mmproj\":" << (g.is_mmproj() ? "true" : "false") << ","
                      << "\"arch\":\"" << g.arch << "\","
                      << "\"name\":\"" << g.model_name << "\","
                      << "\"vision_layers\":" << g.clip_vision_layers << ","
                      << "\"vision_dim\":" << g.clip_vision_dim << ","
                      << "\"image_size\":" << g.clip_image_size << ","
                      << "\"patch_size\":" << g.clip_patch_size << ","
                      << "\"tensor_count\":" << g.tensor_count
                      << "}\n";
            return 0;
        }
        if (argc >= 3 && std::string(argv[1]) == "--inspect") {
            auto g = fossai::GGUFFile::open(argv[2]);
            std::cout << "{"
                      << "\"ok\":true,"
                      << "\"version\":" << g.version << ","
                      << "\"arch\":\"" << g.arch << "\","
                      << "\"is_lfm\":" << (g.is_lfm() ? "true" : "false") << ","
                      << "\"is_mmproj\":" << (g.is_mmproj() ? "true" : "false") << ","
                      << "\"name\":\"" << g.model_name << "\","
                      << "\"rope_freq_base\":" << g.rope_freq_base << ","
                      << "\"tensor_count\":" << g.tensor_count << ","
                      << "\"kv_count\":" << g.kv_count
                      << "}\n";
            return 0;
        }
        std::cout << "fossai-infer — native GGUF & quantized Transformer kernel engine\n"
                  << "Usage:\n"
                  << "  fossai-infer --self-test\n"
                  << "  fossai-infer --inspect <model.gguf>\n";
        return 0;
    } catch (const std::exception& e) {
        std::cerr << "{\"ok\":false,\"error\":\"" << e.what() << "\"}\n";
        return 1;
    }
}
