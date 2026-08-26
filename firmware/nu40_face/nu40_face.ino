/*
  NU40 DK — "표정 따라하는 픽셀 캐릭터"
  ====================================

  맥이 웹캠으로 읽은 표정을 '숫자'로 보내주면, 이 보드가 그 숫자로 얼굴을 조립해 그린다.
  완성된 그림을 받는 게 아니라 숫자를 받는다는 게 핵심이다. 그래야 반응이 빠르다.

  용어 (처음 보는 말만)
    - I2C     : 선 2가닥(SDA/SCL)으로 화면 같은 부품과 대화하는 통신 방식.
    - 블렌드셰이프 : "입이 얼마나 벌어졌나" 같은 표정 하나하나를 0~1로 적은 값. 계산은 맥이 한다.
    - 디바운스 : 버튼을 한 번 눌러도 전기적으로 여러 번 눌린 걸로 읽히는 걸 막는 것.

  배선 (NU40-B-Dev02 USER TERMINAL)
    OLED SDA = P0.26 (25번)   OLED SCL = P0.27 (26번)
    OLED VCC = 3V3   (27번)   OLED GND = GND   (24번)
    버튼 S1~S4 = P0.11 / P0.12 / P0.24 / P0.25   (눌리면 LOW)
    LED  1~4   = P0.13 / P0.14 / P0.15 / P0.16

  버튼
    S1 고양이   S2 강아지   S3 외계인   S4 모드 순환(추적 → 데모 → 고정)

  LED
    1~3 : 지금 캐릭터 (하나만 켜짐)
    4   : 맥이 얼굴 값을 보내오는 중이면 켜짐
    ※ 촬영용이라 깜빡이지 않는다. 항상 켜져 있거나 꺼져 있다.
*/

#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

#include "characters.h"
#include "render.h"

// ---------------------------------------------------------------- 핀

// NU40DK 보드 패키지의 variant.h 에 PIN_WIRE_SDA=26, PIN_WIRE_SCL=27 로 이미 잡혀 있고
// g_ADigitalPinMap[] 이 항등 매핑(아두이노 26 = P0.26)이라 이 값이 곧 P0.26/P0.27 이다.
// (tools/i2c_scan 을 구우면 이 매핑을 직접 눈으로 확인할 수 있다. 추측하지 말 것)
static const uint8_t PIN_OLED_SDA = PIN_WIRE_SDA;   // = 26 (P0.26)
static const uint8_t PIN_OLED_SCL = PIN_WIRE_SCL;   // = 27 (P0.27)

static const uint8_t BUTTON_PINS[4] = { 11, 12, 24, 25 };   // P0.11 / P0.12 / P0.24 / P0.25
static const uint8_t LED_PINS[4]    = { 13, 14, 15, 16 };   // P0.13 / P0.14 / P0.15 / P0.16

static const uint8_t OLED_ADDR_MAIN = 0x3C;   // 세로 64픽셀 패널의 실제 주소는 보통 이쪽
static const uint8_t OLED_ADDR_ALT  = 0x3D;   // 여기로 잡히는 물건도 있다

// ---------------------------------------------------------------- 화면

/*
  ⚠ I2C 400kHz 는 Wire.setClock() 이 아니라 '생성자'로 지정해야 한다.
     Adafruit_SSD1306 은 화면에 뭘 보낼 때마다 생성자에 저장해 둔 클럭 값으로 되돌린다.
     setup() 에서 Wire.setClock(400000) 을 불러봐야 첫 display() 에서 덮어써진다.

     5번째 인자 = 전송 중 클럭, 6번째 = 전송 후 되돌릴 클럭.

     400kHz 가 이 칩의 상한이다. 800000 을 넣어도 조용히 400kHz 가 된다.
     100kHz 면 화면 한 장에 92ms(약 10fps)라 뚝뚝 끊긴다. 400kHz 면 23ms(약 43fps).
     그리는 시간까지 감안해 목표는 25fps 로 잡았다.
*/
Adafruit_SSD1306 display(128, 64, &Wire, -1, 400000, 400000);
static uint8_t oledAddr = OLED_ADDR_MAIN;

