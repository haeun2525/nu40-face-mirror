// =====================================================================
//  render.js — 128x64 흑백 화면 렌더러
// =====================================================================
//
//  이 파일이 이 프로젝트에서 제일 중요하다.
//  여기 적힌 계산을 펌웨어(firmware/nu40_face/render.h)가 한 줄씩 그대로
//  옮겨 적었기 때문에, 웹 미리보기에서 보이는 그림과 보드 화면이 픽셀 단위로 같다.
//
//  ── 왜 소수점을 안 쓰나 ─────────────────────────────────────────────
//  보드(nRF52840)와 크롬은 소수 계산 결과가 미세하게 다를 수 있다.
//  그래서 여기서는 소수를 아예 쓰지 않고 전부 "정수"로만 계산한다.
//  각도처럼 소수가 꼭 필요한 곳은 1024배 해서 정수로 다룬다(고정소수점).
//    예) sin(10도) = 0.1736  →  178  (0.1736 x 1024 ≈ 178)
//
//  ── 화면 데이터 모양 ────────────────────────────────────────────────
//  SSD1306 화면은 1024바이트다. 한 바이트가 "세로로 붙은 8픽셀"을 담는다.
//    바이트 위치 = x + (y / 8) * 128
//    그 안에서 몇 번째 비트인가 = y % 8
//  웹도 똑같은 모양으로 저장한다. 그래야 계산 결과를 그대로 비교할 수 있다.
// =====================================================================

export const W = 128;
export const H = 64;

// ── 고정소수점 삼각함수 표 (0~30도) ──────────────────────────────────
// 실제 값 x 1024. 펌웨어의 render.h 에 똑같은 표가 들어 있다.
const SIN_Q10 = [
  0, 18, 36, 54, 71, 89, 107, 125,
  143, 160, 178, 195, 213, 230, 248, 265,
  282, 299, 316, 333, 350, 367, 384, 400,
  416, 433, 449, 465, 481, 496, 512
];
const COS_Q10 = [
  1024, 1024, 1023, 1023, 1022, 1020, 1018, 1016,
  1014, 1011, 1008, 1005, 1002, 998, 994, 989,
  984, 979, 974, 968, 962, 956, 949, 943,
  935, 928, 920, 912, 904, 896, 887
];

// =====================================================================
//  기본 그리기 도구 (펌웨어와 동일)
// =====================================================================

export function newBuf() { return new Uint8Array(1024); }
export function clearBuf(b) { b.fill(0); }

/** 점 하나 찍기. c=1이면 켜고(흰색), c=0이면 끈다(검정). 화면 밖은 무시. */
export function px(b, x, y, c) {
  x = x | 0; y = y | 0;
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const i = x + ((y >> 3) << 7);
  const m = 1 << (y & 7);
  if (c) b[i] |= m; else b[i] &= ~m;
}

/** 점 하나 읽기. 화면 밖은 0. */
export function getPx(b, x, y) {
  x = x | 0; y = y | 0;
  if (x < 0 || x >= W || y < 0 || y >= H) return 0;
  return (b[x + ((y >> 3) << 7)] >> (y & 7)) & 1;
}

/** 가로선 */
export function hline(b, x0, x1, y, c) {
  x0 = x0 | 0; x1 = x1 | 0;
  if (x0 > x1) { const t = x0; x0 = x1; x1 = t; }
  for (let x = x0; x <= x1; x++) px(b, x, y, c);
}

/** 세로선 */
export function vline(b, x, y0, y1, c) {
  y0 = y0 | 0; y1 = y1 | 0;
  if (y0 > y1) { const t = y0; y0 = y1; y1 = t; }
  for (let y = y0; y <= y1; y++) px(b, x, y, c);
}

/** 사각형 채우기 */
export function fillRect(b, x, y, w, h, c) {
  for (let j = 0; j < h; j++) hline(b, x, x + w - 1, y + j, c);
}

/** 직선 (브레젠험 알고리즘 — 정수만 쓴다) */
export function drawLine(b, x0, y0, x1, y1, c) {
  x0 = x0 | 0; y0 = y0 | 0; x1 = x1 | 0; y1 = y1 | 0;
  let dx = x1 - x0; if (dx < 0) dx = -dx;
  let dy = y1 - y0; if (dy < 0) dy = -dy;
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    px(b, x0, y0, c);
    if (x0 === x1 && y0 === y1) break;
    const e2 = err * 2;
    if (e2 > -dy) { err -= dy; x0 += sx; }
    if (e2 < dx) { err += dx; y0 += sy; }
  }
}

