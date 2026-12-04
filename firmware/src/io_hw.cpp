#include "io_hw.h"

#include <Wire.h>

#include "shared.h"

#if !SIM_SENSORS
#include <Adafruit_ADS1X15.h>
#include <DallasTemperature.h>
#include <OneWire.h>

#include "driver/pcnt.h"
#include "esp_timer.h"
#endif

// ------------------------------------------------------------ conversions ---
void pressureFromMa(float ma, float& bar, Qual& q) {
  bar = (ma - 4.0f) / 16.0f * PRESS_RANGE_BAR;
  if (ma < PRESS_MA_FAULT_LO || ma > PRESS_MA_FAULT_HI) q = Qual::BAD;
  else if (ma < PRESS_MA_RANGE_LO || ma > PRESS_MA_RANGE_HI) q = Qual::UNCERTAIN;
  else q = Qual::GOOD;
  if (bar < 0.0f) bar = 0.0f;
}

void turbFromVolts(float v, float& ntu, Qual& q) {
  // DFRobot SEN0189 wiki curve, valid 2.5..4.2 V (sensor side, 5 V supply).
  if (v < TURB_V_DISCONNECTED) {
    ntu = 0.0f;
    q = Qual::BAD;
  } else if (v < 2.5f) {
    ntu = 3000.0f;
    q = Qual::UNCERTAIN;  // beyond the calibrated range
  } else if (v > 4.2f) {
    ntu = 0.0f;
    q = Qual::GOOD;
  } else {
    ntu = -1120.4f * v * v + 5742.3f * v - 4352.9f;
    if (ntu < 0.0f) ntu = 0.0f;
    q = Qual::GOOD;
  }
}

// ---------------------------------------------------------------- outputs ---
static void writeValveRaw(float pct) {
  if (pct < 0.0f) pct = 0.0f;
  if (pct > 100.0f) pct = 100.0f;
#if VALVE_OUT == VALVE_OUT_DAC
  dacWrite(PIN_VALVE, (uint8_t)lroundf(pct * 2.55f));
#elif VALVE_OUT == VALVE_OUT_PWM
  ledcWrite(VALVE_LEDC_CH, (uint32_t)lroundf(pct / 100.0f * ((1 << VALVE_PWM_BITS) - 1)));
#elif VALVE_OUT == VALVE_OUT_MCP4725
  uint16_t v = (uint16_t)lroundf(pct / 100.0f * 4095.0f);
  Wire.beginTransmission(MCP4725_ADDR);
  Wire.write((uint8_t)((v >> 8) & 0x0F));  // fast-write command, PD = 00
  Wire.write((uint8_t)(v & 0xFF));
  Wire.endTransmission();
#else
#error "VALVE_OUT must be VALVE_OUT_DAC, VALVE_OUT_PWM or VALVE_OUT_MCP4725"
#endif
}

void ioBeginOutputs() {
  const uint8_t outs[] = {PIN_RELAY, PIN_LIGHT_G, PIN_LIGHT_A, PIN_LIGHT_R};
  for (uint8_t p : outs) {
    digitalWrite(p, !OUT_ACTIVE_LEVEL);
    pinMode(p, OUTPUT);
    digitalWrite(p, !OUT_ACTIVE_LEVEL);
  }
#if VALVE_OUT == VALVE_OUT_PWM
  ledcSetup(VALVE_LEDC_CH, VALVE_PWM_FREQ_HZ, VALVE_PWM_BITS);
  ledcAttachPin(PIN_VALVE, VALVE_LEDC_CH);
#elif VALVE_OUT == VALVE_OUT_MCP4725
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, 400000);
#endif
  writeValveRaw(0.0f);
}

void ioWriteOutputs(float valvePct, bool relay, bool green, bool amber, bool red) {
  static int lastRaw = -1;
  int raw = (int)lroundf(valvePct * 10.0f);
  if (raw != lastRaw) {  // only touch the DAC / bus on change
    writeValveRaw(valvePct);
    lastRaw = raw;
  }
  digitalWrite(PIN_RELAY, relay ? OUT_ACTIVE_LEVEL : !OUT_ACTIVE_LEVEL);
  digitalWrite(PIN_LIGHT_G, green ? OUT_ACTIVE_LEVEL : !OUT_ACTIVE_LEVEL);
  digitalWrite(PIN_LIGHT_A, amber ? OUT_ACTIVE_LEVEL : !OUT_ACTIVE_LEVEL);
  digitalWrite(PIN_LIGHT_R, red ? OUT_ACTIVE_LEVEL : !OUT_ACTIVE_LEVEL);
}

