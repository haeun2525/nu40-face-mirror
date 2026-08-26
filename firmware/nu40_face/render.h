// =====================================================================
//  render.h — 보드에서 얼굴을 그리는 부분
// =====================================================================
//
//  ⚠ 이 파일은 web/render.js 를 한 줄씩 그대로 옮긴 것이다.
//    한쪽만 고치면 웹 미리보기와 보드 화면이 달라진다. 반드시 같이 고쳐라.
//
//  소수(float)를 쓰지 않는 이유
//    보드와 크롬은 소수 계산 결과가 미세하게 다를 수 있다.
//    그러면 "미리보기에선 예뻤는데 보드에선 한 픽셀 어긋나는" 일이 생긴다.
//    그래서 전부 정수로만 계산하고, 각도처럼 소수가 필요한 곳은 1024배 해서 쓴다.
//
//  화면 데이터 모양 (SSD1306 그대로)
//    1024바이트. 한 바이트가 세로로 붙은 8픽셀.
//    바이트 위치 = x + (y / 8) * 128,  그 안의 비트 = y % 8
// =====================================================================

#pragma once
#include <Arduino.h>
#include "characters.h"

#define FB_W 128
#define FB_H 64

// ── 고정소수점 삼각함수 표 (0~30도, 실제 값 x 1024) ───────────────────
// web/render.js 의 SIN_Q10 / COS_Q10 과 같은 표다.
static const int16_t SIN_Q10[31] = {
  0, 18, 36, 54, 71, 89, 107, 125,
  143, 160, 178, 195, 213, 230, 248, 265,
  282, 299, 316, 333, 350, 367, 384, 400,
  416, 433, 449, 465, 481, 496, 512
};
static const int16_t COS_Q10[31] = {
  1024, 1024, 1023, 1023, 1022, 1020, 1018, 1016,
  1014, 1011, 1008, 1005, 1002, 998, 994, 989,
  984, 979, 974, 968, 962, 956, 949, 943,
  935, 928, 920, 912, 904, 896, 887
};

// ── 보드로 들어오는 표정 값 묶음 ──────────────────────────────────────
struct FaceParams {
  int16_t eyeL, eyeR;   // 0~100   0=완전히 뜸, 100=완전히 감음
  int16_t open;         // 0~100   입 벌림
  int16_t smile;        // -100~100 음수=처진 입, 양수=미소
  int16_t brow;         // -100~100 음수=찡그림, 양수=올림
  int16_t wide;         // 0~100   눈 크게 뜨기
  int16_t pucker;       // 0~100   입 오므리기
  int16_t hx, hy;       // -50~50  고개 좌우 / 상하
  int16_t hr;           // -30~30  고개 기울기(도)
  int16_t expr;         // 0~9     미션 표정 번호 (8이면 혀를 그린다)
};

// =====================================================================
//  기본 그리기 도구 (web/render.js 와 동일)
// =====================================================================

static inline void fbClear(uint8_t* b) { memset(b, 0, 1024); }

static inline void fbPx(uint8_t* b, int x, int y, uint8_t c) {
  if (x < 0 || x >= FB_W || y < 0 || y >= FB_H) return;
  const int i = x + ((y >> 3) << 7);
  const uint8_t m = 1 << (y & 7);
  if (c) b[i] |= m; else b[i] &= ~m;
}

static inline uint8_t fbGetPx(const uint8_t* b, int x, int y) {
  if (x < 0 || x >= FB_W || y < 0 || y >= FB_H) return 0;
  return (b[x + ((y >> 3) << 7)] >> (y & 7)) & 1;
}

static void fbHLine(uint8_t* b, int x0, int x1, int y, uint8_t c) {
  if (x0 > x1) { int t = x0; x0 = x1; x1 = t; }
  for (int x = x0; x <= x1; x++) fbPx(b, x, y, c);
}

static void fbVLine(uint8_t* b, int x, int y0, int y1, uint8_t c) {
  if (y0 > y1) { int t = y0; y0 = y1; y1 = t; }
  for (int y = y0; y <= y1; y++) fbPx(b, x, y, c);
}

static void fbFillRect(uint8_t* b, int x, int y, int w, int h, uint8_t c) {
  for (int j = 0; j < h; j++) fbHLine(b, x, x + w - 1, y + j, c);
}

// 직선 (브레젠험 알고리즘 — 정수만 쓴다)
static void fbLine(uint8_t* b, int x0, int y0, int x1, int y1, uint8_t c) {
  int dx = x1 - x0; if (dx < 0) dx = -dx;
  int dy = y1 - y0; if (dy < 0) dy = -dy;
  const int sx = x0 < x1 ? 1 : -1;
  const int sy = y0 < y1 ? 1 : -1;
  int err = dx - dy;
  for (;;) {
    fbPx(b, x0, y0, c);
    if (x0 == x1 && y0 == y1) break;
    const int e2 = err * 2;
    if (e2 > -dy) { err -= dy; x0 += sx; }
    if (e2 < dx)  { err += dx; y0 += sy; }
  }
}

