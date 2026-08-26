// =====================================================================
//  export.js — characters.js 를 펌웨어용 characters.h 로 바꿔주는 변환기
// =====================================================================
//
//  캐릭터 정의는 characters.js 한 군데에만 있다.
//  같은 그림을 펌웨어 쪽에 손으로 옮겨 적으면 반드시 어긋난다.
//  그래서 웹페이지의 "characters.h 내보내기" 버튼이 이 파일을 써서
//  펌웨어에 그대로 붙여넣을 수 있는 헤더 파일을 만들어 준다.
//
//  쓰는 법
//    1. characters.js 를 고치고 새로고침 → 미리보기로 확인
//    2. "characters.h 내보내기" 버튼 클릭 → characters.h 가 다운로드됨
//    3. 그 파일을 firmware/nu40_face/characters.h 에 덮어쓰기
//    4. 아두이노 IDE 에서 다시 업로드
// =====================================================================

import { CHARACTERS } from './characters.js';

/** 1024바이트 화면 데이터를 C 배열 글자로 바꾼다 (한 줄에 16개씩) */
function bytesToC(buf) {
  const out = [];
  for (let i = 0; i < buf.length; i += 16) {
    const row = [];
    for (let j = 0; j < 16 && i + j < buf.length; j++) {
      row.push('0x' + buf[i + j].toString(16).padStart(2, '0'));
    }
    out.push('  ' + row.join(', ') + ',');
  }
  return out.join('\n');
}

/** characters.h 파일 내용을 통째로 만든다 */
export function buildHeader() {
  const L = [];
  L.push('// =====================================================================');
  L.push('//  characters.h — 웹페이지가 자동으로 만든 파일');
  L.push('// =====================================================================');
  L.push('//');
  L.push('//  ⚠ 이 파일을 손으로 고치지 마세요. 고쳐도 다음 내보내기 때 덮어써집니다.');
  L.push('//  캐릭터를 바꾸려면 web/characters.js 를 고치고');
  L.push('//  웹페이지에서 "characters.h 내보내기" 버튼을 다시 누르세요.');
  L.push('//');
  L.push('//  outline = 표정과 상관없이 고정된 실루엣 (128x64, 1바이트가 세로 8픽셀)');
  L.push('//  눈 · 입 · 눈썹은 여기 없다. render.h 가 매 프레임 계산해서 그린다.');
  L.push('// =====================================================================');
  L.push('');
  L.push('#pragma once');
  L.push('#include <Arduino.h>');
  L.push('');
  L.push('struct Character {');
  L.push('  const char*    name;        // 화면에 뜨는 이름 (보드에 한글 폰트가 없어 영문)');
  L.push('  const uint8_t* outline;     // 고정 실루엣 1024바이트');
  L.push('  bool    filled;             // true=얼굴을 꽉 채우고 눈·입을 검정으로 파낸다');
  L.push('  int8_t  eyeLX, eyeRX, eyeY; // 두 눈의 중심 좌표');
  L.push('  uint8_t eyeW, eyeH;         // 눈 크기(지름)');
  L.push('  uint8_t eyeStyle;           // 0=동그란 눈 1=고양이(세로 슬릿) 2=외계인(대형 테두리)');
  L.push('  int8_t  mouthX, mouthY;     // 입 중심 좌표');
  L.push('  uint8_t mouthW;             // 입 폭');
  L.push('  uint8_t mouthHMax;          // 입을 최대로 벌렸을 때 높이');
  L.push('  uint8_t mouthStyle;         // 0=일반 곡선 1=고양이 ω 2=가는 가로선');
  L.push('  bool    hasFang;            // 송곳니를 그릴지');
  L.push('  bool    hasBrow;            // 눈썹을 그릴지');
  L.push('};');
  L.push('');

  for (const ch of CHARACTERS) {
    L.push(`// ── ${ch.label} (${ch.name}) 윤곽 ─────────────────────────────`);
    L.push(`static const uint8_t OUTLINE_${ch.name}[1024] = {`);
    L.push(bytesToC(ch.outline));
    L.push('};');
    L.push('');
  }

  L.push('static const Character CHARACTERS[] = {');
  for (const ch of CHARACTERS) {
    L.push(`  { "${ch.name}", OUTLINE_${ch.name}, ${ch.filled},`);
    L.push(`    ${ch.eyeLX}, ${ch.eyeRX}, ${ch.eyeY}, ${ch.eyeW}, ${ch.eyeH}, ${ch.eyeStyle},`);
    L.push(`    ${ch.mouthX}, ${ch.mouthY}, ${ch.mouthW}, ${ch.mouthHMax}, ${ch.mouthStyle},`);
    L.push(`    ${ch.hasFang}, ${ch.hasBrow} },   // ${ch.label}`);
  }
  L.push('};');
  L.push('');
  L.push(`static const uint8_t CHARACTER_COUNT = ${CHARACTERS.length};`);
  L.push('');
  return L.join('\n');
}

/** 만든 내용을 characters.h 파일로 내려받게 한다 */
export function downloadHeader() {
  const text = buildHeader();
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'characters.h';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return text.length;
}
