/*
  NU40 DK — "Pixel character that mimics your expression"
  ====================================

  The Mac reads your expression from the webcam and sends it as 'numbers'; this board assembles and draws the face from them.
  The key point is that it receives numbers, not a finished picture. That keeps it fast.

  Terms (only the unfamiliar ones)
    - I2C     : A communication method that uses 2 wires (SDA/SCL) to talk to parts like the display.
    - Blendshape : A 0~1 value for each expression element, like "how wide the mouth is open". The Mac computes it.
    - Debounce : Preventing one button press from being read electrically as several presses.

  Wiring (NU40-B-Dev02 USER TERMINAL)
    OLED SDA = P0.26 (pin 25)   OLED SCL = P0.27 (pin 26)
    OLED VCC = 3V3   (pin 27)   OLED GND = GND   (pin 24)
    Buttons S1~S4 = P0.11 / P0.12 / P0.24 / P0.25   (LOW when pressed)
    LED  1~4   = P0.13 / P0.14 / P0.15 / P0.16

  Buttons
    S1 Cat   S2 Dog   S3 Alien   S4 Cycle mode (track -> demo -> hold)

  LED
    1~3 : Current character (only one is lit)
    4   : Lit while the Mac is sending face values
    Note: For filming, it does not blink. Always on or off.
*/

#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

#include "characters.h"
#include "render.h"

// ---------------------------------------------------------------- Pins

// The NU40DK board package's variant.h already sets PIN_WIRE_SDA=26, PIN_WIRE_SCL=27,
// and g_ADigitalPinMap[] is an identity mapping (Arduino 26 = P0.26), so these values are exactly P0.26/P0.27.
// (Flashing tools/i2c_scan lets you verify this mapping by eye. Do not guess.)
static const uint8_t PIN_OLED_SDA = PIN_WIRE_SDA;   // = 26 (P0.26)
static const uint8_t PIN_OLED_SCL = PIN_WIRE_SCL;   // = 27 (P0.27)

static const uint8_t BUTTON_PINS[4] = { 11, 12, 24, 25 };   // P0.11 / P0.12 / P0.24 / P0.25
static const uint8_t LED_PINS[4]    = { 13, 14, 15, 16 };   // P0.13 / P0.14 / P0.15 / P0.16

static const uint8_t OLED_ADDR_MAIN = 0x3C;   // The real address of a 64-pixel-tall panel is usually this one
static const uint8_t OLED_ADDR_ALT  = 0x3D;   // Some modules respond here instead

// ---------------------------------------------------------------- Display

/*
  ⚠ I2C 400kHz must be set via the constructor, not Wire.setClock().
     Adafruit_SSD1306 resets the clock to the constructor's stored value every time it sends anything to the screen.
     Calling Wire.setClock(400000) in setup() gets overwritten at the first display().

     5th argument = clock during transfer, 6th = clock to restore afterwards.

     400kHz is this chip's limit. Passing 800000 silently becomes 400kHz.
     At 100kHz one frame takes 92ms (about 10fps), which is choppy. At 400kHz it is 23ms (about 43fps).
     Including drawing time, the target is 25fps.
*/
Adafruit_SSD1306 display(128, 64, &Wire, -1, 400000, 400000);
static uint8_t oledAddr = OLED_ADDR_MAIN;

// ---------------------------------------------------------------- State

static const uint16_t DEBOUNCE_MS   = 30;     // Time to ignore button chatter
static const uint16_t FRAME_MS      = 20;     // Effectively no limit (see below)
static const uint16_t LINK_TIMEOUT  = 3000;   // Show the idle screen if no S packet arrives for this long

enum Mode { MODE_TRACK = 0, MODE_DEMO = 1, MODE_HOLD = 2 };

static uint8_t  charIndex = 0;          // Current character (0=cat 1=dog 2=alien)
static Mode     mode      = MODE_TRACK;
static uint32_t lastPacketMs = 0;       // Time the last S packet was received
static bool     linkAlive  = false;
static bool     standbyDrawn = false;

