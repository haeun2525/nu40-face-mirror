/**
 * NU40 DK 보드와의 Web Serial 통신 모듈
 *
 * 이 모듈은 Chrome과 Edge 브라우저에서만 동작합니다.
 * (Web Serial API는 크롬/엣지 전용 기능)
 */

export const SERIAL_SUPPORTED = !!navigator.serial;

/**
 * NU40 DK 보드와의 직렬 통신을 관리하는 클래스
 */
export class BoardLink {
  constructor(handlers = {}) {
    this.handlers = {
      onReady: handlers.onReady || (() => {}),
      onButton: handlers.onButton || (() => {}),
      onMode: handlers.onMode || (() => {}),
      onError: handlers.onError || (() => {}),
      onStatus: handlers.onStatus || (() => {}),
    };

    this.port = null;
    this.reader = null;
    this.writer = null;
    this._connected = false;
    this._readLoopActive = false;

    // 송신 제어
    this._lastSendTime = 0;
    this._lastSendValues = null;
    this._sendTimes = []; // fps 계산용

    this._decoder = new TextDecoder();
    this._encoder = new TextEncoder();
    this._lineBuffer = '';
  }

  /**
   * 현재 연결 상태
   */
  get connected() {
    return this._connected;
  }

  /**
   * 최근 1초 동안 실제로 보낸 줄 수
   */
  get fps() {
    const now = Date.now();
    const oneSecondAgo = now - 1000;

    // 1초 이상 된 항목들 제거
    this._sendTimes = this._sendTimes.filter(t => t > oneSecondAgo);

    return this._sendTimes.length;
  }

  /**
   * 보드와 연결 시도
   * @returns {Promise<boolean>} 성공하면 true, 취소 또는 실패하면 false
   */
  async connect() {
    if (!SERIAL_SUPPORTED) {
      this.handlers.onError('This browser does not support Web Serial');
      return false;
    }

    try {
      // 포트 고르는 창은 사용자가 버튼을 누른 직후에만 띄울 수 있다
      const port = await navigator.serial.requestPort();
      return await this._open(port);
    } catch (err) {
      // NotFoundError는 사용자가 포트 선택을 취소한 경우
      if (err.name === 'NotFoundError') {
        return false;
      }

      this.handlers.onError(`Connection failed: ${err.message}`);
      return false;
    }
  }

  /**
   * 창을 띄우지 않고 조용히 다시 붙는다.
   *
   * 한 번 허가한 포트는 `navigator.serial.getPorts()` 로 다시 꺼내 쓸 수 있다.
   * 이건 클릭 없이도 열 수 있어서, 보드를 다시 굽거나 뽑았다 꽂았을 때
   * 사용자가 아무것도 안 해도 저절로 복구된다.
   * (허가받은 적이 없으면 그냥 false 를 돌려주고 아무 말도 하지 않는다)
   *
   * @returns {Promise<boolean>}
   */
  async autoConnect() {
    if (!SERIAL_SUPPORTED || this._connected) return false;
    try {
      const ports = await navigator.serial.getPorts();
      if (!ports.length) return false;
      return await this._open(ports[0]);
    } catch (err) {
      return false;      // 조용히 실패한다. 다음 시도 때 다시 해보면 된다.
    }
  }

  /** 실제로 포트를 열고 수신 루프를 시작한다 (connect / autoConnect 공용) */
  async _open(port) {
    this.port = port;
    await this.port.open({ baudRate: 115200 });

    this.writer = this.port.writable.getWriter();
    this.reader = this.port.readable.getReader();

    this._connected = true;
    this._readLoopActive = true;
    this._lastSendTime = Date.now();
    this._lastSendValues = null;
    this._sendTimes = [];
    this._lineBuffer = '';

    this.handlers.onStatus(true);
    this._readLoop();

    return true;
  }

  /**
   * 보드와의 연결 끊기
   */
  async disconnect() {
    this._readLoopActive = false;

    // reader/writer 가 스트림을 붙잡고 있으면 port.close() 가 걸려서 끝나지 않는다.
    // 반드시 cancel() 로 멈춘 뒤 releaseLock() 으로 잠금을 풀어야 한다.
    if (this.reader) {
      try { await this.reader.cancel(); } catch (err) { /* 이미 닫혔을 수 있음 */ }
      try { this.reader.releaseLock(); } catch (err) { /* 무시 */ }
    }

    if (this.writer) {
      try { await this.writer.close(); } catch (err) { /* 무시 */ }
      try { this.writer.releaseLock(); } catch (err) { /* 무시 */ }
    }

    if (this.port) {
      try {
        await this.port.close();
      } catch (err) {
        // 무시
      }
    }

    this.port = null;
    this.reader = null;
    this.writer = null;

    if (this._connected) {
      this._connected = false;
      this.handlers.onStatus(false);
    }
  }

