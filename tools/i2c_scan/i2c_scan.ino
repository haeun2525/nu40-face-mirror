/*
 * NU40 DK board I2C device scanner
 * Flash this sketch first when the screen stays dark.
 *
 * === Wiring ===
 * OLED SDA = P0.26 (USER TERMINAL pin 25)   SCL = P0.27 (pin 26)
 * OLED VCC = 3V3 (pin 27)               GND = GND (pin 24)
 */

#include <Wire.h>

// extern declaration to access the pin map array
extern const uint32_t g_ADigitalPinMap[];

void setup() {
  // start serial, wait up to 3 seconds
  uint32_t t0 = millis();
  Serial.begin(115200);
  while (!Serial && millis() - t0 < 3000) {}

  Serial.println(F("\n=== NU40 DK I2C scan start ===\n"));

  // === print pin map ===
  Serial.println(F("--- Board pin map (48 total) ---"));
  for (int i = 0; i < PINS_COUNT; i++) {
    uint32_t pin_val = g_ADigitalPinMap[i];

    // compute port and bit
    char port = 'P';
    uint8_t port_num = 0;
    uint8_t pin_num = pin_val & 0x1F;  // low 5 bits = pin number
    if (pin_val >= 32) {
      port_num = 1;
    } else {
      port_num = 0;
    }

    // print 4 per line
    if (i % 4 == 0 && i != 0) {
      Serial.println();
    }
    if (i % 4 == 0) {
      Serial.print(F("  "));
    }

    Serial.print(F("Arduino "));
    Serial.print(i);
    Serial.print(F(" -> P"));
    Serial.print(port_num);
    Serial.print(F("."));
    Serial.print(pin_num);
    Serial.print(F("  |  "));
  }
  Serial.println(F("\n"));

  // === print SDA / SCL info ===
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

  // init Wire
  Wire.begin();

  Serial.println(F("--- I2C scan start (1~126) ---\n"));
}

void loop() {
  int found_count = 0;

  // scan addresses 1~126
  for (uint8_t addr = 1; addr < 127; addr++) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0) {
      Serial.print(F("0x"));
      if (addr < 0x10) Serial.print(F("0"));
      Serial.print(addr, HEX);
      Serial.println(F(" responded"));
      found_count++;
    }
  }

  // print results
  Serial.println();
  if (found_count == 0) {
    Serial.println(F("Nothing found - re-check the 4 wires SDA/SCL/3V3/GND."));
  } else {
    Serial.print(found_count);
    Serial.println(F(" device(s) found."));
  }

  Serial.println(F("\nNote: OLEDs are usually 0x3C. If yours shows up at 0x3D, change the address constant in the firmware to 0x3D."));
  Serial.println(F("Scanning again in 3 seconds...\n"));

  delay(3000);
}