static FaceParams params;               // Values sent by the Mac (used in tracking mode)
static FaceParams drawn;                // Values actually drawn last
static bool       drawnValid = false;
static uint8_t    drawnChar = 255;

static char     lineBuf[128];
static uint8_t  lineLen = 0;

static bool     btnState[4]   = { false, false, false, false };
static uint32_t btnChanged[4] = { 0, 0, 0, 0 };

// ---------------------------------------------------------------- Helpers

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

/** Checks whether that address actually responds on the I2C bus */
static bool i2cResponds(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

// ---------------------------------------------------------------- Display setup

/*
  ⚠ This core has no I2C timeout (setWireTimeout).
     So calling display() with the OLED wire disconnected hangs forever.
     Only enter the main loop after confirming a response via an address scan.
*/
static bool startDisplay() {
  // Wire.setPins() takes an 'Arduino pin index', not a port number like P0.26.
  // And it must be called before Wire.begin().
  // (display.begin() calls Wire.begin() internally, so there is no need to call it early here)
  Wire.setPins(PIN_OLED_SDA, PIN_OLED_SCL);
  Wire.begin();

  if (i2cResponds(OLED_ADDR_MAIN))      oledAddr = OLED_ADDR_MAIN;
  else if (i2cResponds(OLED_ADDR_ALT))  oledAddr = OLED_ADDR_ALT;
  else return false;                    // Nobody responded -> wiring problem

  // Always write the address explicitly. If omitted, the library picks
  // 0x3D by default for 64-pixel-tall panels and the screen stays dark.
  return display.begin(SSD1306_SWITCHCAPVCC, oledAddr);
}

/** If the screen is not found: report over serial, light the LED, and keep retrying */
static void waitForDisplay() {
  uint32_t lastMsg = 0;
  while (!startDisplay()) {
    if (millis() - lastMsg > 2000) {
      lastMsg = millis();
      Serial.println(F("ERR|OLED not found - check the 4 wires SDA/SCL/3V3/GND"));
    }
    // Light LEDs 1 and 4 to show visibly that it is a "screen problem"
    digitalWrite(LED_PINS[0], HIGH);
    digitalWrite(LED_PINS[3], HIGH);
    delay(200);
  }
  digitalWrite(LED_PINS[0], LOW);
  digitalWrite(LED_PINS[3], LOW);
}

// ---------------------------------------------------------------- Idle screen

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

// ---------------------------------------------------------------- Demo mode

/*
  Even when no face is detected, the screen must stay alive so B-roll can be filmed.
  One cycle is 8 seconds, and it repeats blink -> yawn -> look around -> wink on its own.
*/
static void demoParams(FaceParams& p) {
  memset(&p, 0, sizeof(p));
  const uint16_t t = millis() % 8000;

  if (t < 2000) {                       // 0~2s : stay still, then blink
    const uint16_t k = t % 1000;
    const int blink = (k > 850) ? 100 : 0;
    p.eyeL = p.eyeR = blink;
    p.smile = 25;
  } else if (t < 4000) {                // 2~4s : yawn
    const int u = t - 2000;
    const int amt = (u < 1000) ? (u * 100 / 1000) : ((2000 - u) * 100 / 1000);
    p.open = amt;
    p.eyeL = p.eyeR = amt * 8 / 10;
    p.brow = amt / 2;
  } else if (t < 6500) {                // 4~6.5s : look around
    const int u = t - 4000;
    p.hx = (int)(50 * sin(u * 0.0025));
    p.hr = (int)(20 * sin(u * 0.0025));
    p.smile = 30;
  } else {                              // 6.5~8s : wink
    p.eyeL = 100;
    p.eyeR = 0;
    p.smile = 70;
    p.open = 20;
  }
}

// ---------------------------------------------------------------- Buttons

static void pollButtons() {
  const uint32_t now = millis();
  for (uint8_t i = 0; i < 4; i++) {
    const bool pressed = (digitalRead(BUTTON_PINS[i]) == LOW);   // LOW when pressed
    if (pressed == btnState[i]) continue;
    if (now - btnChanged[i] < DEBOUNCE_MS) continue;             // ignore chatter

    btnChanged[i] = now;
    btnState[i] = pressed;
    if (!pressed) continue;                                      // do nothing on release

    // Handle a press 'immediately'. Never wait for the Mac's response.
    if (i < 3) {
      charIndex = i;
      drawnValid = false;                 // character changed, so redraw
      Serial.print(F("BTN|")); Serial.println(i);
    } else {
      mode = (Mode)((mode + 1) % 3);
      drawnValid = false;
      Serial.println(F("BTN|3"));
      Serial.print(F("MODE|")); Serial.println((int)mode);
    }
    // Send it out right away.
    // Otherwise it sits in the USB buffer and does not go out until the next character is written.
    // A button is pressed only occasionally, so the next character to push it out comes much later.
    Serial.flush();
    setLeds();
  }
}

// ---------------------------------------------------------------- Serial receive

/** Splits one line like "S|1|2|3|..." into numbers. Returns false if the format is wrong. */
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
    else lineLen = 0;      // discard an overly long line entirely
  }
}