#if !SIM_SENSORS
// ---------------------------------------------------------------- sensors ---
namespace {
Adafruit_ADS1115 ads;
bool adsOk = false;
bool adsBegun = false;
bool adsPending = false;
uint8_t adsPendingChan = 0;
uint8_t adsMiss = 0;
uint32_t adsRetryAt = 0;
float pressMa = 0.0f;      // last raw loop current
float pressBarFilt = 0.0f;
bool pressInit = false;
float turbVolts = 0.0f;    // sensor-side volts
uint32_t tickCount = 0;

FlowAverager flowAvg;
int16_t pcntPrev = 0;

volatile uint32_t chipCount = 0;
volatile int64_t chipLastUs = -1000000;
uint32_t chipSeen = 0;

float cutterFilt = 0.0f;
bool cutterInit = false;

OneWire oneWire(PIN_DS18B20);
DallasTemperature ds(&oneWire);
}  // namespace

static void IRAM_ATTR chipIsr() {
  int64_t now = esp_timer_get_time();
  if (now - chipLastUs >= CHIP_DEBOUNCE_US) {  // count the first edge, ignore bounces
    chipCount = chipCount + 1;
    chipLastUs = now;
  }
}

static bool adsStart() {
  // Probe first: Adafruit_ADS1X15::begin() allocates a new I2C device on every call,
  // so it is called only once (retrying it every 5 s would leak heap).
  Wire.beginTransmission(ADS1115_ADDR);
  if (Wire.endTransmission() != 0) return false;
  if (!adsBegun) adsBegun = ads.begin(ADS1115_ADDR, &Wire);
  if (!adsBegun) return false;
  ads.setGain(GAIN_ONE);                  // +-4.096 V, 125 uV/LSB
  ads.setDataRate(RATE_ADS1115_860SPS);   // ~1.2 ms per conversion
  adsPending = false;
  adsMiss = 0;
  return true;
}

void ioBeginSensors() {
  // Flow: PCNT unit 0 counts rising edges, hardware glitch filter, wraps at FLOW_PCNT_HLIM.
  pcnt_config_t pc = {};
  pc.pulse_gpio_num = PIN_FLOW;
  pc.ctrl_gpio_num = PCNT_PIN_NOT_USED;
  pc.lctrl_mode = PCNT_MODE_KEEP;
  pc.hctrl_mode = PCNT_MODE_KEEP;
  pc.pos_mode = PCNT_COUNT_INC;
  pc.neg_mode = PCNT_COUNT_DIS;
  pc.counter_h_lim = FLOW_PCNT_HLIM;
  pc.counter_l_lim = -10;
  pc.unit = PCNT_UNIT_0;
  pc.channel = PCNT_CHANNEL_0;
  pcnt_unit_config(&pc);
  pcnt_set_filter_value(PCNT_UNIT_0, FLOW_PCNT_FILTER);
  pcnt_filter_enable(PCNT_UNIT_0);
  pcnt_event_enable(PCNT_UNIT_0, PCNT_EVT_H_LIM);  // counter resets to 0 at h_lim
  pcnt_counter_pause(PCNT_UNIT_0);
  pcnt_counter_clear(PCNT_UNIT_0);
  pcnt_counter_resume(PCNT_UNIT_0);

  // ADS1115 on I2C (pressure A0, turbidity A1).
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, 400000);
  adsOk = adsStart();
  LOGF("io", "ADS1115 %s", adsOk ? "OK" : "NOT FOUND (pressure/turbidity BAD)");

  // Chip counter: IR break-beam receiver (open collector, LOW when the beam is cut).
  // GPIO34..39 have no internal pull-ups: the external 10k of the receiver stage is required.
  pinMode(PIN_CHIP, PIN_CHIP >= 34 ? INPUT : INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(PIN_CHIP), chipIsr, FALLING);

  // Discrete inputs (opto-isolated, external pull-ups on GPIO35/39).
  pinMode(PIN_ESTOP, INPUT);
  pinMode(PIN_CLAMP, INPUT);

  // Cutter position 0-10 V via divider on an ADC1 pin.
  analogSetPinAttenuation(PIN_CUTTER, ADC_11db);

  // DS18B20 (non-blocking conversions, serviced from loop()).
  ds.begin();
  ds.setWaitForConversion(false);
}

