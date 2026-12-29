/* Serial port access from the browser (Web Serial), for both directions:
 * Master talks to a controller; Slave makes the simulator answer on a port. */
(function (root) {
  'use strict';
  var supported = typeof navigator !== 'undefined' && 'serial' in navigator;

  function Line() { this.port = null; this.waiting = null; this.queue = []; }
  /** Must be called from a click: the browser asks the person to pick a port. */
  Line.prototype.open = async function (parity, onBytes, onLost) {
    var port = await navigator.serial.requestPort();
    await port.open({ baudRate: 9600, dataBits: 8, stopBits: 1, parity: parity, bufferSize: 1024 });
    this.port = port;
    this.closing = false;
    this.done = this.pump(onBytes, onLost);
  };
  Line.prototype.pump = async function (onBytes, onLost) {
    var problem = null, seen = null;
    // After a recoverable error the browser supplies a new stream. The same one
    // again means the port is gone.
    while (!this.closing && this.port.readable && this.port.readable !== seen) {
      seen = this.port.readable;
      this.reader = seen.getReader();
      try {
        for (;;) {
          var r = await this.reader.read();
          if (r.done) break;
          onBytes(Array.from(r.value));
        }
      } catch (e) {
        problem = e; // parity and framing errors are recoverable: readable is replaced
        if (this.closing) break;
      } finally { this.reader.releaseLock(); }
    }
    if (!this.closing) {
      this.port = null;
      onLost(problem ? problem.message : 'The port closed.');
    }
  };
  Line.prototype.write = async function (bytes) {
    var w = this.port.writable.getWriter();
    try { await w.write(new Uint8Array(bytes)); } finally { w.releaseLock(); }
  };
  Line.prototype.close = async function () {
    if (!this.port) return;
    this.closing = true;
    var port = this.port;
    this.port = null;
    try { await this.reader.cancel(); } catch (e) { /* already gone */ }
    await this.done;
    await port.close();
  };

  /** Sends one request at a time and resolves with the reply bytes. */
  function Master() { this.line = new Line(); this.chain = Promise.resolve(); this.last = 0; }
  Master.prototype.open = function (parity, onLost) {
    var self = this;
    return this.line.open(parity, function (bytes) { if (self.receive) self.receive(bytes); }, onLost);
  };
  Master.prototype.close = function () { return this.line.close(); };
  Master.prototype.send = function (request) {
    var self = this;
    var job = this.chain.then(async function () {
      var gap = self.last + 60 - performance.now();
      if (gap > 0) await new Promise(function (r) { setTimeout(r, gap); });
      if (!self.line.port) throw new Error('The port is not open.');
      try {
        return await new Promise(function (resolve, reject) {
          var got = [], timer = setTimeout(function () {
            reject(new Error(got.length ? 'Only part of a reply arrived: ' + EZT.hex(got) : 'No reply within 1 second. Check the address, parity, cable and port.'));
          }, 1000);
          self.receive = function (bytes) {
            got = got.concat(bytes);
            var need = EZT.replyLength(request, got);
            if (need && got.length >= need) { clearTimeout(timer); resolve(got.slice(0, need)); }
          };
          self.line.write(request).catch(function (e) { clearTimeout(timer); reject(e); });
        });
      } finally { self.receive = null; self.last = performance.now(); }
    });
    this.chain = job.catch(function () {});
    return job;
  };

  /** Lets a simulated controller answer requests arriving on a port. */
  function Slave(device) { this.device = device; this.line = new Line(); }
  Slave.prototype.open = function (parity, onLost) {
    var self = this, asm = new EZT.Assembler(), quiet;
    async function answer(frames) {
      for (var i = 0; i < frames.length; i++) {
        var r = self.device.handle(frames[i]);
        if (!r.response) continue;
        await new Promise(function (ok) { setTimeout(ok, 5 + r.delay); });
        if (self.line.port) await self.line.write(r.response);
      }
    }
    return this.line.open(parity, function (bytes) {
      clearTimeout(quiet);
      answer(asm.push(bytes));
      quiet = setTimeout(function () { answer(asm.flush()); }, 50);
    }, onLost);
  };
  Slave.prototype.close = function () { return this.line.close(); };

  root.EZTSerial = { supported: supported, Master: Master, Slave: Slave };
})(globalThis);