static void fbThickLine(uint8_t* b, int x0, int y0, int x1, int y1, int t, uint8_t c) {
  for (int k = 0; k < t; k++) fbLine(b, x0, y0 + k, x1, y1 + k, c);
}

// 정수 제곱근. sqrt() 를 쓰면 웹과 결과가 어긋날 수 있어 직접 만든다.
static uint32_t fbISqrt(int32_t n) {
  if (n <= 0) return 0;
  uint32_t x = (uint32_t)n, r = 0, b = 1UL << 30;
  while (b > x) b >>= 2;
  while (b != 0) {
    if (x >= r + b) { x -= r + b; r = (r >> 1) + b; }
    else { r >>= 1; }
    b >>= 2;
  }
  return r;
}

static void fbFillEllipse(uint8_t* b, int cx, int cy, int rx, int ry, uint8_t c) {
  if (rx < 1) rx = 1;
  if (ry < 1) ry = 1;
  const int32_t ry2 = (int32_t)ry * ry;
  for (int dy = -ry; dy <= ry; dy++) {
    const int32_t t = ((int32_t)rx * rx) * (ry2 - (int32_t)dy * dy) / ry2;
    const int dx = (int)fbISqrt(t);
    fbHLine(b, cx - dx, cx + dx, cy + dy, c);
  }
}

// (윤곽 그리기는 웹에서만 쓴다. 보드는 완성된 outline 배열을 받으므로 필요 없다)

/**
 * 원본 그림을 (dx, dy) 만큼 옮기고 angle 도만큼 기울여 목적지에 그린다.
 * 목적지의 각 점이 "원본의 어디였는지"를 거꾸로 계산한다. 그래야 구멍이 안 생긴다.
 * >> 10 은 1024로 나누는 것과 같다(고정소수점 되돌리기).
 * 음수를 >> 하면 부호를 유지한 채 나눠진다(산술 시프트) — 자바스크립트도 똑같다.
 */
static void fbBlitTransform(uint8_t* dst, const uint8_t* src, int dx, int dy, int angle) {
  if (angle == 0) {
    // 기울기가 없으면 회전 계산을 건너뛴다 (보드에서 훨씬 빠르다)
    for (int y = 0; y < FB_H; y++)
      for (int x = 0; x < FB_W; x++)
        if (fbGetPx(src, x - dx, y - dy)) fbPx(dst, x, y, 1);
    return;
  }

  int a = angle, sign = 1;
  if (a < 0) { a = -a; sign = -1; }
  if (a > 30) a = 30;
  const int32_t s = (int32_t)SIN_Q10[a] * sign;
  const int32_t c = (int32_t)COS_Q10[a];

  const int CX = 64, CY = 32;   // 얼굴 회전 중심 = 화면 한가운데
  for (int y = 0; y < FB_H; y++) {
    const int32_t uy0 = y - CY - dy;
    for (int x = 0; x < FB_W; x++) {
      const int32_t ux = x - CX - dx;
      const int sx = (int)((c * ux + s * uy0) >> 10) + CX;
      const int sy = (int)((-s * ux + c * uy0) >> 10) + CY;
      if (fbGetPx(src, sx, sy)) fbPx(dst, x, y, 1);
    }
  }
}

// =====================================================================
//  얼굴 파츠 그리기
// =====================================================================

static inline int fbClamp(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }

/*
  ── 그리는 색 두 가지 ───────────────────────────────────────────────
  캐릭터는 두 가지 방식으로 그릴 수 있다.

    filled = true  : 얼굴이 흰색으로 꽉 차 있고, 눈·입은 검정으로 '파낸다'
                     (귀여운 픽셀 캐릭터는 대부분 이 방식이다)
    filled = false : 가는 흰 선으로 윤곽만 그리고, 눈·입도 흰색으로 그린다

    INK  = 이목구비를 그리는 색
    SKIN = 얼굴 바탕색 (눈꺼풀로 덮거나 반짝이를 찍을 때 쓴다)
*/
#define INK(ch)  ((ch).filled ? 0 : 1)
#define SKIN(ch) ((ch).filled ? 1 : 0)

