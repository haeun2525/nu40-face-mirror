// =====================================================================
//  face.js — 웹캠으로 얼굴 표정을 읽어 숫자로 바꾸는 부분
// =====================================================================
//
//  하는 일
//    1. MediaPipe Face Landmarker 를 켠다 (구글이 만든 얼굴 인식 도구)
//    2. 매 프레임 얼굴을 읽어 "블렌드셰이프" 52개와 고개 회전 행렬을 받는다
//         · 블렌드셰이프 : "입이 얼마나 벌어졌나"처럼 표정 하나하나를 0~1 로 나타낸 값
//         · 회전 행렬     : 고개가 어느 방향을 보는지를 숫자 16개로 적어 둔 것
//    3. 사람마다 눈·입 크기가 다르니 기준선(무표정)을 재서 0~1 로 다시 맞춘다 (보정)
//    4. 값이 덜덜 떨리지 않게 부드럽게 만든다 (스무딩)
//    5. 거울 모드를 한꺼번에 처리한다
//
//  웹캠 영상은 이 브라우저 밖으로 절대 나가지 않는다. 어디로도 업로드하지 않는다.
// =====================================================================

import { FilesetResolver, FaceLandmarker }
  from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.0.1/vision_bundle.mjs";

// JS 번들과 WASM 은 반드시 같은 버전이어야 한다.
// 버전을 안 적으면 서로 다른 버전이 섞여 WebAssembly LinkError 가 난다.
const MP_VERSION = "1.0.1";
const WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task";

// ── 고개 방향 부호 ────────────────────────────────────────────────────
// 카메라와 좌표계 사정으로 고개 방향이 반대로 나올 수 있다.
// "고개를 돌렸는데 캐릭터가 반대로 간다" 싶으면 해당 값을 -1 ↔ 1 로 바꾸면 된다.
export const HEAD_SIGN = { yaw: 1, pitch: -1, roll: -1 };

// ── 스무딩 계수 (지수이동평균) ────────────────────────────────────────
// 공식:  결과 = α × 새값 + (1 - α) × 이전값     (α 가 클수록 민감하게 반응)
// 항목마다 다르게 잡는 게 핵심이다. 하나로 통일하면 깜빡임이 뭉개지거나 고개가 떨린다.
const ALPHA = {
  eye: 0.75,    // 눈 깜빡임 — 빠르게. 뭉개면 깜빡임 자체가 사라진다
  mouth: 0.5,   // 입 · 눈썹
  head: 0.3,    // 고개 회전 — 떨림이 가장 거슬리는 항목
};

const CALIB_MS = 2000;   // 무표정 보정 시간

// ── 불감대(dead zone) ────────────────────────────────────────────────
//  보정으로 기준선을 빼도, 값은 0 근처에서 계속 조금씩 흔들린다.
//  그런데 입은 그 작은 값에도 바로 벌어지기 시작해서
//  "가만히 있는데 캐릭터가 입을 벌리고 있는" 것처럼 보인다.
//  (특히 입술이 두꺼우면 MediaPipe 가 jawOpen 을 늘 조금 높게 잡는다)
//
//  그래서 항목마다 "이 정도 값은 그냥 0으로 본다"는 문턱을 둔다.
//  숫자를 키우면 더 크게 움직여야 반응하고, 줄이면 더 예민해진다.
//  0 이면 불감대 없이 그대로 쓴다.
const DEADZONE = {
  open: 0.20,     // ← 입 벌림. 가만히 있는데 입이 벌어지면 이 값을 키워라
  eyeL: 0, eyeR: 0, wide: 0,
  smile: 0, frown: 0, pucker: 0,
  browUp: 0, browDown: 0, browInner: 0, browOuter: 0,
};