// ---------------------------------------------------------------- setup / loop

void setup() {
  Serial.begin(115200);

  for (uint8_t i = 0; i < 4; i++) {
    pinMode(LED_PINS[i], OUTPUT);
    digitalWrite(LED_PINS[i], LOW);
    pinMode(BUTTON_PINS[i], INPUT_PULLUP);   // wiring where pressing gives LOW
  }

  const uint32_t t0 = millis();
  while (!Serial && (millis() - t0) < 3000) { }

  waitForDisplay();          // do not enter the main loop until the screen responds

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

  // Decide whether the Mac is alive (basis for LED4 and the idle screen)
  const bool alive = (lastPacketMs != 0) && (millis() - lastPacketMs < LINK_TIMEOUT);
  if (alive != linkAlive) {
    linkAlive = alive;
    setLeds();
    if (alive) {
      // The Mac just connected. Tell it which mode we are in now.
      // Otherwise the Mac has no way to know the board is stuck in 'demo' or 'hold',
      // and would wander wondering "why is it not mimicking my expression?"
      Serial.print(F("MODE|")); Serial.println((int)mode);
      Serial.flush();
    } else {
      standbyDrawn = false; drawnValid = false;
    }
  }

  // Demo mode runs by itself even without the Mac
  const bool showFace = linkAlive || (mode == MODE_DEMO);

  if (!showFace) {
    if (!standbyDrawn) { drawStandby(); standbyDrawn = true; }
    delay(20);
    return;
  }
  standbyDrawn = false;

  // Deliberately no delay here.
  // Sending one frame over I2C takes 23ms plus a few ms to draw anyway,
  // so the practical limit is around 30fps. Adding another 40ms on top
  // would mean waiting up to 15ms for nothing, lagging visibly behind the screen.
  static uint32_t lastFrame = 0;
  const uint32_t now = millis();
  if (now - lastFrame < FRAME_MS) return;
  lastFrame = now;

  // Pick the values to draw this time
  FaceParams p;
  if (mode == MODE_DEMO) {
    demoParams(p);
  } else if (mode == MODE_HOLD) {
    if (!drawnValid) p = params;      // just entered hold mode, so draw once with the current values
    else return;                      // after that, do nothing (for close-up filming)
  } else {
    p = params;
  }

  // If the values are unchanged, do not redraw. Saving I2C keeps response fast.
  if (drawnValid && drawnChar == charIndex && sameParams(p, drawn)) return;

  renderFace(display.getBuffer(), CHARACTERS[charIndex], p);
  display.display();

  drawn = p;
  drawnValid = true;
  drawnChar = charIndex;
}
