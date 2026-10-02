// =====================================================================
//  missions.js — "지금 이 표정을 따라해봐" 미션 정의와 판정
// =====================================================================
//
//  각 미션은
//    · memoji : /web/memoji/ 안의 참조 이미지 파일 이름 (사용자가 직접 채운다)
//    · emoji  : 그 파일이 없을 때 대신 보여줄 이모지
//  둘 다 갖고 있다. **이미지가 하나도 없어도 프로그램은 완전히 정상 동작한다.**
//  미모지는 장식이지 의존성이 아니다.
//
//  score(p) 는 "지금 표정이 목표와 얼마나 맞는지"를 0~1 로 돌려준다.
//  p 는 face.js 가 보정·스무딩을 마친 0~1 값 묶음이다.
//    eyeL eyeR wide open smile frown pucker browUp browDown
//
//  ⚠ MediaPipe 로는 인식할 수 없는 것이 있다. 억지로 하려 하지 마라.
//    · tongueOut (혀) : 목록에 아예 없다. 그래서 "메롱"은 '입 벌리고 눈 감기'로 판정한다.
//                       대신 캐릭터는 혀를 그려준다 — 인식이 아니라 연출이다.
//    · cheekPuff (볼 부풀리기) : 목록엔 있지만 값이 늘 0에 가까워 쓸 수 없다.
// =====================================================================