/** 결과 파라미터의 초기값(전부 무표정) */
function neutralParams() {
  return {
    eyeL: 0, eyeR: 0, wide: 0, open: 0,
    smile: 0, frown: 0, pucker: 0,
    browUp: 0, browDown: 0, browInner: 0, browOuter: 0,
    yaw: 0, pitch: 0, roll: 0,
  };
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export class FaceTracker {
  /**
   * video   : <video> 엘리먼트
   * onLog   : 한국어 안내 한 줄을 화면에 띄우는 함수 (msg, isError)
   */
  constructor(video, onLog) {
    this.video = video;
    this.log = onLog || (() => { });
    this.landmarker = null;
    this.ready = false;

    this.mirror = true;              // 거울 모드가 기본
    this.lastVideoTime = -1;

    this.params = neutralParams();   // 부드럽게 만든 최종 결과 (0~1)
    this.rawParams = neutralParams();
    this.hasFace = false;
    this.lastSeen = 0;

    this.baseline = null;            // 보정 기준선
    this.calibUntil = 0;
    this.calibSum = null;
    this.calibCount = 0;

    this.matrixChecked = false;
    this.landmarks = null;
  }

  get calibrating() { return performance.now() < this.calibUntil; }

  // ── 준비 ────────────────────────────────────────────────────────────

  async init() {
    this.log('Downloading the face tracker… (takes a few seconds the first time)');
    const fileset = await FilesetResolver.forVisionTasks(WASM_URL);

    let delegate = 'GPU';
    try {
      this.landmarker = await this._create(fileset, 'GPU');
    } catch (e) {
      // GPU 가속이 안 되는 환경이면 조용히 CPU 로 내려간다
      console.log('[NU40] GPU delegate failed → falling back to CPU:', e && e.message);
      delegate = 'CPU';
      this.landmarker = await this._create(fileset, 'CPU');
    }
    this.ready = true;
    this.log(`Face tracker ready (using ${delegate})`);
  }

  _create(fileset, delegate) {
    return FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
  }

  async startCamera() {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480, facingMode: 'user' }, audio: false,
    });
    this.video.srcObject = stream;
    await this.video.play();
  }

  // ── 보정 ────────────────────────────────────────────────────────────

  startCalibration() {
    this.calibUntil = performance.now() + CALIB_MS;
    this.calibSum = {};
    this.calibCount = 0;
    this.log('Hold a neutral face for 2 seconds — measuring your baseline');
  }

  /**
   * 보정값으로 0~1 로 다시 맞춘다.
   * 0으로 나누는 것과 음수를 반드시 막아야 한다. (안 막으면 값이 튄다)
   */
  _norm(v, key) {
    const base = (this.baseline && this.baseline[key]) || 0;
    const n = clamp01((v - base) / Math.max(0.15, 1 - base));

    // 문턱 아래는 0으로 깎고, 남은 구간을 다시 0~1 로 펴 준다.
    // (그냥 빼기만 하면 최대값이 1에 못 미쳐서 미션이 안 깨진다)
    const dz = DEADZONE[key] || 0;
    if (dz <= 0) return n;
    return clamp01((n - dz) / (1 - dz));
  }

  // ── 매 프레임 호출 ──────────────────────────────────────────────────

  /**
   * 반환값 없음. 결과는 this.params / this.hasFace 에 담긴다.
   * 브라우저 화면 갱신(requestAnimationFrame)마다 한 번씩 부르면 된다.
   */
  update() {
    if (!this.ready || this.video.readyState < 2) return;

    // 같은 영상 프레임을 두 번 넣으면 예외가 난다. 프레임이 바뀌었을 때만 넣는다.
    if (this.video.currentTime === this.lastVideoTime) {
      this._decayIfLost();
      return;
    }
    this.lastVideoTime = this.video.currentTime;

    let res;
    try {
      // 타임스탬프는 반드시 계속 커져야 한다 → performance.now() 사용
      res = this.landmarker.detectForVideo(this.video, performance.now());
    } catch (e) {
      console.log('[NU40] Skipped a frame:', e && e.message);
      return;
    }

    const bs = res.faceBlendshapes && res.faceBlendshapes[0];
    if (!bs) { this.hasFace = false; this._decayIfLost(); return; }

    this.hasFace = true;
    this.lastSeen = performance.now();
    // 얼굴 위에 점을 찍어 보여주기 위해 좌표도 들고 있는다 (화면 표시용)
    this.landmarks = (res.faceLandmarks && res.faceLandmarks[0]) || null;

    // 블렌드셰이프를 이름으로 찾기 쉽게 객체로 바꾼다
    const b = {};
    for (const c of bs.categories) b[c.categoryName] = c.score;

    // ── 거울 모드: 좌우가 바뀌는 항목을 "한꺼번에" 맞바꾼다 ──────────
    // MediaPipe 의 Left/Right 는 본인 기준이라, 거울 화면에서는
    // 본인의 왼눈이 화면 오른쪽에 온다. hx 만 뒤집으면 윙크가 반대쪽에서 난다.
    const M = this.mirror;
    const sw = (L, R) => (M ? [b[R] || 0, b[L] || 0] : [b[L] || 0, b[R] || 0]);
    const [blinkL, blinkR] = sw('eyeBlinkLeft', 'eyeBlinkRight');
    const [wideL, wideR] = sw('eyeWideLeft', 'eyeWideRight');
    const [smileL, smileR] = sw('mouthSmileLeft', 'mouthSmileRight');
    const [frownL, frownR] = sw('mouthFrownLeft', 'mouthFrownRight');
    const [browOutL, browOutR] = sw('browOuterUpLeft', 'browOuterUpRight');
    const [browDnL, browDnR] = sw('browDownLeft', 'browDownRight');

    const raw = {
      eyeL: blinkL,
      eyeR: blinkR,
      wide: (wideL + wideR) / 2,
      open: b['jawOpen'] || 0,
      smile: (smileL + smileR) / 2,
      frown: (frownL + frownR) / 2,
      pucker: b['mouthPucker'] || 0,
      browUp: ((b['browInnerUp'] || 0) + browOutL + browOutR) / 3,
      browDown: (browDnL + browDnR) / 2,

      // 안쪽 눈썹과 바깥쪽 눈썹을 따로 둔다.
      //   슬픈 표정의 눈썹은 '바깥쪽은 내려가고 안쪽만 올라가는' 팔자(∧) 모양이다.
      //   셋을 평균 내버리면 안쪽이 올라가도 바깥쪽에 희석돼서 값이 안 찬다.
      //   놀람은 반대로 안팎이 같이 올라가므로 browUp(평균) 쪽이 맞다.
      browInner: b['browInnerUp'] || 0,
      browOuter: (browOutL + browOutR) / 2,
    };

    // ── 고개 회전 행렬 읽기 ────────────────────────────────────────
    const head = this._readHead(res);

    // ── 보정 중이면 값을 모으기만 한다 ─────────────────────────────
    if (this.calibrating) {
      for (const k in raw) this.calibSum[k] = (this.calibSum[k] || 0) + raw[k];
      this.calibCount++;
      return;
    }
    if (this.calibSum && this.calibCount > 0) {
      this.baseline = {};
      for (const k in this.calibSum) this.baseline[k] = this.calibSum[k] / this.calibCount;
      this.calibSum = null;
      this.log('Calibration done — now make some faces');
    }

    // ── 보정값으로 0~1 재정규화 ────────────────────────────────────
    const n = {};
    for (const k in raw) n[k] = this._norm(raw[k], k);
    this.rawParams = Object.assign({}, n, head);

    // ── 스무딩 (항목마다 계수가 다르다) ────────────────────────────
    const p = this.params;
    const ema = (key, val, a) => { p[key] = a * val + (1 - a) * p[key]; };
    ema('eyeL', n.eyeL, ALPHA.eye);
    ema('eyeR', n.eyeR, ALPHA.eye);
    ema('wide', n.wide, ALPHA.eye);
    ema('open', n.open, ALPHA.mouth);
    ema('smile', n.smile, ALPHA.mouth);
    ema('frown', n.frown, ALPHA.mouth);
    ema('pucker', n.pucker, ALPHA.mouth);
    ema('browUp', n.browUp, ALPHA.mouth);
    ema('browDown', n.browDown, ALPHA.mouth);
    ema('browInner', n.browInner, ALPHA.mouth);
    ema('browOuter', n.browOuter, ALPHA.mouth);
    ema('yaw', head.yaw, ALPHA.head);
    ema('pitch', head.pitch, ALPHA.head);
    ema('roll', head.roll, ALPHA.head);
  }

  /**
   * 고개 회전 행렬 → 좌우(yaw) / 끄덕임(pitch) / 갸웃(roll) 각도(도)
   *
   * ⚠ facialTransformationMatrixes[0] 은 4x4 배열이 아니라
   *   { rows, columns, data:number[16] } 객체이고, data 는 **열 우선**이다.
   *   행 우선으로 읽으면 전치행렬이 되어 yaw 와 pitch 가 뒤바뀌고 부호가 반대가 된다.
   */
  _readHead(res) {
    const mt = res.facialTransformationMatrixes && res.facialTransformationMatrixes[0];
    if (!mt) return { yaw: 0, pitch: 0, roll: 0 };
    const m = mt.data;
    const R = (row, col) => m[col * 4 + row];     // ← 이 순서를 지켜야 한다

    // 시작할 때 한 번만, 읽는 순서가 맞는지 검사해 콘솔에 남긴다.
    // 마지막 열이 (0,0,0,1) 이어야 정상이다.
    if (!this.matrixChecked) {
      this.matrixChecked = true;
      const ok = Math.abs(m[3]) < 0.01 && Math.abs(m[7]) < 0.01
        && Math.abs(m[11]) < 0.01 && Math.abs(m[15] - 1) < 0.01;
      console.log(`[NU40] Column-major matrix check: m[3]=${m[3].toFixed(3)} m[7]=${m[7].toFixed(3)} `
        + `m[11]=${m[11].toFixed(3)} m[15]=${m[15].toFixed(3)} → ${ok ? 'OK' : 'BAD (check the read order)'}`);
      if (!ok) this.log('The head rotation matrix looks wrong — check the console log', true);
    }

    const deg = 180 / Math.PI;
    const yaw = Math.atan2(-R(2, 0), Math.hypot(R(2, 1), R(2, 2))) * deg;
    const pitch = Math.atan2(R(2, 1), R(2, 2)) * deg;
    const roll = Math.atan2(R(1, 0), R(0, 0)) * deg;

    return {
      // 거울 모드에서는 좌우가 뒤집히므로 yaw 의 부호도 함께 뒤집는다
      yaw: yaw * HEAD_SIGN.yaw * (this.mirror ? -1 : 1),
      pitch: pitch * HEAD_SIGN.pitch,
      roll: roll * HEAD_SIGN.roll * (this.mirror ? -1 : 1),
    };
  }

  /**
   * 얼굴이 사라졌을 때: 2초 동안은 마지막 표정을 유지하다가
   * 그 뒤로는 천천히 무표정으로 돌아간다. 아무것도 죽지 않는다.
   */
  _decayIfLost() {
    if (this.hasFace) return;
    if (performance.now() - this.lastSeen < 2000) return;
    const p = this.params;
    for (const k in p) p[k] = p[k] * 0.92;
  }
}

