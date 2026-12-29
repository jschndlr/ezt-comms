'use strict';
// Run with: node --test tests/core.test.js
const test = require('node:test');
const assert = require('node:assert');
const EZT = require('../docs/assets/ezt-core.js');

function rig() {
  let t = Date.UTC(2026, 0, 5, 12, 0, 0);
  const dev = new EZT.Device({ now: () => t });
  return {
    dev,
    go(seconds) { for (let i = 0; i < seconds * 5; i++) { t += 200; dev.tick(0.2); } },
    send(bytes) { return dev.handle(bytes).response; },
    read(a, n = 1) {
      const r = dev.handle(EZT.readRequest(1, a, n)).response;
      const out = [];
      for (let i = 3; i < r.length - 2; i += 2) out.push(EZT.word(r[i], r[i + 1]));
      return out;
    },
    write(a, v) { return dev.handle(EZT.writeRequest(1, a, v)).response; },
  };
}
const isException = (r, code) => { assert.ok(r[1] & 0x80, 'expected an exception'); assert.strictEqual(r[2], code); };

test('messages match the worked examples in the manual', () => {
  assert.strictEqual(EZT.hex(EZT.readRequest(1, 61, 1)), '01 03 00 3D 00 01 15 C6');
  assert.strictEqual(EZT.hex(EZT.readRequest(1, 60, 2)), '01 03 00 3C 00 02 04 07');
  assert.strictEqual(EZT.hex(EZT.writeRequest(1, 60, EZT.encode(60, 20))), '01 06 00 3C 00 C8 48 50');
  assert.ok(EZT.crcOk(EZT.parseHex('01 03 02 00 EC B9 C9')));
  assert.ok(EZT.crcOk(EZT.parseHex('01 03 04 01 90 01 48 FA 44')));
  assert.strictEqual(EZT.format(61, 0xEC), '23.6');
});

test('register map covers 0-180 except the blanks, without duplicates', () => {
  const addrs = EZT.registers.list.map((r) => r.addr);
  const missing = [];
  for (let i = 0; i <= 180; i++) if (!addrs.includes(i)) missing.push(i);
  assert.deepStrictEqual(missing, [176, 177, 178]);
  assert.strictEqual(new Set(addrs).size, addrs.length);
  assert.strictEqual(EZT.registers.find(117).name, 'Loop 5 high alarm set point');
  assert.strictEqual(EZT.registers.find(169).name, 'Monitor 8 process value');
  assert.strictEqual(EZT.registers.find(215).name, 'Step time: hours');
});

test('negative values and program names', () => {
  assert.strictEqual(EZT.encode(60, -40), 0xFE70);
  assert.strictEqual(EZT.format(60, 0xFE70), '-40.0');
  assert.deepStrictEqual(EZT.packName('Store Test'), [0x7453, 0x726F, 0x2065, 0x6554, 0x7473]);
  assert.strictEqual(EZT.unpackName(EZT.packName('Abc')), 'Abc');
});

test('stays silent for bad CRC and other addresses', () => {
  const r = rig();
  const bad = EZT.readRequest(1, 61, 1); bad[7] ^= 1;
  assert.strictEqual(r.send(bad), null);
  assert.strictEqual(r.send(EZT.readRequest(2, 61, 1)), null);
});

test('refuses what the controller refuses', () => {
  const r = rig();
  isException(r.send(EZT.seal([1, 4, 0, 0, 0, 1])), 1);
  isException(r.send(EZT.readRequest(1, 0, 61)), 3);
  isException(r.send(EZT.readRequest(1, 180, 2)), 2);
  isException(r.write(61, 100), 2);
  isException(r.write(24, 32), 3);
  isException(r.write(60, 2500), 3);
  assert.strictEqual(r.read(0, 60).length, 60);
});

test('function 10 hex on control registers is acknowledged but ignored', () => {
  const r = rig();
  const resp = r.send(EZT.writeManyRequest(1, 60, [500]));
  assert.strictEqual(resp[1], 0x10);
  assert.strictEqual(r.read(60)[0], 230);
});

test('process value follows the set point only while the chamber is on', () => {
  const r = rig();
  r.dev.speed = 60;
  r.write(60, 500);
  r.go(20);
  assert.ok(Math.abs(r.read(61)[0] - 500) <= 5, 'pv ' + r.read(61)[0]);
  r.write(22, 0);
  r.go(20);
  assert.ok(Math.abs(r.read(61)[0] - 230) <= 5);
});

const step = (o) => { const s = Array(15).fill(0); for (const k in o) s[k] = o[k]; return s; };
function download(r, header, steps, gap = 1) {
  r.send(EZT.writeManyRequest(1, 200, header)); r.go(gap);
  steps.forEach((s, i) => { r.send(EZT.writeManyRequest(1, 215 + 15 * i, s)); if (i < steps.length - 1) r.go(gap); });
}
const header = (n) => [0, 0, 0, 0, ...EZT.packName('Store Test'), n, 0, 0, 0, 0, 0];