const cl = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const avg = (...xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** 캐릭터 미리보기에 쓸 표정 값 (보드로 보내는 것과 같은 정수 단위) */
const pose = (o) => Object.assign(
  { eyeL: 0, eyeR: 0, open: 0, smile: 0, brow: 0, wide: 0, pucker: 0, hx: 0, hy: 0, hr: 0, expr: 0 }, o);

export const MISSIONS = [
  {
    id: 1, name: 'Neutral', hint: 'Relax and hold still',
    memoji: '01_neutral.png', emoji: '😐', holdMs: 500,
    pose: pose({}),
    score(p) {
      // 모든 항목이 작아야 한다. 보정이 잘 됐는지 확인하는 미션이기도 하다.
      const m = Math.max(p.eyeL, p.eyeR, p.open, p.smile, p.frown, p.pucker, p.browUp, p.browDown);
      return cl(1 - Math.max(0, m - 0.10) / 0.45);
    },
  },
  {
    id: 2, name: 'Big smile', hint: 'Pull the corners of your mouth way up',
    memoji: '02_smile.png', emoji: '😄', holdMs: 500,
    pose: pose({ smile: 80, open: 25, eyeL: 20, eyeR: 20 }),
    score(p) { return cl(p.smile / 0.50); },
  },
  {
    id: 3, name: 'Surprised', hint: 'Open your mouth and raise your eyebrows',
    memoji: '03_surprise.png', emoji: '😮', holdMs: 500,
    pose: pose({ open: 75, brow: 85, wide: 80 }),
    score(p) { return avg(cl(p.open / 0.42), cl(p.browUp / 0.32)); },
  },
  {
    id: 4, name: 'Wink', hint: 'Close just one eye (the hardest one — press → to skip)',
    memoji: '04_wink.png', emoji: '😉', holdMs: 500, skippable: true,
    pose: pose({ eyeL: 100, eyeR: 0, smile: 55 }),
    score(p) {
      // 한쪽은 감고 반대쪽은 떠야 한다. 왼쪽/오른쪽 둘 다 계산해서 더 잘 맞는 쪽을 쓴다.
      const one = (a, b) => avg(cl(a / 0.50), b <= 0.50 ? 1 : cl((0.75 - b) / 0.25));
      return Math.max(one(p.eyeL, p.eyeR), one(p.eyeR, p.eyeL));
    },
  },
  {
    id: 5, name: 'Frown', hint: 'Pull your eyebrows down hard and scowl',
    memoji: '05_angry.png', emoji: '😣', holdMs: 500,
    pose: pose({ brow: -90, smile: -45, eyeL: 30, eyeR: 30 }),
    // 눈썹 내리기(browDown)는 사람에 따라 값이 잘 안 올라간다.
    // 나누는 값이 작을수록 쉬워진다.
    score(p) { return cl(p.browDown / 0.25); },
  },
  {
    // 읽는 값이 mouthPucker(입을 오므려 내미는 모양)라서 '뽀뽀'가 맞다.
    // 뾰로통(시무룩)은 이것과 다른 표정이라 이름을 바꿨다.
    id: 6, name: 'Kiss', hint: 'Pucker your lips and push them out',
    memoji: '06_kiss.png', emoji: '😗', holdMs: 500,
    pose: pose({ pucker: 90 }),
    score(p) {
      return avg(cl(p.pucker / 0.42), p.smile <= 0.45 ? 1 : cl((0.65 - p.smile) / 0.20));
    },
  },
  {
    id: 7, name: 'Sad', hint: 'Raise the inner ends of your eyebrows — just don\'t smile',
    memoji: '07_sad.png', emoji: '🥺', holdMs: 500,
    pose: pose({ smile: -75, brow: 60, eyeL: 25, eyeR: 25 }),
    /*
      슬픈 표정의 눈썹은 '바깥쪽은 내려가고 안쪽만 올라가는' 팔자(∧) 모양이다.
      그래서 안쪽 눈썹(browInner) 하나만 본다.
      browUp 처럼 안팎을 평균 내면 안쪽이 올라가도 바깥쪽에 희석돼서 값이 안 찬다.
      (실측: 슬픈 표정을 지었을 때 browInner 0.56 인데 평균낸 browUp 은 0.42 까지밖에 안 올랐다)

      입꼬리 내리기(frown)는 조건에서 뺐다. 실측값이 0.015 — 아무리 내려도 값이 안 나온다.
      대신 '웃고 있지만 않으면' 인정한다.
    */
    score(p) {
      const brow = cl(p.browInner / 0.32);
      const mouth = Math.max(
        cl(p.frown / 0.15),                                    // 내려가면 만점 (되는 사람만)
        p.smile <= 0.15 ? 1 : cl((0.35 - p.smile) / 0.20)      // 일자면 인정, 웃으면 감점
      );
      // 눈썹만으로는 통과선(0.65)에 못 닿게 한다.
      // 안 그러면 활짝 웃으면서 눈썹만 올려도 '슬픔'으로 통과해버린다.
      return brow * 0.60 + mouth * 0.40;
    },
  },
  {
    id: 8, name: 'Tongue out', hint: 'Open your mouth and close both eyes (the character sticks its tongue out)',
    memoji: '08_tongue.png', emoji: '😝', holdMs: 500,
    pose: pose({ open: 65, eyeL: 95, eyeR: 95, smile: 45, expr: 8 }),
    score(p) {
      return avg(cl(p.open / 0.34), cl(Math.min(p.eyeL, p.eyeR) / 0.55));
    },
  },
  {
    id: 9, name: 'Sleep', hint: 'Shut both eyes tight and hold for 1 second',
    memoji: '09_sleep.png', emoji: '😴', holdMs: 1000,
    pose: pose({ eyeL: 100, eyeR: 100, open: 18, smile: 15 }),
    score(p) { return cl(Math.min(p.eyeL, p.eyeR) / 0.80); },
  },
];

// 통과선. 낮출수록 쉬워진다. 0.5 정도까지 낮춰도 잘 돌아간다.
export const PASS_SCORE = 0.65;   // 일치도 65% 이상을

// =====================================================================
//  진행 관리 — 몇 번째 미션인지, 얼마나 유지했는지, 총 몇 초 걸렸는지
// =====================================================================

export class MissionRunner {
  constructor() { this.reset(); }

  reset() {
    this.index = 0;
    this.holdStart = 0;
    this.score = 0;
    this.startedAt = performance.now();
    this.finishedAt = 0;
    this.cleared = [];
    this.justCleared = false;
  }

  get done() { return this.index >= MISSIONS.length; }
  get current() { return this.done ? null : MISSIONS[this.index]; }

  /** 지금까지 걸린 시간(초, 소수 1자리) */
  get elapsed() {
    const end = this.finishedAt || performance.now();
    return Math.round((end - this.startedAt) / 100) / 10;
  }

  /** 유지 진행률 0~1 (게이지 옆의 '거의 다 됐다' 표시용) */
  get holdRatio() {
    if (!this.holdStart || !this.current) return 0;
    return cl((performance.now() - this.holdStart) / this.current.holdMs);
  }

  /** 매 프레임 호출. p 는 face.js 의 0~1 파라미터 */
  update(p) {
    this.justCleared = false;
    const m = this.current;
    if (!m) return;

    this.score = m.score(p);

    if (this.score >= PASS_SCORE) {
      if (!this.holdStart) this.holdStart = performance.now();
      if (performance.now() - this.holdStart >= m.holdMs) this._clear();
    } else {
      this.holdStart = 0;
    }
  }

  _clear() {
    this.cleared.push({ id: this.current.id, name: this.current.name, at: this.elapsed });
    this.justCleared = true;
    this.next();
  }

  /** 다음 미션으로 (→ 키, 스페이스바로 건너뛸 때도 이걸 쓴다) */
  next() {
    this.index++;
    this.holdStart = 0;
    this.score = 0;
    if (this.done) this.finishedAt = performance.now();
  }

  /** 이전 미션으로 (← 키). 첫 미션에서는 아무 일도 안 한다 */
  prev() {
    if (this.index === 0) return;
    this.index--;
    this.holdStart = 0;
    this.score = 0;
    this.finishedAt = 0;
  }
}

// =====================================================================
//  미모지 참조 이미지 불러오기
// =====================================================================
//
//  파일이 없어도 예외를 던지지 않는다. 조용히 이모지로 넘어간다.
//  (`/web/memoji/` 는 각자 자기 미모지로 채우는 폴더다. 깃허브에 올리지 않는다)
// =====================================================================

/**
 * 미션마다 memoji PNG 가 실제로 있는지 확인한다.
 * @returns {Promise<{found:number, total:number}>}
 */
export function probeMemoji(baseDir = 'memoji/') {
  const jobs = MISSIONS.map((m) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { m.memojiUrl = baseDir + m.memoji; resolve(true); };
    img.onerror = () => { m.memojiUrl = null; resolve(false); };   // 없으면 그냥 없는 것
    img.src = baseDir + m.memoji;
  }));
  return Promise.all(jobs).then((rs) => ({
    found: rs.filter(Boolean).length, total: MISSIONS.length,
  }));
}