/** 두께 있는 직선 (아래로 t픽셀 겹쳐 긋는다) */
export function drawThickLine(b, x0, y0, x1, y1, t, c) {
  for (let k = 0; k < t; k++) drawLine(b, x0, y0 + k, x1, y1 + k, c);
}

/**
 * 정수 제곱근. Math.sqrt 를 쓰면 보드와 결과가 어긋날 수 있어 직접 만든다.
 * (비트를 두 칸씩 내리면서 답을 한 자리씩 확정하는 고전적인 방법)
 */
export function isqrt(n) {
  n = n | 0;
  if (n <= 0) return 0;
  let x = n, r = 0, b = 1 << 30;
  while (b > x) b >>= 2;
  while (b !== 0) {
    if (x >= r + b) { x -= r + b; r = (r >> 1) + b; }
    else { r >>= 1; }
    b >>= 2;
  }
  return r;
}

/** 타원 채우기. 가로반지름 rx, 세로반지름 ry. */
export function fillEllipse(b, cx, cy, rx, ry, c) {
  rx = rx | 0; ry = ry | 0;
  if (rx < 1) rx = 1;
  if (ry < 1) ry = 1;
  const ry2 = ry * ry;
  for (let dy = -ry; dy <= ry; dy++) {
    const t = ((rx * rx) * (ry2 - dy * dy) / ry2) | 0;
    const dx = isqrt(t);
    hline(b, cx - dx, cx + dx, cy + dy, c);
  }
}

/** 타원 테두리만. 줄 사이가 끊기지 않게 이전 줄 폭까지 이어 그린다. */
export function drawEllipse(b, cx, cy, rx, ry, c) {
  rx = rx | 0; ry = ry | 0;
  if (rx < 1) rx = 1;
  if (ry < 1) ry = 1;
  const ry2 = ry * ry;
  let prev = -1;
  for (let dy = -ry; dy <= ry; dy++) {
    const t = ((rx * rx) * (ry2 - dy * dy) / ry2) | 0;
    const dx = isqrt(t);
    if (prev < 0) {
      hline(b, cx - dx, cx + dx, cy + dy, c);
    } else {
      hline(b, cx - dx, cx - prev, cy + dy, c);
      hline(b, cx + prev, cx + dx, cy + dy, c);
    }
    prev = dx;
  }
}

/** 화면 전체 복사 (회전 없음) */
export function copyBuf(dst, src) { dst.set(src); }

/**
 * 원본 그림을 (dx, dy) 만큼 옮기고 angle 도만큼 기울여 목적지에 그린다.
 *
 * 목적지의 각 점이 "원본의 어디였는지"를 거꾸로 계산하는 방식이다.
 * 이렇게 해야 그림에 구멍이 생기지 않는다.
 * >> 10 은 1024로 나누는 것과 같다(고정소수점 되돌리기).
 */
export function blitTransform(dst, src, dx, dy, angle) {
  dx = dx | 0; dy = dy | 0; angle = angle | 0;

  // 기울기가 거의 없으면 굳이 회전 계산을 하지 않는다 (보드에서 빠르다)
  if (angle === 0) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (getPx(src, x - dx, y - dy)) px(dst, x, y, 1);
      }
    }
    return;
  }

  let a = angle;
  let sign = 1;
  if (a < 0) { a = -a; sign = -1; }
  if (a > 30) a = 30;
  const s = SIN_Q10[a] * sign;
  const c = COS_Q10[a];

  const CX = 64, CY = 32;   // 얼굴 회전 중심 = 화면 한가운데
  for (let y = 0; y < H; y++) {
    const uy0 = y - CY - dy;
    for (let x = 0; x < W; x++) {
      const ux = x - CX - dx;
      const sx = ((c * ux + s * uy0) >> 10) + CX;
      const sy = ((-s * ux + c * uy0) >> 10) + CY;
      if (getPx(src, sx, sy)) px(dst, x, y, 1);
    }
  }
}