test('program download, busy flag, jumps and finish', () => {
  const r = rig();
  download(r, header(2), [step({ 1: 10, 2: 1, 10: 300 }), step({ 1: 10, 2: 1, 8: 1, 9: 2, 10: 300 })]);
  assert.strictEqual(r.read(180)[0], 1);
  r.go(5);
  assert.strictEqual(r.read(180)[0], 0);
  assert.strictEqual(EZT.unpackName(r.read(26, 5)), 'Store Test');
  assert.strictEqual(r.read(39)[0], 2);
  r.write(37, 1); r.write(24, 4);
  assert.strictEqual(r.read(24)[0], 32);
  assert.strictEqual(r.read(38)[0], 1);
  r.go(5);
  assert.strictEqual(r.read(60)[0], 265);
  r.go(6);
  assert.strictEqual(r.read(24)[0], 64);
  r.go(43); // 3 passes of 20 s = 60 s in total
  assert.strictEqual(r.read(53)[0], 2);
  assert.notStrictEqual(r.read(24)[0], 0);
  r.go(8);
  assert.strictEqual(r.read(24)[0], 0);
});

test('hold, resume and advance', () => {
  const r = rig();
  r.write(24, 4); r.go(1); r.write(24, 2);
  const left = r.read(41)[0]; r.go(5);
  assert.strictEqual(r.read(24)[0], 2);
  assert.strictEqual(r.read(41)[0], left);
  r.write(25, 2);
  assert.deepStrictEqual([r.read(38)[0], r.read(24)[0], r.read(25)[0]], [2, 2, 0]);
  r.write(24, 4); r.write(25, 2);
  assert.strictEqual(r.read(38)[0], 2, 'only works in hold');
});

test('wait for a digital input holds the step', () => {
  const r = rig();
  download(r, header(1), [step({ 1: 5, 2: 1, 4: 1 << 7 })]); // digital input 3
  r.go(5); r.write(24, 4); r.go(10);
  assert.deepStrictEqual([r.read(24)[0], r.read(42)[0], r.read(43)[0]], [16, 8192, 30]);
  r.dev.action('digital', { input: 3, on: true }); r.go(6);
  assert.strictEqual(r.read(24)[0], 0);
});

test('skipped steps and a 15 second gap abandon a download', () => {
  const r = rig();
  r.send(EZT.writeManyRequest(1, 200, header(3))); r.go(1);
  isException(r.send(EZT.writeManyRequest(1, 230, step({}))), 2);
  r.send(EZT.writeManyRequest(1, 200, header(3))); r.go(16);
  isException(r.send(EZT.writeManyRequest(1, 215, step({}))), 2);
});

test('alarms trip, latch and reset', () => {
  const r = rig();
  r.write(69, 200); r.write(67, 1); r.write(66, 1); r.go(1);
  assert.strictEqual(r.read(56)[0], 1);
  r.write(69, 1000); r.go(1);
  assert.strictEqual(r.read(56)[0], 1, 'latched');
  r.write(54, 1); r.go(1);
  assert.strictEqual(r.read(56)[0], 0);
});

test('faults', () => {
  const r = rig();
  r.dev.action('faults', { mode: 'badcrc', every: 2, delay: 0 });
  assert.ok(EZT.crcOk(r.send(EZT.readRequest(1, 61, 1))));
  assert.ok(!EZT.crcOk(r.send(EZT.readRequest(1, 61, 1))));
  r.dev.action('faults', { mode: 'silent', every: 1, delay: 0 });
  assert.strictEqual(r.send(EZT.readRequest(1, 61, 1)), null);
});

test('Modbus TCP carries the same requests', () => {
  const r = rig(), req = EZT.toTcp(EZT.readRequest(1, 61, 1), 0x1234);
  assert.strictEqual(EZT.hex(req), '12 34 00 00 00 06 01 03 00 3D 00 01');
  const resp = r.dev.handleTcp(req).response;
  assert.strictEqual(EZT.hex(resp), '12 34 00 00 00 05 01 03 02 00 E6');
  assert.strictEqual(EZT.describe(resp, { kind: 'response', request: req, protocol: 'tcp' }).values[0].text, '23.0');
  assert.strictEqual(EZT.hex(r.dev.handleTcp(EZT.toTcp(EZT.writeRequest(1, 61, 1), 1)).response), '00 01 00 00 00 03 01 86 02');
  assert.strictEqual(r.dev.handleTcp(EZT.toTcp(EZT.readRequest(2, 61, 1), 1)).response, null);
  assert.strictEqual(r.dev.handleTcp(req.slice(0, 11)).response, null);
  r.dev.action('faults', { mode: 'badcrc', every: 1, delay: 0 });
  assert.strictEqual(EZT.hex(r.dev.handleTcp(req).response), EZT.hex(resp));
});

test('assembler joins split messages and splits joined ones', () => {
  const a = new EZT.Assembler(), one = EZT.readRequest(1, 61, 1), many = EZT.writeManyRequest(1, 200, header(1));
  assert.deepStrictEqual(a.push(one.slice(0, 3)), []);
  assert.deepStrictEqual(a.push(one.slice(3).concat(many)), [one, many]);
  a.push([1, 4, 0]);
  assert.deepStrictEqual(a.flush(), [[1, 4, 0]]);
  assert.deepStrictEqual(a.push(one), [one]);
});

test('describe labels every byte', () => {
  const req = EZT.readRequest(1, 60, 2);
  const d = EZT.describe(EZT.parseHex('01 03 04 01 90 01 48 FA 44'), { kind: 'response', request: req });
  assert.deepStrictEqual(d.values.map((v) => v.text), ['40.0', '32.8']);
  assert.strictEqual(d.parts.reduce((n, p) => n + p.bytes.length, 0), 9);
  assert.match(EZT.describe(EZT.parseHex('01 03 00 3D 00 01 00 00')).problems[0], /15 C6/);
});
