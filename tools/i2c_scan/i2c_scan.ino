/*
 * NU40 DK 보드 I2C 디바이스 스캐너
 * 이 스케치는 화면이 안 켜질 때 제일 먼저 굽는 스케치다.
 *
 * === 배선표 ===
 * OLED SDA = P0.26 (USER TERMINAL 25번)   SCL = P0.27 (26번)
 * OLED VCC = 3V3 (27번)                   GND = GND (24번)
 */

#include <Wire.h>

// 핀맵 배열 접근용 외부 선언
extern const uint32_t g_ADigitalPinMap[];

void setup() {
  // 시리얼 포트 시작, 최대 3초 대기
  uint32_t t0 = millis();
  Serial.begin(115200);
  while (!Serial && millis() - t0 < 3000) {}

  Serial.println(F("\n=== NU40 DK I2C 스캔 시작 ===\n"));

  // === 핀맵 출력 ===
  Serial.println(F("--- 보드 핀 매핑 (총 48개) ---"));
  for (int i = 0; i < PINS_COUNT; i++) {
    uint32_t pin_val = g_ADigitalPinMap[i];

    // 포트와 비트 계산
    char port = 'P';
    uint8_t port_num = 0;
    uint8_t pin_num = pin_val & 0x1F;  // 하위 5비트 = 핀 번호
    if (pin_val >= 32) {
      port_num = 1;
    } else {
      port_num = 0;
    }

    // 한 줄에 4개씩 묶어 출력
    if (i % 4 == 0 && i != 0) {
      Serial.println();
    }
    if (i % 4 == 0) {
      Serial.print(F("  "));
    }

    Serial.print(F("아두이노 "));
    Serial.print(i);
    Serial.print(F(" -> P"));
    Serial.print(port_num);
    Serial.print(F("."));
    Serial.print(pin_num);
    Serial.print(F("  |  "));
  }
  Serial.println(F("\n"));

  // === SDA / SCL 정보 출력 ===
  Serial.print(F("PIN_WIRE_SDA = "));
  Serial.print(PIN_WIRE_SDA);
  Serial.print(F(" (P0."));
  Serial.print(g_ADigitalPinMap[PIN_WIRE_SDA]);
  Serial.println(F(")"));

  Serial.print(F("PIN_WIRE_SCL = "));
  Serial.print(PIN_WIRE_SCL);
  Serial.print(F(" (P0."));
  Serial.print(g_ADigitalPinMap[PIN_WIRE_SCL]);
  Serial.println(F(")"));

  Serial.println();

  // Wire 초기화
  Wire.begin();

  Serial.println(F("--- I2C 스캔 시작 (1~126) ---\n"));
}

void loop() {
  int found_count = 0;

  // 1~126 주소 스캔
  for (uint8_t addr = 1; addr < 127; addr++) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0) {
      Serial.print(F("0x"));
      if (addr < 0x10) Serial.print(F("0"));
      Serial.print(addr, HEX);
      Serial.println(F(" 에서 응답"));
      found_count++;
    }
  }

  // 결과 출력
  Serial.println();
  if (found_count == 0) {
    Serial.println(F("아무것도 못 찾음 — SDA/SCL/3V3/GND 4가닥을 다시 확인하세요."));
  } else {
    Serial.print(found_count);
    Serial.println(F("개 디바이스를 찾았습니다."));
  }

  Serial.println(F("\n안내: OLED는 보통 0x3C 이고, 0x3D 로 잡히면 펌웨어의 주소 상수를 0x3D 로 바꾸세요."));
  Serial.println(F("3초 후 다시 스캔합니다...\n"));

  delay(3000);
}