// ---------------------------------------------------------------- 상태

static const uint16_t DEBOUNCE_MS   = 30;     // 버튼 채터링 무시 시간
static const uint16_t FRAME_MS      = 20;     // 사실상 제한 없음(아래 설명)
static const uint16_t LINK_TIMEOUT  = 3000;   // 이 시간 동안 S 패킷이 없으면 대기 화면

enum Mode { MODE_TRACK = 0, MODE_DEMO = 1, MODE_HOLD = 2 };

static uint8_t  charIndex = 0;          // 지금 캐릭터 (0=고양이 1=강아지 2=외계인)
static Mode     mode      = MODE_TRACK;
static uint32_t lastPacketMs = 0;       // 마지막으로 S 패킷을 받은 시각
static bool     linkAlive  = false;
static bool     standbyDrawn = false;

static FaceParams params;               // 맥이 보내준 값 (추적 모드에서 쓴다)
static FaceParams drawn;                // 마지막으로 실제로 그린 값
static bool       drawnValid = false;
static uint8_t    drawnChar = 255;

static char     lineBuf[128];
static uint8_t  lineLen = 0;

static bool     btnState[4]   = { false, false, false, false };
static uint32_t btnChanged[4] = { 0, 0, 0, 0 };

// ---------------------------------------------------------------- 도우미

static void setLeds() {
  for (uint8_t i = 0; i < 3; i++) digitalWrite(LED_PINS[i], (i == charIndex) ? HIGH : LOW);
  digitalWrite(LED_PINS[3], linkAlive ? HIGH : LOW);
}

static void resetParams() {
  memset(&params, 0, sizeof(params));
}

static bool sameParams(const FaceParams& a, const FaceParams& b) {
  return memcmp(&a, &b, sizeof(FaceParams)) == 0;
}

/** I2C 선에 그 주소가 실제로 응답하는지 확인한다 */
static bool i2cResponds(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

// ---------------------------------------------------------------- 화면 준비

/*
  ⚠ 이 코어에는 I2C 타임아웃(setWireTimeout)이 없다.
     그래서 OLED 선이 빠진 채 display() 를 부르면 영원히 멈춰버린다.
     반드시 '주소 스캔으로 응답을 확인한 뒤에만' 메인 루프로 들어가야 한다.
*/
static bool startDisplay() {
  // Wire.setPins() 는 P0.26 같은 포트 번호가 아니라 '아두이노 핀 인덱스'를 받는다.
  // 그리고 반드시 Wire.begin() 보다 먼저 불러야 한다.
  // (display.begin() 이 안에서 Wire.begin() 을 부르므로 여기서 미리 부를 필요는 없다)
  Wire.setPins(PIN_OLED_SDA, PIN_OLED_SCL);
  Wire.begin();

  if (i2cResponds(OLED_ADDR_MAIN))      oledAddr = OLED_ADDR_MAIN;
  else if (i2cResponds(OLED_ADDR_ALT))  oledAddr = OLED_ADDR_ALT;
  else return false;                    // 아무도 응답 안 함 → 배선 문제

  // 주소를 반드시 직접 적는다. 생략하면 세로 64픽셀 패널은 라이브러리가
  // 0x3D 를 기본값으로 골라버려서 화면이 안 켜진다.
  return display.begin(SSD1306_SWITCHCAPVCC, oledAddr);
}

/** 화면을 못 찾았을 때: 시리얼로 알리고 LED 를 켠 뒤 계속 다시 시도한다 */
static void waitForDisplay() {
  uint32_t lastMsg = 0;
  while (!startDisplay()) {
    if (millis() - lastMsg > 2000) {
      lastMsg = millis();
      Serial.println(F("ERR|OLED를 못 찾았습니다 - SDA/SCL/3V3/GND 4가닥을 확인하세요"));
    }
    // LED 1과 4를 켜서 "화면 문제"임을 눈으로 알린다
    digitalWrite(LED_PINS[0], HIGH);
    digitalWrite(LED_PINS[3], HIGH);
    delay(200);
  }
  digitalWrite(LED_PINS[0], LOW);
  digitalWrite(LED_PINS[3], LOW);
}

// ---------------------------------------------------------------- 대기 화면

static void drawStandby() {
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);

  display.setTextSize(1);
  display.setCursor(6, 6);
  display.println(F("NU40 FACE MIRROR"));

  display.setTextSize(2);
  display.setCursor(10, 24);
  display.println(F("WAITING"));

  display.setTextSize(1);
  display.setCursor(6, 46);
  display.println(F("Open the web page"));
  display.setCursor(6, 56);
  display.print(F("Char: "));
  display.println(CHARACTERS[charIndex].name);

  display.display();
}