static void fbDrawEye(uint8_t* b, int cx, int cy, const Character& ch,
                      int closeVal, const FaceParams& p) {
  const uint8_t style = ch.eyeStyle;
  const uint8_t ink = INK(ch), skin = SKIN(ch);
  int rx = ch.eyeW >> 1;
  int ry = ch.eyeH >> 1;

  // wide(눈 크게 뜨기)로 세로 크기를 최대 1.3배까지 키운다
  ry = (ry * (100 + ((p.wide * 30) / 100))) / 100;
  if (ry < 2) ry = 2;

  if (style == 1) { rx = (rx * 3) / 4; if (rx < 2) rx = 2; }   // 고양이: 갸름한 눈

  fbFillEllipse(b, cx, cy, rx, ry, ink);                      // 눈알

  // 반짝이(하이라이트) — 이게 있어야 눈이 살아 있고 귀여워 보인다.
  const int gx = (rx * 2) / 5, gy = (ry * 2) / 5;
  int g1 = (rx * 2) / 5; if (g1 < 1) g1 = 1;
  int g2 = rx / 5;       if (g2 < 1) g2 = 1;

  if (style == 1) {
    // 고양이 슬릿 눈 (원하면 쓰라고 남겨 둔 스타일)
    const int sh = (ry * 3) / 2;
    fbFillRect(b, cx, cy - (sh >> 1), 1, sh, skin);
    fbPx(b, cx + (rx >> 1), cy - (ry >> 1), skin);
  } else if (style == 2) {
    // 큰 반짝이 두 개 (외계인처럼 눈이 클 때)
    fbFillEllipse(b, cx - gx, cy - gy, g1, g1, skin);
    fbFillEllipse(b, cx + gx, cy + gy, g2, g2, skin);
  } else {
    // 기본: 위쪽에 큰 반짝이 하나 + 아래에 작은 것 하나
    fbFillEllipse(b, cx + gx, cy - gy, g1, g1, skin);
    fbFillEllipse(b, cx - gx, cy + gy, g2, g2, skin);
  }

  // 눈꺼풀 — 위에서 얼굴 바탕색으로 덮어 내린다
  const int cov = ((2 * ry + 2) * closeVal) / 100;
  if (cov > 0) fbFillRect(b, cx - rx - 2, cy - ry - 1, 2 * rx + 5, cov, skin);

  // 거의 다 감았으면 "감은 눈"을 그린다.
  // 일직선 막대로 그으면 창살처럼 보인다. 살짝 휜 u 모양이라야 귀엽다.
  if (closeVal >= 88) {
    const int w2 = (rx * 2) / 3;
    const int w1 = w2 >> 1;
    for (int k = 0; k < 2; k++) {
      fbLine(b, cx - w2, cy - 1 + k, cx - w1, cy + 1 + k, ink);
      fbLine(b, cx - w1, cy + 1 + k, cx + w1, cy + 1 + k, ink);
      fbLine(b, cx + w1, cy + 1 + k, cx + w2, cy - 1 + k, ink);
    }
  }
}

static void fbDrawBrow(uint8_t* b, int cx, const Character& ch,
                       const FaceParams& p, int dirInner) {
  if (!ch.hasBrow) return;
  const uint8_t ink = INK(ch);
  const int eyeTop = ch.eyeY - (ch.eyeH >> 1);
  const int by = eyeTop - 3 - ((p.brow * 3) / 100);   // brow가 크면 위로 (최대 3px)
  const int tilt = (-p.brow * 3) / 100;               // 찡그리면 안쪽이 내려온다
  int hw = (ch.eyeW >> 1) - 5;                        // 눈보다 훨씬 짧게 — 인상이 험해지지 않게
  if (hw < 3) hw = 3;

  const int xi = cx + dirInner * hw;   // 안쪽 끝
  const int xo = cx - dirInner * hw;   // 바깥쪽 끝
  fbThickLine(b, xo, by - tilt, xi, by + tilt, 2, ink);
}