// =====================================================================
//  얼굴 파츠 그리기
// =====================================================================
//
//  파라미터(p)는 전부 정수다.
//    eyeL, eyeR : 0~100   (0=눈 완전히 뜸, 100=완전히 감음)
//    open       : 0~100   (입 벌림)
//    smile      : -100~100 (음수=처진 입, 양수=미소)
//    brow       : -100~100 (음수=찡그림, 양수=올림)
//    wide       : 0~100   (눈 크게 뜨기)
//    pucker     : 0~100   (입 오므리기)
//    hx, hy     : -50~50  (고개 좌우 / 상하)
//    hr         : -30~30  (고개 기울기, 도)
//    expr       : 0~9     (미션 표정 번호. 8이면 혀를 그린다)
// =====================================================================

function clampi(v, lo, hi) { v = v | 0; return v < lo ? lo : (v > hi ? hi : v); }

/*
  ── 그리는 색 두 가지 ───────────────────────────────────────────────
  캐릭터는 두 가지 방식으로 그릴 수 있다.

    filled = true  : 얼굴이 흰색으로 꽉 차 있고, 눈·입은 검정으로 '파낸다'
                     (귀여운 픽셀 캐릭터는 대부분 이 방식이다)
    filled = false : 가는 흰 선으로 윤곽만 그리고, 눈·입도 흰색으로 그린다

  그래서 파츠를 그릴 때 쓰는 색을 캐릭터마다 뒤집어 준다.
    INK  = 이목구비를 그리는 색
    SKIN = 얼굴 바탕색 (눈꺼풀로 덮거나 반짝이를 찍을 때 쓴다)
*/
const INK = (ch) => (ch.filled ? 0 : 1);
const SKIN = (ch) => (ch.filled ? 1 : 0);

/** 눈 하나 */
function drawEye(b, cx, cy, ch, closeVal, p) {
  const style = ch.eyeStyle;
  const ink = INK(ch), skin = SKIN(ch);
  let rx = ch.eyeW >> 1;
  let ry = ch.eyeH >> 1;

  // wide(눈 크게 뜨기)로 세로 크기를 최대 1.3배까지 키운다
  ry = ((ry * (100 + ((p.wide * 30) / 100 | 0))) / 100) | 0;
  if (ry < 2) ry = 2;

  if (style === 1) { rx = ((rx * 3) / 4) | 0; if (rx < 2) rx = 2; }  // 고양이: 갸름한 눈

  // 눈알
  fillEllipse(b, cx, cy, rx, ry, ink);

  // 반짝이(하이라이트) — 이게 있어야 눈이 살아 있고 귀여워 보인다.
  // 눈 크기에 비례해서 같이 커진다.
  const gx = ((rx * 2) / 5) | 0, gy = ((ry * 2) / 5) | 0;
  let g1 = ((rx * 2) / 5) | 0; if (g1 < 1) g1 = 1;
  let g2 = (rx / 5) | 0; if (g2 < 1) g2 = 1;

  if (style === 1) {
    // 고양이 슬릿 눈 (원하면 쓰라고 남겨 둔 스타일)
    const sh = ((ry * 3) / 2) | 0;
    fillRect(b, cx, cy - (sh >> 1), 1, sh, skin);
    px(b, cx + ((rx >> 1) | 0), cy - ((ry >> 1) | 0), skin);
  } else if (style === 2) {
    // 큰 반짝이 두 개 (외계인처럼 눈이 클 때)
    fillEllipse(b, cx - gx, cy - gy, g1, g1, skin);
    fillEllipse(b, cx + gx, cy + gy, g2, g2, skin);
  } else {
    // 기본: 위쪽에 큰 반짝이 하나 + 아래에 작은 것 하나
    fillEllipse(b, cx + gx, cy - gy, g1, g1, skin);
    fillEllipse(b, cx - gx, cy + gy, g2, g2, skin);
  }

  // 눈꺼풀 — 위에서 얼굴 바탕색으로 덮어 내린다
  const cov = (((2 * ry + 2) * closeVal) / 100) | 0;
  if (cov > 0) fillRect(b, cx - rx - 2, cy - ry - 1, 2 * rx + 5, cov, skin);

  // 거의 다 감았으면 "감은 눈"을 그린다.
  // 일직선 막대로 그으면 창살처럼 보인다. 살짝 휜 u 모양이라야 귀엽다.
  if (closeVal >= 88) {
    const w2 = ((rx * 2) / 3) | 0;
    const w1 = w2 >> 1;
    for (let k = 0; k < 2; k++) {
      drawLine(b, cx - w2, cy - 1 + k, cx - w1, cy + 1 + k, ink);
      drawLine(b, cx - w1, cy + 1 + k, cx + w1, cy + 1 + k, ink);
      drawLine(b, cx + w1, cy + 1 + k, cx + w2, cy - 1 + k, ink);
    }
  }
}