  /**
   * 보드에 패킷 송신
   * @param {Object} p - {eyeL, eyeR, open, smile, brow, wide, pucker, hx, hy, hr, expr}
   * @returns {boolean} 실제로 보냈으면 true, 걸러졌으면 false
   */
  send(p) {
    // 1. 연결 확인
    if (!this._connected) {
      return false;
    }

    // 범위 클램핑
    const clamped = {
      eyeL: Math.max(0, Math.min(100, Math.round(p.eyeL))),
      eyeR: Math.max(0, Math.min(100, Math.round(p.eyeR))),
      open: Math.max(0, Math.min(100, Math.round(p.open))),
      smile: Math.max(-100, Math.min(100, Math.round(p.smile))),
      brow: Math.max(-100, Math.min(100, Math.round(p.brow))),
      wide: Math.max(0, Math.min(100, Math.round(p.wide))),
      pucker: Math.max(0, Math.min(100, Math.round(p.pucker))),
      hx: Math.max(-50, Math.min(50, Math.round(p.hx))),
      hy: Math.max(-50, Math.min(50, Math.round(p.hy))),
      hr: Math.max(-30, Math.min(30, Math.round(p.hr))),
      expr: Math.max(0, Math.min(9, Math.round(p.expr || 0))),
    };

    const now = Date.now();
    const timeSinceLastSend = now - this._lastSendTime;

    // 2. 전송 제한 50fps (20ms)
    //    보드는 I2C 때문에 30fps 언저리가 한계지만, 넉넉히 보내야
    //    보드가 그릴 때 항상 '가장 최근 값'을 쥐고 있게 된다.
    //    (보드는 매 루프마다 받은 줄을 전부 읽어 마지막 것만 남기므로 밀리지 않는다)
    if (timeSinceLastSend < 20) {
      return false;
    }

    // 3. expr이 다르면 무조건 보낸다
    if (this._lastSendValues && clamped.expr !== this._lastSendValues.expr) {
      return this._doSend(clamped, now);
    }

    // 4. 어떤 항목이든 2 이상 차이나는지 확인 (작을수록 반응이 빠르다)
    if (this._lastSendValues) {
      const keys = ['eyeL', 'eyeR', 'open', 'smile', 'brow', 'wide', 'pucker', 'hx', 'hy', 'hr'];
      let hasDiff = false;

      for (const key of keys) {
        if (Math.abs(clamped[key] - this._lastSendValues[key]) >= 2) {
          hasDiff = true;
          break;
        }
      }

      if (!hasDiff && timeSinceLastSend < 500) {
        return false;
      }
    }

    // 5. 500ms 지났으면 하트비트로 보낸다
    return this._doSend(clamped, now);
  }

  /**
   * 실제 송신 수행
   */
  _doSend(values, now) {
    const line = `S|${values.eyeL}|${values.eyeR}|${values.open}|${values.smile}|${values.brow}|${values.wide}|${values.pucker}|${values.hx}|${values.hy}|${values.hr}|${values.expr}\n`;

    try {
      const data = this._encoder.encode(line);
      // write() 는 프라미스를 돌려준다. try/catch 로는 안 잡히므로 .catch() 를 붙인다.
      this.writer.write(data).catch(() => {
        this.handlers.onError('Could not send to the board — the connection seems to be lost');
        this.disconnect();
      });

      this._lastSendTime = now;
      this._lastSendValues = values;
      this._sendTimes.push(now);

      return true;
    } catch (err) {
      this.handlers.onError('Could not send to the board — the connection seems to be lost');
      this.disconnect();
      return false;
    }
  }

  /**
   * 보드로부터 계속 읽기
   */
  async _readLoop() {
    try {
      while (this._readLoopActive && this.reader) {
        const { value, done } = await this.reader.read();

        if (done) {
          break;
        }

        // UTF-8 디코드
        const text = this._decoder.decode(value, { stream: true });
        this._lineBuffer += text;

        // \n으로 줄 자르기
        const lines = this._lineBuffer.split('\n');
        this._lineBuffer = lines[lines.length - 1]; // 남은 부분

        for (let i = 0; i < lines.length - 1; i++) {
          const line = lines[i].replace(/\r/g, '').trim();

          if (!line) {
            continue; // 빈 줄 무시
          }

          this._processLine(line);
        }
      }
    } catch (err) {
      // 보드가 뽑히거나 다시 구워지면(포트 재열거) 여기서 예외가 난다.
      // 붙잡고 있던 것들을 놓아줘야 나중에 autoConnect() 로 다시 열 수 있다.
      if (this._connected) {
        this._connected = false;
        this._release();
        this.handlers.onStatus(false);
      }
    } finally {
      this._readLoopActive = false;
    }
  }

  /**
   * 붙잡고 있던 포트/스트림을 놓아준다.
   * 연결이 끊긴 뒤 이걸 안 하면 같은 포트를 다시 열 수 없다.
   */
  _release() {
    try { this.reader && this.reader.releaseLock(); } catch (e) { /* 무시 */ }
    try { this.writer && this.writer.releaseLock(); } catch (e) { /* 무시 */ }
    const p = this.port;
    this.reader = null; this.writer = null; this.port = null;
    if (p) { try { p.close(); } catch (e) { /* 무시 */ } }
  }

  /**
   * 수신한 한 줄 처리
   */
  _processLine(line) {
    if (line === 'READY') {
      this.handlers.onReady();
    } else if (line.startsWith('BTN|')) {
      const n = parseInt(line.substring(4), 10);
      if (!isNaN(n) && n >= 0 && n <= 3) {
        this.handlers.onButton(n);
      }
    } else if (line.startsWith('MODE|')) {
      const n = parseInt(line.substring(5), 10);
      if (!isNaN(n) && n >= 0 && n <= 2) {
        this.handlers.onMode(n);
      }
    } else if (line.startsWith('ERR|')) {
      const msg = line.substring(4);
      this.handlers.onError(msg);
    }
    // 그 외는 무시
  }
}