static void fbDrawMouth(uint8_t* b, const Character& ch, const FaceParams& p) {
  const uint8_t ink = INK(ch), skin = SKIN(ch);
  const int mx = ch.mouthX, my = ch.mouthY;
  const int w = ch.mouthW;
  const int hmax = ch.mouthHMax;

  // ── 뽀뽀(입을 오므려 내민 모양): 좁고 동그란 'ㅇ' 입 ─────────────
  if (p.pucker > 25 && p.open < 60) {
    int pw = w - (((w - 8) * p.pucker) / 100);
    if (pw < 8) pw = 8;
    const int ph = 6 + ((p.open * 8) / 100) + ((p.pucker * 5) / 100);
    fbFillEllipse(b, mx, my, pw >> 1, ph >> 1, ink);
    fbFillEllipse(b, mx, my, (pw >> 1) - 2, (ph >> 1) - 2, skin);
    return;
  }

  const int h = 2 + ((p.open * (hmax - 2)) / 100);

  // ── 고양이 ω 입 (다물었을 때만) ────────────────────────────────────
  if (ch.mouthStyle == 1 && h <= 4) {
    const int rise = (p.smile * 4) / 100;
    const int q = (w >> 2);
    fbLine(b, mx - 2 * q, my - rise, mx - q, my + 2, ink);
    fbLine(b, mx - q, my + 2, mx, my - 1, ink);
    fbLine(b, mx, my - 1, mx + q, my + 2, ink);
    fbLine(b, mx + q, my + 2, mx + 2 * q, my - rise, ink);
    return;
  }

  // ── 일반 입: 가운데가 두껍고 양끝으로 갈수록 얇아지는 곡선 ──────────
  const int rise = (p.smile * 5) / 100;   // 입꼬리를 올리거나(양수) 내린다
  const int half = w >> 1;
  const int hh0 = h >> 1;

  for (int i = -half; i <= half; i++) {
    const int tq = (i * 256) / half;        // -256 ~ 256
    const int curve = (tq * tq) / 256;      // 가운데 0, 양끝 256
    const int yc = my - ((curve * rise) / 256);
    const int hh = (hh0 * (256 - curve)) / 256;

    if (h <= 3) {
      fbPx(b, mx + i, yc, ink);
      if (h == 3) fbPx(b, mx + i, yc + 1, ink);
    } else {
      fbVLine(b, mx + i, yc - hh, yc + hh, ink);
    }
  }

  // ── 송곳니: 입 윗변을 검정 삼각형으로 파낸다 ───────────────────────
  if (ch.hasFang && h > 7) {
    const int fh = 3;
    for (int si = 0; si < 2; si++) {
      const int side = si == 0 ? -1 : 1;
      const int fx = mx + side * ((half * 3) / 4);   // 입 가운데가 아니라 바깥쪽에 붙인다
      const int tq = ((fx - mx) * 256) / half;
      const int curve = (tq * tq) / 256;
      const int yc = my - ((curve * rise) / 256);
      const int hh = (hh0 * (256 - curve)) / 256;
      const int top = yc - hh;
      for (int k = 0; k <= fh; k++) {
        const int ww = 1 - (k / fh);
        fbHLine(b, fx - ww, fx + ww, top + k, skin);
      }
    }
  }

  // ── 혀 (메롱): expr 이 8일 때만 ────────────────────────────────────
  if (p.expr == 8 && h > 4) {
    const int bot = my + hh0;
    fbFillEllipse(b, mx, bot + 2, 5, 4, ink);
    fbHLine(b, mx - 6, mx + 6, bot - 1, skin);  // 입과 혀 사이 경계
    fbVLine(b, mx, bot + 1, bot + 4, skin);     // 혀 가운데 홈
  }
}

// =====================================================================
//  얼굴 한 장 그리기
// =====================================================================

static uint8_t faceBuf[1024];   // 얼굴을 먼저 그려두는 임시 화면 (RAM 1KB)

/**
 * dst : 결과를 담을 1024바이트 화면 (보통 display.getBuffer())
 * ch  : 지금 캐릭터
 * in  : 맥에서 받은 표정 값
 */
static void renderFace(uint8_t* dst, const Character& ch, const FaceParams& in) {
  FaceParams q;
  q.eyeL = fbClamp(in.eyeL, 0, 100);
  q.eyeR = fbClamp(in.eyeR, 0, 100);
  q.open = fbClamp(in.open, 0, 100);
  q.smile = fbClamp(in.smile, -100, 100);
  q.brow = fbClamp(in.brow, -100, 100);
  q.wide = fbClamp(in.wide, 0, 100);
  q.pucker = fbClamp(in.pucker, 0, 100);
  q.hx = fbClamp(in.hx, -50, 50);
  q.hy = fbClamp(in.hy, -50, 50);
  q.hr = fbClamp(in.hr, -30, 30);
  q.expr = fbClamp(in.expr, 0, 9);

  fbClear(faceBuf);
  memcpy(faceBuf, ch.outline, 1024);                    // ① 고정 윤곽

  fbDrawEye(faceBuf, ch.eyeLX, ch.eyeY, ch, q.eyeL, q); // ② 눈
  fbDrawEye(faceBuf, ch.eyeRX, ch.eyeY, ch, q.eyeR, q);
  // ③ 눈썹은 눈보다 나중에 그린다.
  //    먼저 그리면 찡그렸을 때 눈 그림에 지워져 눈썹이 사라진다.
  fbDrawBrow(faceBuf, ch.eyeLX, ch, q, +1);
  fbDrawBrow(faceBuf, ch.eyeRX, ch, q, -1);
  fbDrawMouth(faceBuf, ch, q);                          // ④ 입 (+혀)

  // ⑤ 고개 방향을 얼굴 전체 이동/기울기로 반영
  const int ox = (q.hx * 10) / 50;     // 좌우 최대 ±10px
  const int oy = (q.hy * 6) / 50;      // 상하 최대 ±6px
  const int tilt = (q.hr * 25) / 30;   // 기울기 최대 ±25도

  fbClear(dst);
  fbBlitTransform(dst, faceBuf, ox, oy, tilt);
}