/** 눈썹 하나. inner 쪽(코 방향)이 어디인지 dirInner 로 알려준다(+1=오른쪽) */
function drawBrow(b, cx, ch, p, dirInner) {
  if (!ch.hasBrow) return;
  const ink = INK(ch);

  const eyeTop = ch.eyeY - (ch.eyeH >> 1);
  const by = eyeTop - 3 - (((p.brow * 3) / 100) | 0);   // brow가 크면 위로 (최대 3px)
  const tilt = ((-p.brow * 3) / 100) | 0;               // 찡그리면 안쪽이 내려온다
  let hw = (ch.eyeW >> 1) - 5;                          // 눈보다 훨씬 짧게 — 인상이 험해지지 않게
  if (hw < 3) hw = 3;

  const xi = cx + dirInner * hw;      // 안쪽 끝
  const xo = cx - dirInner * hw;      // 바깥쪽 끝
  drawThickLine(b, xo, by - tilt, xi, by + tilt, 2, ink);
}

/** 입 */
function drawMouth(b, ch, p) {
  const ink = INK(ch), skin = SKIN(ch);
  const mx = ch.mouthX, my = ch.mouthY;
  const w = ch.mouthW;
  const hmax = ch.mouthHMax;

  // ── 뽀뽀(입을 오므려 내민 모양): 좁고 동그란 'ㅇ' 입 ─────────────
  if (p.pucker > 25 && p.open < 60) {
    let pw = (w - (((w - 8) * p.pucker) / 100 | 0)) | 0;
    if (pw < 8) pw = 8;
    let ph = (6 + ((p.open * 8) / 100 | 0) + ((p.pucker * 5) / 100 | 0)) | 0;
    fillEllipse(b, mx, my, pw >> 1, ph >> 1, ink);
    fillEllipse(b, mx, my, (pw >> 1) - 2, (ph >> 1) - 2, skin);
    return;
  }

  let h = (2 + ((p.open * (hmax - 2)) / 100 | 0)) | 0;

  // ── 고양이 ω 입 (다물었을 때만) ────────────────────────────────────
  if (ch.mouthStyle === 1 && h <= 4) {
    const rise = ((p.smile * 4) / 100) | 0;
    const q = (w >> 2);
    drawLine(b, mx - 2 * q, my - rise, mx - q, my + 2, ink);
    drawLine(b, mx - q, my + 2, mx, my - 1, ink);
    drawLine(b, mx, my - 1, mx + q, my + 2, ink);
    drawLine(b, mx + q, my + 2, mx + 2 * q, my - rise, ink);
    return;
  }

  // ── 일반 입: 가운데가 두껍고 양끝으로 갈수록 얇아지는 곡선 ──────────
  const rise = ((p.smile * 5) / 100) | 0;    // 입꼬리를 올리거나(양수) 내린다
  const half = w >> 1;
  const hh0 = h >> 1;

  let topAtCenter = my;   // 송곳니를 붙일 위치를 기억해 둔다

  for (let i = -half; i <= half; i++) {
    const tq = ((i * 256) / half) | 0;        // -256 ~ 256
    const curve = ((tq * tq) / 256) | 0;      // 가운데 0, 양끝 256
    const yc = my - (((curve * rise) / 256) | 0);
    const hh = ((hh0 * (256 - curve)) / 256) | 0;

    if (h <= 3) {
      px(b, mx + i, yc, ink);
      if (h === 3) px(b, mx + i, yc + 1, ink);
    } else {
      vline(b, mx + i, yc - hh, yc + hh, ink);
      if (i === 0) topAtCenter = yc - hh;
    }
  }

  // ── 송곳니: 입 윗변을 검정 삼각형으로 파낸다 ───────────────────────
  if (ch.hasFang && h > 7) {
    const fh = 3;
    for (const side of [-1, 1]) {
      const fx = mx + side * (((half * 3) / 4) | 0);   // 입 가운데가 아니라 바깥쪽에 붙인다
      const tq = ((fx - mx) * 256 / half) | 0;
      const curve = ((tq * tq) / 256) | 0;
      const yc = my - (((curve * rise) / 256) | 0);
      const hh = ((hh0 * (256 - curve)) / 256) | 0;
      const top = yc - hh;
      for (let k = 0; k <= fh; k++) {
        const ww = 1 - ((k / fh) | 0);
        hline(b, fx - ww, fx + ww, top + k, skin);
      }
    }
  }

  // ── 혀 (메롱): expr 이 8일 때만 ────────────────────────────────────
  if (p.expr === 8 && h > 4) {
    const bot = my + hh0;
    fillEllipse(b, mx, bot + 2, 5, 4, ink);
    hline(b, mx - 6, mx + 6, bot - 1, skin);      // 입과 혀 사이 경계
    vline(b, mx, bot + 1, bot + 4, skin);         // 혀 가운데 홈
  }
  void topAtCenter;
}