// ---------------------------------------------------------------- 데모 모드

/*
  얼굴이 인식되지 않을 때도 화면이 살아 있어야 B롤을 찍을 수 있다.
  8초를 한 바퀴로 잡고 깜빡임 → 하품 → 두리번 → 윙크를 스스로 반복한다.
*/
static void demoParams(FaceParams& p) {
  memset(&p, 0, sizeof(p));
  const uint16_t t = millis() % 8000;

  if (t < 2000) {                       // 0~2초 : 가만히 있다가 깜빡
    const uint16_t k = t % 1000;
    const int blink = (k > 850) ? 100 : 0;
    p.eyeL = p.eyeR = blink;
    p.smile = 25;
  } else if (t < 4000) {                // 2~4초 : 하품
    const int u = t - 2000;
    const int amt = (u < 1000) ? (u * 100 / 1000) : ((2000 - u) * 100 / 1000);
    p.open = amt;
    p.eyeL = p.eyeR = amt * 8 / 10;
    p.brow = amt / 2;
  } else if (t < 6500) {                // 4~6.5초 : 두리번
    const int u = t - 4000;
    p.hx = (int)(50 * sin(u * 0.0025));
    p.hr = (int)(20 * sin(u * 0.0025));
    p.smile = 30;
  } else {                              // 6.5~8초 : 윙크
    p.eyeL = 100;
    p.eyeR = 0;
    p.smile = 70;
    p.open = 20;
  }
}

// ---------------------------------------------------------------- 버튼

static void pollButtons() {
  const uint32_t now = millis();
  for (uint8_t i = 0; i < 4; i++) {
    const bool pressed = (digitalRead(BUTTON_PINS[i]) == LOW);   // 눌리면 LOW
    if (pressed == btnState[i]) continue;
    if (now - btnChanged[i] < DEBOUNCE_MS) continue;             // 채터링 무시

    btnChanged[i] = now;
    btnState[i] = pressed;
    if (!pressed) continue;                                      // 뗄 때는 아무 것도 안 함

    // 누르면 '즉시' 처리한다. 맥의 응답을 절대 기다리지 않는다.
    if (i < 3) {
      charIndex = i;
      drawnValid = false;                 // 캐릭터가 바뀌었으니 다시 그린다
      Serial.print(F("BTN|")); Serial.println(i);
    } else {
      mode = (Mode)((mode + 1) % 3);
      drawnValid = false;
      Serial.println(F("BTN|3"));
      Serial.print(F("MODE|")); Serial.println((int)mode);
    }
    // 바로 내보낸다.
    // 안 그러면 USB 버퍼에 쌓여 있다가 다음 글자를 쓸 때까지 안 나간다.
    // 버튼은 어쩌다 한 번 눌리는 것이라, 흘려보낼 다음 글자가 한참 뒤에 온다.
    Serial.flush();
    setLeds();
  }
}

// ---------------------------------------------------------------- 시리얼 수신

/** "S|1|2|3|..." 한 줄을 숫자로 쪼갠다. 형식이 이상하면 false. */
static bool parseS(char* s) {
  if (s[0] != 'S' || s[1] != '|') return false;

  int v[11];
  char* p = s + 2;
  for (uint8_t i = 0; i < 11; i++) {
    if (*p == '\0') return false;
    v[i] = atoi(p);
    char* bar = strchr(p, '|');
    if (i < 10) {
      if (!bar) return false;
      p = bar + 1;
    }
  }

  params.eyeL   = v[0];  params.eyeR   = v[1];
  params.open   = v[2];  params.smile  = v[3];
  params.brow   = v[4];  params.wide   = v[5];
  params.pucker = v[6];  params.hx     = v[7];
  params.hy     = v[8];  params.hr     = v[9];
  params.expr   = v[10];
  return true;
}

