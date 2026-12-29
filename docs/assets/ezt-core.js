/*
 * EZT-570S / EZT-580S Modbus core (RTU and TCP): framing, message decoding and a
 * simulated controller. No dependencies except ezt-registers.js.
 *
 * Runs unchanged in a browser, in Node (tests) and inside the desktop
 * simulator, so all three behave the same way.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./ezt-registers.js'));
  else root.EZT = factory(root.EZTRegisters);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (R) {
  'use strict';

  // ---------------------------------------------------------------- helpers

  function crc16(bytes) {
    var crc = 0xFFFF;
    for (var i = 0; i < bytes.length; i++) {
      crc ^= bytes[i];
      for (var b = 0; b < 8; b++) crc = crc & 1 ? (crc >> 1) ^ 0xA001 : crc >> 1;
    }
    return crc;
  }
  /** Append the CRC, low byte first. */
  function seal(bytes) {
    var c = crc16(bytes);
    return bytes.concat([c & 0xFF, c >> 8]);
  }
  function crcOk(bytes) {
    if (bytes.length < 4) return false;
    var c = crc16(bytes.slice(0, -2));
    return bytes[bytes.length - 2] === (c & 0xFF) && bytes[bytes.length - 1] === c >> 8;
  }
  function hi(w) { return (w >> 8) & 0xFF; }
  function lo(w) { return w & 0xFF; }
  function word(h, l) { return (h << 8) | l; }
  function signed(w) { return w & 0x8000 ? w - 0x10000 : w; }
  function hex2(n) { return (n < 16 ? '0' : '') + n.toString(16).toUpperCase(); }
  function hex(bytes) { return bytes.map(hex2).join(' '); }
  function hexWord(w) { return '0x' + hex2(hi(w)) + hex2(lo(w)); }
  function parseHex(text) {
    var t = String(text).replace(/0x/gi, ' ').replace(/[\s,;:-]+/g, ' ').trim();
    if (!t) return [];
    if (!/^[0-9a-f ]+$/i.test(t)) throw new Error('Use only hex digits, such as 01 03 00 3D 00 01.');
    var parts = t.split(' ');
    if (parts.length === 1) {
      if (t.length % 2) throw new Error('There is an odd number of hex digits.');
      parts = t.match(/../g);
    }
    return parts.map(function (p) {
      if (p.length > 2) throw new Error('"' + p + '" is longer than one byte. Put a space between bytes.');
      return parseInt(p, 16);
    });
  }

  // --------------------------------------------------------------- requests

  function readRequest(address, start, count) {
    return seal([address, 3, hi(start), lo(start), hi(count), lo(count)]);
  }
  function writeRequest(address, register, value) {
    value &= 0xFFFF;
    return seal([address, 6, hi(register), lo(register), hi(value), lo(value)]);
  }
  function writeManyRequest(address, start, values) {
    var out = [address, 0x10, hi(start), lo(start), hi(values.length), lo(values.length), values.length * 2];
    values.forEach(function (v) { v &= 0xFFFF; out.push(hi(v), lo(v)); });
    return seal(out);
  }

  // ------------------------------------------------------------- Modbus TCP

  /** Turn an RTU message into a Modbus TCP one: a 6-byte header, no CRC. */
  function toTcp(rtu, transaction) {
    var body = rtu.slice(0, -2);
    return [hi(transaction), lo(transaction), 0, 0, hi(body.length), lo(body.length)].concat(body);
  }
  /** Turn a Modbus TCP message into the matching RTU one. Throws if the header is wrong. */
  function fromTcp(tcp) {
    if (tcp.length < 8) throw new Error('A Modbus TCP message has at least 8 bytes.');
    if (tcp[2] || tcp[3]) throw new Error('Bytes 3 and 4 (the protocol number) must be 00 00.');
    var len = word(tcp[4], tcp[5]);
    if (len !== tcp.length - 6) throw new Error('The header says ' + len + ' bytes follow, but there are ' + (tcp.length - 6) + '.');
    return seal(tcp.slice(6));
  }

  // ----------------------------------------------------------------- values

  /** Real value to the 16-bit number sent on the wire. */
  function encode(addr, value) {
    var d = R.find(addr), scale = (d && d.scale) || 1;
    var raw = Math.round(value * scale);
    if (raw < -32768 || raw > 65535) throw new Error('That value does not fit in a 16-bit register.');
    return raw & 0xFFFF;
  }
  /** 16-bit register contents to readable text. */
  function format(addr, raw) {
    var d = R.find(addr);
    if (!d) return String(raw);
    if (d.ascii) {
      return '"' + [lo(raw), hi(raw)].map(function (c) { return c >= 32 && c < 127 ? String.fromCharCode(c) : '·'; }).join('') + '"';
    }
    if (d.packed) return d.packed[0].split(' (')[0] + ' ' + hi(raw) + ', ' + d.packed[1].split(' (')[0].toLowerCase() + ' ' + lo(raw);
    if (d.values) return d.values[raw] !== undefined ? d.values[raw] : 'Unlisted value ' + raw;
    if (d.bits) {
      var on = [];
      for (var b = 0; b < 16; b++) if (raw & (1 << b)) on.push(d.bits[b] || 'Bit ' + b);
      return on.length ? on.join('; ') : 'None';
    }
    if (d.scale) return (signed(raw) / d.scale).toFixed(d.scale === 100 ? 2 : 1) + (d.unit ? ' ' + d.unit : '');
    return signed(raw) + (d.unit ? ' ' + d.unit : '');
  }

  // --------------------------------------------------------------- decoding

  var EXCEPTIONS = { 1: 'Illegal command', 2: 'Illegal data address', 3: 'Illegal data value', 10: 'Gateway path unavailable', 11: 'Gateway got no answer from the controller' };
  var FUNCTIONS = { 3: 'Read registers', 6: 'Write one register', 8: 'Loopback', 16: 'Write program registers' };

  /**
   * Split a message into labelled parts.
   * opts.kind      "request" or "response"
   * opts.request   the request bytes, which give a read response its addresses
   * opts.protocol  "rtu" (default) or "tcp"
   */
  function describe(bytes, opts) {
    opts = opts || {};
    if (opts.protocol === 'tcp') return describeTcp(bytes, opts);
    var kind = opts.kind || 'request', parts = [], values = [], problems = [];
    function part(role, from, len, label) {
      if (from < bytes.length) parts.push({ role: role, bytes: bytes.slice(from, Math.min(from + len, bytes.length)), label: label });
    }
    if (bytes.length < 5) return { parts: [{ role: 'data', bytes: bytes, label: 'Too short to be a message' }], values: [], problems: ['A Modbus RTU message has at least 5 bytes.'], summary: 'Too short', crcOk: false };
    var ok = crcOk(bytes), end = bytes.length - 2, fc = bytes[1], summary;
    if (!ok) {
      var c = crc16(bytes.slice(0, -2));
      problems.push('The CRC is wrong. For these bytes it should be ' + hex([lo(c), hi(c)]) + '. The controller would not answer.');
    }
    part('address', 0, 1, 'Controller address ' + bytes[0]);
    var base = fc & 0x7F, name = FUNCTIONS[base] || 'Function ' + base;
    part('function', 1, 1, fc & 0x80 ? name + ' failed' : name);
    function addrName(a) { var d = R.find(a); return a + (d ? ' (' + d.name + ')' : ''); }

    if (fc & 0x80) {
      part('data', 2, 1, 'Exception ' + bytes[2] + ': ' + (EXCEPTIONS[bytes[2]] || 'unknown'));
      summary = 'Error reply: ' + (EXCEPTIONS[bytes[2]] || 'exception ' + bytes[2]);
    } else if (fc === 3 && kind === 'request') {
      var s = word(bytes[2], bytes[3]), n = word(bytes[4], bytes[5]);
      part('register', 2, 2, 'First register ' + addrName(s));
      part('count', 4, 2, n + (n === 1 ? ' register' : ' registers'));
      summary = 'Read ' + n + (n === 1 ? ' register' : ' registers') + ' starting at ' + addrName(s);
      if (bytes.length !== 8) problems.push('A read request is always 8 bytes long.');
      if (n < 1 || n > 60) problems.push('The controller allows 1 to 60 registers in one read.');
    } else if (fc === 3) {
      var first = opts.request && opts.request[1] === 3 ? word(opts.request[2], opts.request[3]) : null;
      part('count', 2, 1, bytes[2] + ' data bytes');
      for (var i = 3; i + 1 < end; i += 2) {
        var raw = word(bytes[i], bytes[i + 1]), a = first === null ? null : first + (i - 3) / 2;
        part('data', i, 2, a === null ? String(signed(raw)) : 'Register ' + a + ': ' + format(a, raw));
        values.push({ addr: a, raw: raw, text: a === null ? String(signed(raw)) : format(a, raw) });
      }
      if (bytes[2] !== end - 3) problems.push('The byte count says ' + bytes[2] + ' but the message holds ' + (end - 3) + ' data bytes.');
      summary = 'Reply with ' + values.length + (values.length === 1 ? ' value' : ' values');
    } else if (fc === 6) {
      var ra = word(bytes[2], bytes[3]), rv = word(bytes[4], bytes[5]);
      part('register', 2, 2, 'Register ' + addrName(ra));
      part('data', 4, 2, format(ra, rv));
      values.push({ addr: ra, raw: rv, text: format(ra, rv) });
      summary = (kind === 'request' ? 'Write ' : 'Confirmed: ') + addrName(ra) + ' = ' + format(ra, rv);
      if (bytes.length !== 8) problems.push('A single write is always 8 bytes long.');
    } else if (fc === 0x10) {
      var ws = word(bytes[2], bytes[3]), wn = word(bytes[4], bytes[5]);
      part('register', 2, 2, 'First register ' + addrName(ws));
      part('count', 4, 2, wn + ' registers');
      summary = (kind === 'request' ? 'Write ' : 'Acknowledged: ') + wn + ' registers starting at ' + ws;
      if (kind === 'request') {
        part('count', 6, 1, bytes[6] + ' data bytes');
        for (var j = 7; j + 1 < end; j += 2) {
          var wa = ws + (j - 7) / 2, wv = word(bytes[j], bytes[j + 1]);
          part('data', j, 2, 'Register ' + wa + ': ' + format(wa, wv));
          values.push({ addr: wa, raw: wv, text: format(wa, wv) });
        }
        if (bytes[6] !== wn * 2 || end - 7 !== wn * 2) problems.push('The register count, byte count and data length do not agree.');
        if (ws < 200) problems.push('The controller acknowledges this command for control registers but does not carry it out. Use function 06.');
      }
    } else {
      part('data', 2, end - 2, 'Data');
      summary = name;
    }
    part('crc', end, 2, ok ? 'CRC, correct' : 'CRC, wrong');
    return { parts: parts, values: values, problems: problems, summary: summary, crcOk: ok };
  }

  function describeTcp(bytes, opts) {
    var rtu;
    try { rtu = fromTcp(bytes); }
    catch (e) { return { parts: [{ role: 'data', bytes: bytes, label: 'Not a complete Modbus TCP message' }], values: [], problems: [e.message], summary: 'Not a Modbus TCP message', crcOk: false }; }
    var request = opts.request, d;
    try { request = request && fromTcp(request); } catch (e) { request = null; }
    d = describe(rtu, { kind: opts.kind, request: request });
    d.parts.pop(); // the CRC, which Modbus TCP does not have
    d.parts[0] = { role: 'address', bytes: [bytes[6]], label: 'Unit ID ' + bytes[6] };
    d.parts.unshift(
      { role: 'crc', bytes: bytes.slice(0, 2), label: 'Transaction ' + word(bytes[0], bytes[1]) },
      { role: 'address', bytes: bytes.slice(2, 4), label: 'Protocol, always 0' },
      { role: 'count', bytes: bytes.slice(4, 6), label: word(bytes[4], bytes[5]) + ' bytes follow' });
    return d;
  }

  /** Number of bytes in the reply to a request, for hosts reading a serial port. */
  function replyLength(request, head) {
    if (head.length < 2) return null;
    if (head[1] & 0x80) return 5;
    if (head[1] === 3) return head.length < 3 ? null : 5 + head[2];
    return 8;
  }

  // -------------------------------------------------------- request assembly

  /** Collects bytes from a port and gives back whole requests. */
  function Assembler() { this.buffer = []; }
  Assembler.prototype.push = function (bytes) {
    var out = [];
    this.buffer = this.buffer.concat(bytes);
    for (;;) {
      var b = this.buffer, need;
      if (b.length < 2) break;
      if (b[1] === 3 || b[1] === 6 || b[1] === 8) need = 8;
      else if (b[1] === 0x10) { if (b.length < 7) break; need = 9 + b[6]; }
      else break; // unknown function: flush() decides after the line goes quiet
      if (b.length < need) break;
      out.push(b.slice(0, need));
      this.buffer = b.slice(need);
    }
    return out;
  };
  /** Call after the line has been quiet. Returns the leftover bytes, if any. */
  Assembler.prototype.flush = function () {
    var b = this.buffer;
    this.buffer = [];
    return b.length ? [b] : [];
  };

  // ------------------------------------------------------- simulated device

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function round1(v) { return Math.round(v * 10) / 10; }
  function packName(name) {
    var s = (String(name) + '          ').slice(0, 10), out = [];
    for (var i = 0; i < 10; i += 2) out.push(word(s.charCodeAt(i + 1) & 0x7F, s.charCodeAt(i) & 0x7F));
    return out;
  }
  function unpackName(words) {
    var s = '';
    words.forEach(function (w) { s += String.fromCharCode(lo(w) || 32, hi(w) || 32); });
    return s.replace(/\s+$/, '');
  }
  function blankStep() { var s = []; for (var i = 0; i < 15; i++) s.push(0); return s; }

  // A short three-step program, so Run works before anything is downloaded.
  function demoProgram() {
    function st(min, t, rh, soak, jump, cycles) {
      var s = blankStep();
      s[1] = word(min, 0); s[2] = 3; s[4] = soak; s[8] = jump; s[9] = cycles;
      s[10] = t * 10 & 0xFFFF; s[11] = rh * 10; s[12] = t * 10 & 0xFFFF;
      return s;
    }
    var h = [0, 0, 0, 0].concat(packName('Demo Cycle'), [3, 20, 0, 0, 0, 0]);
    return { header: h, steps: [st(10, 60, 50, 0, 0, 0), st(5, 60, 50, 1, 0, 0), st(10, 25, 50, 0, 1, 2)] };
  }

  /**
   * opts.address  1 to 247, default 1
   * opts.now      function returning milliseconds, for tests
   */
  function Device(opts) {
    opts = opts || {};
    this.now = opts.now || function () { return Date.now(); };
    this.log = [];
    this.logId = 0;
    this.powerUp(opts.address || 1);
  }

  Device.prototype.powerUp = function (address) {
    this.address = address;
    this.regs = [];
    for (var i = 0; i <= 180; i++) this.regs.push(0);
    this.speed = 1;
    this.faults = { mode: 'none', every: 1, delay: 0 };
    this.requests = 0;
    this.digital = 0;            // digital inputs 1-8 from the control panel
    this.injected = { 55: 0, 57: 0, 58: 0, 59: 0 };
    this.latched = 0;
    this.program = demoProgram();
    this.download = null;        // a transfer in progress
    this.busyUntil = 0;          // register 180 reads 1 until then
    this.run = null;             // a running program
    this.startStep = 1;
    this.tune = {};
    var r = this.regs, self = this;
    r[0] = 1; r[7] = 0; r[8] = 50; r[9] = 480; r[13] = 1900; r[14] = -730 & 0xFFFF; r[16] = 1; r[18] = 30;
    r[22] = 3;
    this.pv = [23, 50, 23, 23, 23];
    this.mon = [23, 23, 23, 23, 23, 23, 23, 23];
    var limits = [[190, -73], [98, 10], [190, -73], [190, -73], [190, -73]];
    this.pv.forEach(function (v, k) {
      var b = 60 + 12 * k;
      r[b] = v * 10; r[b + 1] = v * 10;
      r[b + 4] = limits[k][0] * 10; r[b + 5] = limits[k][1] * 10 & 0xFFFF;
      r[b + 9] = limits[k][0] * 10; r[b + 10] = limits[k][1] * 10 & 0xFFFF; r[b + 11] = 10;
    });
    for (var m = 0; m < 8; m++) { var a = 120 + 7 * m; r[a] = 230; r[a + 4] = 1900; r[a + 5] = -730 & 0xFFFF; r[a + 6] = 10; }
    this.showProgram();
    this.updateClock();
    self.note('info', 'Simulated controller started at address ' + address + '.');
  };

  Device.prototype.note = function (level, text, extra) {
    var e = { id: ++this.logId, time: this.now(), level: level, text: text };
    for (var k in extra || {}) e[k] = extra[k];
    this.log.push(e);
    if (this.log.length > 300) this.log.splice(0, this.log.length - 300);
  };

  Device.prototype.get = function (a) { return signed(this.regs[a]) / 10; };
  Device.prototype.set = function (a, real) { this.regs[a] = Math.round(real * 10) & 0xFFFF; };

  Device.prototype.updateClock = function () {
    this.regs[1] = this.stamp(this.now())[0]; this.regs[2] = this.stamp(this.now())[1]; this.regs[3] = this.stamp(this.now())[2];
    this.regs[4] = new Date(this.now()).getSeconds();
  };
  Device.prototype.stamp = function (ms) {
    var d = new Date(ms);
    return [word(d.getFullYear() % 100, d.getMonth() + 1), word(d.getDate(), d.getDay()), word(d.getHours(), d.getMinutes())];
  };

  // ---- answering messages

  /**
   * Answer one request. Returns { response: bytes or null, delay: ms }.
   * A null response means the controller stays silent, as the real one does
   * for a bad CRC or a message meant for another address.
   */
  Device.prototype.handle = function (bytes, tcp) {
    var self = this, d = describe(bytes, { kind: 'request' });
    function silent(why) {
      self.note('warn', why, { rx: hex(tcp || bytes) });
      return { response: null, delay: 0 };
    }
    if (bytes.length < 4 || !crcOk(bytes)) return silent('No reply: ' + (bytes.length < 4 ? 'message too short.' : 'the CRC is wrong.'));
    if (bytes[0] !== this.address) return silent('No reply: message is for address ' + bytes[0] + ', this controller is ' + this.address + '.');
    this.requests++;
    var hit = this.faults.mode !== 'none' && this.requests % this.faults.every === 0;
    if (hit && this.faults.mode === 'silent') return silent('No reply: "no reply" fault is on.');

    var pdu;
    this.warning = null;
    if (hit && /^exception[123]$/.test(this.faults.mode)) pdu = [bytes[1] | 0x80, +this.faults.mode.slice(-1)];
    else pdu = this.execute(bytes);
    var out = seal([this.address].concat(pdu));
    if (hit && tcp && this.faults.mode === 'badcrc') this.warning = 'The wrong CRC fault has no effect here: Modbus TCP has no CRC.';
    else if (hit && this.faults.mode === 'badcrc') { out[out.length - 1] ^= 0xFF; this.warning = 'Reply sent with a wrong CRC because that fault is on.'; }
    var failed = pdu[0] & 0x80;
    var text = d.summary + (failed ? ': refused, ' + EXCEPTIONS[pdu[1]].toLowerCase() + '.' : '.') + (this.warning ? ' ' + this.warning : '');
    this.note(failed || this.warning ? 'warn' : 'ok', text, { rx: hex(tcp || bytes), tx: hex(tcp ? toTcp(out, word(tcp[0], tcp[1])) : out) });
    return { response: out, delay: this.faults.delay };
  };

  /** The same for one whole Modbus TCP message. */
  Device.prototype.handleTcp = function (bytes) {
    var rtu;
    try { rtu = fromTcp(bytes); }
    catch (e) { this.note('warn', 'No reply: ' + e.message, { rx: hex(bytes) }); return { response: null, delay: 0 }; }
    var r = this.handle(rtu, bytes);
    return { response: r.response && toTcp(r.response, word(bytes[0], bytes[1])), delay: r.delay };
  };

  Device.prototype.execute = function (b) {
    var fc = b[1];
    function fail(code) { return [fc | 0x80, code]; }
    if (fc === 8) return b.length === 8 ? b.slice(1, 6) : fail(3);
    if (fc !== 3 && fc !== 6 && fc !== 0x10) return fail(1);
    if (b.length < 8) return fail(3);
    var a = word(b[2], b[3]), v = word(b[4], b[5]);
    if (fc === 3) {
      if (v < 1 || v > 60) { this.warning = 'A read can ask for 1 to 60 registers.'; return fail(3); }
      if (a + v - 1 > 180) { this.warning = 'Readable registers are 0 to 180.'; return fail(2); }
      this.updateClock();
      var out = [3, v * 2];
      for (var i = a; i < a + v; i++) {
        var d = R.byAddr[i], w = d && d.access !== 'W' ? this.regs[i] : 0;
        out.push(hi(w), lo(w));
      }
      return out;
    }
    var echo = b.slice(1, 6);
    if (fc === 6) {
      if (this.regs[180]) { this.warning = 'Ignored: the controller is still loading a program. Wait until register 180 reads 0.'; return echo; }
      var code = this.write(a, v);
      return code ? fail(code) : echo;
    }
    // function 0x10
    var n = v, values = [];
    if (b[6] !== n * 2 || b.length !== 9 + n * 2) return fail(3);
    for (var j = 0; j < n; j++) values.push(word(b[7 + 2 * j], b[8 + 2 * j]));
    if (a < 200 || a > 1699) {
      this.warning = 'Acknowledged but not carried out: function 10 hex only works for program registers. Use function 06.';
      return echo;
    }
    code = this.receiveProgram(a, values);
    return code ? fail(code) : echo;
  };

  /** Write one control register. Returns 0 or an exception code. */
  Device.prototype.write = function (a, raw) {
    var d = R.byAddr[a], real, s = signed(raw), r = this.regs;
    if (a >= 200 && a <= 1699) { this.warning = 'Program registers are written 15 at a time with function 10 hex.'; return 2; }
    if (!d) return 2;
    if (d.access === 'R') { this.warning = 'That register is read only.'; return 2; }
    if (d.values && (d.writable ? d.writable.indexOf(raw) < 0 : d.values[raw] === undefined)) return 3;
    if (d.bits) for (var bit = 0; bit < 16; bit++) if (raw & (1 << bit) && !d.bits[bit]) return 3;
    if (d.min !== undefined) { real = s / (d.scale || 1); if (real < d.min || real > d.max) return 3; }

    if (a === 0) {
      r[0] = raw;
      if (!(raw & 1)) { this.stop(true); this.warning = 'The online bit was cleared, which shuts the system down. Real software must not do this.'; }
      return 0;
    }
    if (a >= 60 && a < 120 && (a - 60) % 12 === 0) {
      if (s > signed(r[a + 4]) || s < signed(r[a + 5])) { this.warning = 'The set point is outside the loop limits in registers ' + (a + 4) + ' and ' + (a + 5) + '.'; return 3; }
      if (this.run && !this.run.hold) this.warning = 'A program is running, so it will overwrite this set point.';
      r[a] = raw; return 0;
    }
    if (a >= 60 && a < 120 && (a - 60) % 12 === 3) {
      if (raw === 1) { r[a] = 2; this.tune[a] = 60; } else { r[a] = 0; delete this.tune[a]; }
      return 0;
    }
    if (a === 24) return this.control(raw);
    if (a === 25) {
      if (!this.run || !this.run.hold) { this.warning = 'Nothing happened: put the program in hold before you change step.'; return 0; }
      this.enterStep(clamp(this.run.step + (raw === 2 ? 1 : -1), 1, this.program.steps.length + 1));
      return 0;
    }
    if (a === 37) {
      if (raw > this.program.steps.length) this.warning = 'The loaded program has only ' + this.program.steps.length + ' steps.';
      this.startStep = raw; return 0;
    }
    if (a === 54) { if (raw === 1) this.latched = 0; return 0; }
    if (a === 179) {
      if (this.run) this.run.length += raw * 60; else this.warning = 'No program is running.';
      return 0;
    }
    if (a === 22 && !(r[0] & 1)) { this.warning = 'The controller is offline.'; return 0; }
    r[a] = raw;
    return 0;
  };

  // ---- program download

  Device.prototype.receiveProgram = function (a, values) {
    var now = this.now(), dl = this.download, rec = (a - 200) / 15;
    if (this.regs[180]) { this.warning = 'Ignored: a program is already loading. Wait until register 180 reads 0.'; return 0; }
    if (values.length !== 15 || rec !== Math.floor(rec)) {
      this.warning = 'Acknowledged but not carried out: send exactly 15 registers, starting at 200, 215, 230 and so on.';
      return 0;
    }
    if (rec === 0) {
      var steps = values[9];
      if (steps < 1 || steps > 99) { this.warning = 'The number of steps (register 209) must be 1 to 99.'; return 3; }
      this.download = { header: values, steps: [], total: steps, last: now };
      this.note('info', 'Program download started: "' + unpackName(values.slice(4, 9)) + '", ' + steps + ' steps.');
      return 0;
    }
    if (!dl) { this.warning = 'Send the program header (registers 200 to 214) first.'; return 2; }
    if (rec !== dl.steps.length + 1) {
      this.download = null;
      this.warning = 'Expected step ' + (dl.steps.length + 1) + ' but got step ' + rec + '. Download abandoned.';
      return 2;
    }
    if (now - dl.last < 900) this.warning = 'Sent too soon. Leave at least 1 second between program writes; a real controller can lose this step.';
    var digital = 0;
    for (var b = 5; b <= 12; b++) if (values[4] & (1 << b)) digital++;
    if (digital > 1) this.warning = 'Only one digital input wait is allowed per step.';
    if (values[8] > dl.total) this.warning = 'This step jumps to step ' + values[8] + ', which does not exist.';
    dl.steps.push(values); dl.last = now;
    if (dl.steps.length === dl.total) {
      if (this.run) this.stop(false);
      this.program = { header: dl.header, steps: dl.steps };
      this.download = null;
      this.startStep = 1;
      this.busyUntil = now + 4000;
      this.regs[180] = 1;
      this.showProgram();
      this.note('info', 'All ' + dl.total + ' steps received. Register 180 reads 1 while the program loads.');
    }
    return 0;
  };

  Device.prototype.showProgram = function () {
    var self = this;
    this.program.header.slice(4, 9).forEach(function (w, i) { self.regs[26 + i] = w; });
    this.regs[39] = this.program.steps.length;
    this.regs[38] = 0;
  };

  // ---- running a program

  Device.prototype.control = function (cmd) {
    if (cmd === 4) {
      if (!(this.regs[0] & 1)) { this.warning = 'The controller is offline.'; return 0; }
      if (this.run) { this.run.hold = false; this.showRun(); return 0; }
      if (this.startStep > this.program.steps.length) { this.warning = 'The start step is past the end of the program.'; return 3; }
      this.regs[51] = this.regs[52] = this.regs[53] = 0;
      this.run = { cycles: {}, hold: false };
      var t = this.stamp(this.now());
      this.regs[31] = t[0]; this.regs[32] = t[1]; this.regs[33] = t[2];
      this.enterStep(this.startStep);
      var e = this.stamp(this.now() + this.estimate(this.startStep) * 1000 / this.speed);
      this.regs[34] = e[0]; this.regs[35] = e[1]; this.regs[36] = e[2];
      return 0;
    }
    if (cmd === 2) {
      if (this.run) { this.run.hold = true; this.showRun(); } else this.warning = 'No program is running.';
      return 0;
    }
    this.stop(cmd === 1);
    return 0;
  };

  Device.prototype.stop = function (allOff) {
    this.run = null;
    [24, 38, 40, 41, 42, 43, 44, 45].forEach(function (a) { this.regs[a] = 0; }, this);
    if (allOff) { this.regs[22] = 0; this.regs[23] = 0; }
  };

  function stepSeconds(s) { return s[0] * 3600 + hi(s[1]) * 60 + lo(s[1]); }

  Device.prototype.estimate = function (from) {
    var cyc = {}, total = 0, i = from, guard = 0;
    while (i >= 1 && i <= this.program.steps.length && guard++ < 20000) {
      var s = this.program.steps[i - 1];
      total += stepSeconds(s);
      if (s[8] && s[9]) {
        if (cyc[i] === undefined) cyc[i] = s[9];
        if (cyc[i] > 0) { cyc[i]--; i = s[8]; continue; }
        delete cyc[i];
      }
      i++;
    }
    return total;
  };

  Device.prototype.enterStep = function (n) {
    var run = this.run, self = this;
    if (n > this.program.steps.length) {
      this.stop(false);
      this.note('info', 'Program finished.');
      return;
    }
    var s = this.program.steps[n - 1];
    run.step = n; run.elapsed = 0; run.length = stepSeconds(s); run.data = s; run.waited = false; run.soakHeld = false;
    run.from = [0, 1, 2, 3, 4].map(function (k) { return self.get(60 + 12 * k); });
    run.to = [0, 1, 2, 3, 4].map(function (k) { return signed(s[10 + k]) / 10; });
    if (s[8] && s[9] && run.cycles[n] === undefined) run.cycles[n] = s[9];
    this.regs[22] = s[2]; this.regs[23] = s[3];
    this.showRun();
  };

  Device.prototype.waiting = function () {
    var s = this.run.data, sp = signed(s[7]) / 10, i;
    for (i = 0; i < 8; i++) if (s[4] & (1 << (5 + i))) return this.digital & (1 << i) ? null : { status: 8192, sp: i + 1 };
    for (i = 0; i < 5; i++) if (s[5] === 1 << i && Math.abs(this.pv[i] - sp) > 0.5) return { status: 1 << i, sp: sp };
    for (i = 0; i < 8; i++) if (s[6] === 1 << i && Math.abs(this.mon[i] - sp) > 0.5) return { status: 1 << (5 + i), sp: sp };
    return null;
  };

  Device.prototype.showRun = function () {
    var run = this.run, r = this.regs;
    if (!run) return;
    var left = Math.max(0, Math.ceil(run.length - run.elapsed)), self = this;
    var ramp = run.to.some(function (v, k) { return Math.abs(v - run.from[k]) > 0.05; });
    var wait = run.waited ? null : this.waiting();
    r[24] = run.hold ? 2 : wait ? 16 : run.soakHeld ? 128 : ramp ? 32 : 64;
    r[38] = run.step;
    r[40] = Math.floor(left / 3600); r[41] = word(Math.floor(left % 3600 / 60), left % 60);
    r[42] = wait ? wait.status : 0;
    if (wait) this.set(43, wait.sp); else r[43] = 0;
    r[44] = run.data[8]; r[45] = run.cycles[run.step] || 0;
    run.to.forEach(function (v, k) { self.set(46 + k, v); });
  };

  Device.prototype.advanceProgram = function (dt) {
    var guard = 0;
    while (this.run && !this.run.hold && guard++ < 500) {
      var run = this.run, self = this;
      if (!run.waited) { if (this.waiting()) break; run.waited = true; }
      var gs = run.data[4] & 31;
      run.soakHeld = [0, 1, 2, 3, 4].some(function (k) {
        return gs & (1 << k) && Math.abs(self.pv[k] - self.get(60 + 12 * k)) > signed(self.program.header[10 + k]) / 10;
      });
      if (run.soakHeld) break;
      var use = Math.min(dt, run.length - run.elapsed);
      run.elapsed += use; dt -= use;
      var part = run.length > 0 ? run.elapsed / run.length : 1;
      run.to.forEach(function (v, k) { self.set(60 + 12 * k, run.from[k] + (v - run.from[k]) * part); });
      if (run.elapsed < run.length) break;
      var n = run.step, s = run.data;
      if (s[8] && s[9] && run.cycles[n] > 0) {
        run.cycles[n]--;
        this.regs[51] = n; this.regs[52] = s[8]; this.regs[53] = Math.min(32767, this.regs[53] + 1);
        this.enterStep(s[8]);
      } else { delete run.cycles[n]; this.enterStep(n + 1); }
      if (dt <= 0) break;
    }
    this.showRun();
  };

  // ---- chamber behaviour

  /** Move the simulation on by dt real seconds. Call it a few times a second. */
  Device.prototype.tick = function (dt) {
    var r = this.regs, now = this.now(), self = this;
    this.updateClock();
    if (this.busyUntil && now >= this.busyUntil) { this.busyUntil = 0; r[180] = 0; this.note('info', 'Program loaded. Register 180 reads 0.'); }
    if (this.download && now - this.download.last > 15000) { this.download = null; this.note('warn', 'No program data for 15 seconds. Download abandoned.'); }

    dt *= this.speed;
    // Large jumps are split so the simulated chamber stays stable at high speed.
    var slices = Math.max(1, Math.ceil(dt / 5));
    for (var i = 0; i < slices; i++) { this.advanceProgram(dt / slices); this.moveChamber(dt / slices); }
    for (var t in this.tune) if ((this.tune[t] -= dt) <= 0) { r[t] = 0; delete this.tune[t]; }
    [0, 1, 2, 3, 4].forEach(function (k) { self.set(61 + 12 * k, self.pv[k]); });
    this.mon.forEach(function (v, k) { self.set(120 + 7 * k, v); });
    this.checkAlarms();
  };

  Device.prototype.moveChamber = function (dt) {
    var on = this.regs[22] & 1, self = this;
    var ambient = [23, 50, 23, 23, 23], rate = [5, 4, 2, 2, 2]; // units per minute
    this.pv = this.pv.map(function (v, k) {
      var active = k === 1 ? on && self.regs[22] & 2 : on;
      var target = active ? self.get(60 + 12 * k) : ambient[k], gap = target - v;
      var step = clamp(gap * (1 - Math.exp(-dt / 20)), -rate[k] * dt / 60, rate[k] * dt / 60);
      self.regs[62 + 12 * k] = active ? Math.round(clamp(gap * 20 + (target - ambient[k]) * 0.4, -100, 100) * 100) & 0xFFFF : 0;
      return v + step;
    });
    this.mon = this.mon.map(function (v, k) {
      return v + ((k < 4 ? self.pv[0] : 23) - v) * (1 - Math.exp(-dt / (60 + 30 * k)));
    });
  };

  Device.prototype.checkAlarms = function () {
    var r = this.regs, active = 0, shut = false, self = this;
    function one(input, pv, sp, typeReg) {
      var type = r[typeReg], mode = r[typeReg + 1], h = self.get(typeReg + 3), l = self.get(typeReg + 4), diff = self.get(typeReg + 5);
      if (!type) { self.latched &= ~(1 << input); return; }
      var was = r[56] & (1 << input), dev = type >= 24;
      var x = dev ? pv - sp : pv, back = was ? diff : 0;
      var high = type === 1 || type === 7 || type === 24 || type === 56, low = type === 5 || type === 7 || type === 40 || type === 56;
      // A deviation low alarm set point may be entered as 5 or -5; both mean 5 below.
      var lowLimit = dev ? -Math.abs(l) : l;
      var trip = high && x > h - back || low && x < lowLimit + back;
      if (trip) { active |= 1 << input; if (mode & 1) self.latched |= 1 << input; if (mode & 32) shut = true; }
      else if (!(mode & 1)) self.latched &= ~(1 << input);
    }
    this.pv.forEach(function (v, k) { one(k, round1(v), self.get(60 + 12 * k), 66 + 12 * k); });
    this.mon.forEach(function (v, k) { one(5 + k, round1(v), 0, 121 + 7 * k); });
    var before = r[56];
    r[56] = active | this.latched;
    r[55] = this.injected[55]; r[57] = this.injected[57]; r[58] = this.injected[58]; r[59] = this.injected[59];
    if (r[56] & ~before) this.note('warn', 'Alarm: ' + format(56, r[56] & ~before) + '.');
    if (shut && r[22]) { this.stop(true); this.note('warn', 'An alarm set to "shut down" turned the chamber off.'); }
  };

  // ---- control panel

  /** Everything the control panel shows, as plain data. */
  Device.prototype.snapshot = function (sinceLog) {
    return {
      address: this.address, regs: this.regs.slice(), speed: this.speed, faults: this.faults, digital: this.digital,
      program: unpackName(this.program.header.slice(4, 9)), downloading: !!this.download,
      log: this.log.filter(function (e) { return e.id > (sinceLog || 0); })
    };
  };

  /** Actions a person takes on the control panel. Throws on bad input. */
  Device.prototype.action = function (name, a) {
    a = a || {};
    function int(v, min, max, what) {
      v = Number(v);
      if (v !== Math.floor(v) || !(v >= min && v <= max)) throw new Error(what + ' must be a whole number from ' + min + ' to ' + max + '.');
      return v;
    }
    if (name === 'address') { this.address = int(a.value, 1, 247, 'Address'); this.note('info', 'Address changed to ' + this.address + '.'); }
    else if (name === 'speed') this.speed = int(a.value, 1, 600, 'Speed');
    else if (name === 'faults') {
      if (['none', 'silent', 'badcrc', 'exception1', 'exception2', 'exception3'].indexOf(a.mode) < 0) throw new Error('Unknown fault.');
      this.faults = { mode: a.mode, every: int(a.every, 1, 1000, 'Every'), delay: int(a.delay, 0, 10000, 'Delay') };
    } else if (name === 'bit') {
      if (!(a.register in this.injected)) throw new Error('That register cannot be changed here.');
      var bit = 1 << int(a.bit, 0, 15, 'Bit');
      this.injected[a.register] = a.on ? this.injected[a.register] | bit : this.injected[a.register] & ~bit;
      this.checkAlarms();
    } else if (name === 'digital') {
      var d = 1 << int(a.input, 1, 8, 'Digital input') - 1;
      this.digital = a.on ? this.digital | d : this.digital & ~d;
    } else if (name === 'write') {
      this.warning = null;
      var code = this.write(int(a.register, 0, 180, 'Register'), int(a.value, 0, 65535, 'Value'));
      if (code) throw new Error(this.warning || EXCEPTIONS[code] + '.');
    } else if (name === 'reset') this.powerUp(this.address);
    else throw new Error('Unknown action.');
  };

  return {
    registers: R, crc16: crc16, seal: seal, crcOk: crcOk, hex: hex, hexWord: hexWord, parseHex: parseHex, word: word, hi: hi, lo: lo, signed: signed,
    readRequest: readRequest, writeRequest: writeRequest, writeManyRequest: writeManyRequest,
    toTcp: toTcp, fromTcp: fromTcp,
    encode: encode, format: format, describe: describe, replyLength: replyLength,
    packName: packName, unpackName: unpackName,
    Assembler: Assembler, Device: Device, EXCEPTIONS: EXCEPTIONS
  };
});