// =====================================================================
//  0~1 파라미터 → 보드로 보낼 정수 묶음
// =====================================================================
//
//  보드는 소수를 안 쓴다. 여기서 정수로 바꿔 보낸다.
//    smile : 미소(양수)와 처진 입(frown, 음수)을 하나의 -100~100 값으로 합친다
//    brow  : 올림(양수)과 찡그림(browDown, 음수)을 하나의 -100~100 값으로 합친다
// =====================================================================

const r100 = (v) => Math.round(v * 100);
const clampi = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v) | 0;

export function toBoardParams(p, expr) {
  return {
    eyeL: clampi(r100(p.eyeL), 0, 100),
    eyeR: clampi(r100(p.eyeR), 0, 100),
    open: clampi(r100(p.open), 0, 100),
    smile: clampi(r100(p.smile) - r100(p.frown), -100, 100),
    brow: clampi(r100(p.browUp) - r100(p.browDown), -100, 100),
    wide: clampi(r100(p.wide), 0, 100),
    pucker: clampi(r100(p.pucker), 0, 100),
    // 고개: yaw ±45도 → ±50, pitch ±30도 → ±50, roll 은 도 단위 그대로 ±30
    hx: clampi(Math.round(p.yaw * 50 / 45), -50, 50),
    hy: clampi(Math.round(p.pitch * 50 / 30), -50, 50),
    hr: clampi(Math.round(p.roll), -30, 30),
    expr: clampi(expr || 0, 0, 9),
  };
}