static void pollSerial() {
  while (Serial.available()) {
    const char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      lineBuf[lineLen] = '\0';
      if (lineLen > 0 && parseS(lineBuf)) lastPacketMs = millis();
      lineLen = 0;
      continue;
    }
    if (lineLen < sizeof(lineBuf) - 1) lineBuf[lineLen++] = c;
    else lineLen = 0;      // 너무 긴 줄은 통째로 버린다
  }
}

// ---------------------------------------------------------------- setup / loop

void setup() {
  Serial.begin(115200);

  for (uint8_t i = 0; i < 4; i++) {
    pinMode(LED_PINS[i], OUTPUT);
    digitalWrite(LED_PINS[i], LOW);
    pinMode(BUTTON_PINS[i], INPUT_PULLUP);   // 눌리면 LOW 가 되는 배선
  }

  const uint32_t t0 = millis();
  while (!Serial && (millis() - t0) < 3000) { }

  waitForDisplay();          // 화면이 응답할 때까지는 메인 루프로 안 들어간다

  Serial.print(F("OLED addr = 0x"));
  Serial.println(oledAddr, HEX);

  resetParams();
  memset(&drawn, 0, sizeof(drawn));
  setLeds();
  drawStandby();
  standbyDrawn = true;

  Serial.println(F("READY"));
}

void loop() {
  pollSerial();
  pollButtons();

  // 맥이 살아 있는지 판단 (LED4 와 대기 화면의 근거)
  const bool alive = (lastPacketMs != 0) && (millis() - lastPacketMs < LINK_TIMEOUT);
  if (alive != linkAlive) {
    linkAlive = alive;
    setLeds();
    if (alive) {
      // 맥이 막 붙었다. 지금 어느 모드인지 알려준다.
      // 안 알려주면 맥은 보드가 '데모'나 '고정'으로 멈춰 있는 걸 알 방법이 없어서,
      // "왜 표정을 안 따라하지?" 하고 헤매게 된다.
      Serial.print(F("MODE|")); Serial.println((int)mode);
      Serial.flush();
    } else {
      standbyDrawn = false; drawnValid = false;
    }
  }

  // 데모 모드는 맥이 없어도 혼자 돌아간다
  const bool showFace = linkAlive || (mode == MODE_DEMO);

  if (!showFace) {
    if (!standbyDrawn) { drawStandby(); standbyDrawn = true; }
    delay(20);
    return;
  }
  standbyDrawn = false;

  // 여기서 일부러 늦추지 않는다.
  // 어차피 I2C 로 화면 한 장 보내는 데 23ms + 그리는 데 몇 ms 라서
  // 실제로는 30fps 언저리가 한계다. 그 위에 40ms 를 더 걸어두면
  // 최대 15ms 를 그냥 기다리기만 하는 셈이라 화면보다 눈에 띄게 밀린다.
  static uint32_t lastFrame = 0;
  const uint32_t now = millis();
  if (now - lastFrame < FRAME_MS) return;
  lastFrame = now;

  // 이번에 그릴 값 고르기
  FaceParams p;
  if (mode == MODE_DEMO) {
    demoParams(p);
  } else if (mode == MODE_HOLD) {
    if (!drawnValid) p = params;      // 고정 모드로 막 들어왔으면 현재 값으로 한 번 그린다
    else return;                      // 그 뒤로는 아무 것도 하지 않는다 (클로즈업 촬영용)
  } else {
    p = params;
  }

  // 값이 그대로면 굳이 다시 그리지 않는다. I2C 를 아껴야 반응이 빨라진다.
  if (drawnValid && drawnChar == charIndex && sameParams(p, drawn)) return;

  renderFace(display.getBuffer(), CHARACTERS[charIndex], p);
  display.display();

  drawn = p;
  drawnValid = true;
  drawnChar = charIndex;
}