// =====================================================================
//  얼굴 한 장 그리기
// =====================================================================

const _face = newBuf();   // 얼굴을 먼저 그려두는 임시 화면

/**
 * dst        : 결과를 담을 1024바이트 화면
 * ch         : characters.js 의 캐릭터 하나 (outline 이 이미 만들어져 있어야 한다)
 * p          : 위에서 설명한 파라미터 묶음
 */
export function renderFace(dst, ch, p) {
  const q = {
    eyeL: clampi(p.eyeL, 0, 100), eyeR: clampi(p.eyeR, 0, 100),
    open: clampi(p.open, 0, 100), smile: clampi(p.smile, -100, 100),
    brow: clampi(p.brow, -100, 100), wide: clampi(p.wide, 0, 100),
    pucker: clampi(p.pucker, 0, 100),
    hx: clampi(p.hx, -50, 50), hy: clampi(p.hy, -50, 50),
    hr: clampi(p.hr, -30, 30), expr: clampi(p.expr, 0, 9),
  };

  clearBuf(_face);
  _face.set(ch.outline);                 // ① 고정 윤곽

  drawEye(_face, ch.eyeLX, ch.eyeY, ch, q.eyeL, q);   // ② 눈
  drawEye(_face, ch.eyeRX, ch.eyeY, ch, q.eyeR, q);
  // ③ 눈썹은 눈보다 나중에 그린다.
  //    먼저 그리면 찡그렸을 때 눈 그림에 지워져 눈썹이 사라진다.
  drawBrow(_face, ch.eyeLX, ch, q, +1);
  drawBrow(_face, ch.eyeRX, ch, q, -1);
  drawMouth(_face, ch, q);                            // ④ 입 (+혀)

  // ⑤ 고개 방향을 얼굴 전체 이동/기울기로 반영
  const ox = ((q.hx * 10) / 50) | 0;     // 좌우 최대 ±10px
  const oy = ((q.hy * 6) / 50) | 0;      // 상하 최대 ±6px
  const tilt = ((q.hr * 25) / 30) | 0;   // 기울기 최대 ±25도

  clearBuf(dst);
  blitTransform(dst, _face, ox, oy, tilt);
}

// =====================================================================
//  캔버스에 확대해서 그리기 (웹 미리보기 전용 — 펌웨어에는 없다)
// =====================================================================

const _img = new Uint8ClampedArray(W * H * 4);

/**
 * buf 를 canvas 에 통째로 확대해 그린다.
 * 128x64 크기의 이미지로 만든 뒤 캔버스 크기만큼 늘리는데,
 * imageSmoothingEnabled=false 라서 픽셀이 뭉개지지 않고 네모로 확대된다.
 */
export function drawToCanvas(buf, canvas, onColor, offColor) {
  const [orR, orG, orB] = onColor;
  const [ofR, ofG, ofB] = offColor;
  let k = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const on = (buf[x + ((y >> 3) << 7)] >> (y & 7)) & 1;
      _img[k++] = on ? orR : ofR;
      _img[k++] = on ? orG : ofG;
      _img[k++] = on ? orB : ofB;
      _img[k++] = 255;
    }
  }
  const src = new ImageData(_img, W, H);
  if (!canvas._tmp) {
    canvas._tmp = document.createElement('canvas');
    canvas._tmp.width = W; canvas._tmp.height = H;
  }
  canvas._tmp.getContext('2d').putImageData(src, 0, 0);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(canvas._tmp, 0, 0, canvas.width, canvas.height);
}