void ioRead(Meas& m) {
  tickCount++;
  const uint32_t now = millis();

  // ---- flow (PCNT delta -> moving average)
  int16_t cnt = 0;
  pcnt_get_counter_value(PCNT_UNIT_0, &cnt);
  int32_t d = (int32_t)cnt - (int32_t)pcntPrev;
  if (d < 0) d += FLOW_PCNT_HLIM;
  pcntPrev = cnt;
  m.flow = flowAvg.push((uint32_t)d);
  m.qFlow = (m.flow > FLOW_MAX_VALID_LPM) ? Qual::UNCERTAIN : Qual::GOOD;

  // ---- ADS1115: non-blocking single-shot, A0 9 ticks out of 10, A1 every 10th tick
  if (adsOk) {
    if (adsPending) {
      if (ads.conversionComplete()) {
        float v = ads.computeVolts(ads.getLastConversionResults());
        if (adsPendingChan == 0) pressMa = v / PRESS_SHUNT_OHM * 1000.0f;
        else turbVolts = v * TURB_DIVIDER;
        adsPending = false;
        adsMiss = 0;
      } else if (++adsMiss > 5) {  // no conversion for 100 ms => chip gone
        adsOk = false;
        adsRetryAt = now + 5000;
        pressMa = 0.0f;
        turbVolts = 0.0f;
        LOGF("io", "ADS1115 lost");
      }
    }
    if (adsOk && !adsPending) {
      adsPendingChan = (tickCount % 10 == 0) ? 1 : 0;
      ads.startADCReading(adsPendingChan == 0 ? ADS1X15_REG_CONFIG_MUX_SINGLE_0
                                              : ADS1X15_REG_CONFIG_MUX_SINGLE_1,
                          false);
      adsPending = true;
    }
  } else if ((int32_t)(now - adsRetryAt) >= 0) {
    adsOk = adsStart();
    adsRetryAt = now + 5000;
    if (adsOk) LOGF("io", "ADS1115 back");
  }

  float bar;
  pressureFromMa(pressMa, bar, m.qPress);
  if (!pressInit || m.qPress == Qual::BAD) {
    pressBarFilt = bar;
    pressInit = true;
  } else {
    pressBarFilt += PRESS_EMA_ALPHA * (bar - pressBarFilt);
  }
  m.pressure = pressBarFilt;
  m.pressureMa = pressMa;
  if (!adsOk) m.qPress = Qual::BAD;

  turbFromVolts(turbVolts, m.turb, m.qTurb);
  if (!adsOk) m.qTurb = Qual::BAD;

  // ---- chips
  uint32_t c = chipCount;
  m.chipsNew = c - chipSeen;
  chipSeen = c;

  // ---- discrete inputs
  m.estopOpen = ESTOP_INPUT_ENABLED ? (digitalRead(PIN_ESTOP) == ESTOP_OPEN_LEVEL) : false;
  m.clamp = CLAMP_SENSOR_ENABLED ? (digitalRead(PIN_CLAMP) == CLAMP_ACTIVE_LEVEL) : false;

  // ---- cutter position (calibrated mV, 4-sample average, EMA)
  uint32_t mv = 0;
  for (int i = 0; i < 4; i++) mv += analogReadMilliVolts(PIN_CUTTER);
  float vin = (mv / 4.0f) / 1000.0f * CUTTER_DIVIDER;  // volts at the CNC output
  float x = CUTTER_X_AT_0V + (vin / 10.0f) * (CUTTER_X_AT_10V - CUTTER_X_AT_0V);
  if (!cutterInit) {
    cutterFilt = x;
    cutterInit = true;
  } else {
    cutterFilt += CUTTER_EMA_ALPHA * (x - cutterFilt);
  }
  m.cutterMm = cutterFilt;

  // ---- temperature (from the loop task)
  m.tempValid = g_tempValid;
  m.tempC = g_tempC;
}

void ioTempService() {
  static uint8_t addr[8];
  static bool have = false, pending = false;
  static uint32_t tReq = 0, tScan = 0;
  static uint8_t fails = 0;
  const uint32_t now = millis();

  if (!have) {
    g_tempValid = false;
    if (tScan == 0 || now - tScan > 10000) {
      tScan = now;
      ds.begin();
      have = ds.getAddress(addr, 0);
      if (have) {
        ds.setResolution(addr, 11);  // 375 ms conversion
        ds.setWaitForConversion(false);
        pending = false;
        fails = 0;
        LOGF("io", "DS18B20 found");
      }
    }
    return;
  }
  if (!pending && now - tReq >= 1000) {
    ds.requestTemperaturesByAddress(addr);
    tReq = now;
    pending = true;
  } else if (pending && now - tReq >= 400) {
    pending = false;
    float t = ds.getTempC(addr);
    if (t == DEVICE_DISCONNECTED_C || (t > 84.9f && t < 85.1f)) {  // 85.0 = power-on value
      if (++fails >= 3) {
        have = false;
        g_tempValid = false;
        LOGF("io", "DS18B20 lost");
      }
    } else {
      fails = 0;
      g_tempC = t;
      g_tempValid = true;
    }
  }
}
#endif  // !SIM_SENSORS
