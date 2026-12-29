/*
 * EZT-570S / EZT-580S register map.
 *
 * Source: CSZ "EZT-570S User Communication Reference Manual", Rev C.
 * This is the only copy of the map: the website, the browser simulator and the
 * desktop simulator all read this file.
 *
 * Fields: addr, name, access ("R" | "W" | "R/W"), group, and optionally
 *   scale   raw value = real value x scale
 *   min/max limits in real units
 *   unit    display unit
 *   values  { raw: meaning } for registers that hold one of a list of values
 *   bits    { bit: meaning } for registers where each bit is a separate flag
 *   packed  [high byte, low byte] meanings
 *   ascii   true when the register holds two characters, first one in the low byte
 *   note    extra help
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EZTRegisters = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var TEMP = { scale: 10, min: -3276.8, max: 3276.7 };
  var DOW = '0 = Sunday … 6 = Saturday';
  var YM = ['Year (0–99)', 'Month (1–12)'];
  var DD = ['Day (1–31)', 'Day of week (' + DOW + ')'];
  var HM = ['Hours (0–23)', 'Minutes (0–59)'];

  var ALARM_TYPE = { 0: 'Alarm off', 1: 'Absolute high', 5: 'Absolute low', 7: 'Absolute high and low', 24: 'Deviation high', 40: 'Deviation low', 56: 'Deviation high and low' };
  var MONITOR_ALARM_TYPE = { 0: 'Alarm off', 1: 'Absolute high', 5: 'Absolute low', 7: 'Absolute high and low' };
  var ALARM_MODES = { 0: 'Latching alarm', 1: 'Reverse output (open on alarm)', 4: 'Audible alarm on', 5: 'Shut down on alarm' };
  var ALARM_OUTPUT = { 0: 'No output' };
  var EVENTS_CUSTOMER = {};
  var i, n;
  for (i = 0; i < 15; i++) {
    ALARM_OUTPUT[1 << i] = 'Digital output (customer event) ' + (i + 1);
    EVENTS_CUSTOMER[i] = 'Customer event ' + (i + 1);
  }
  var EVENTS_CHAMBER = {
    0: 'Event 1: Chamber on', 1: 'Event 2: Humidity', 2: 'Event 3: Aux cool', 3: 'Event 4: Purge', 4: 'Event 5: Altitude',
    5: 'Event 6: not used', 6: 'Event 7: not used', 7: 'Event 8: not used', 8: 'Event 9: Initiate defrost', 9: 'Event 10: Product control',
    10: 'Event 11: Remote set point 1', 11: 'Event 12: Remote set point 2', 12: 'Event 13: Remote set point 3', 13: 'Event 14: Remote set point 4', 14: 'Event 15: Remote set point 5'
  };
  var SENSOR_BREAK = {}, INPUT_ALARM = {}, WAIT = { 0: 'Not waiting' };
  for (i = 0; i < 13; i++) {
    SENSOR_BREAK[i] = 'Input ' + (i + 1) + ' sensor break';
    INPUT_ALARM[i] = 'Input ' + (i + 1) + ' alarm';
    WAIT[1 << i] = 'Waiting for input ' + (i + 1);
  }
  SENSOR_BREAK[14] = 'Loop communications failure';
  WAIT[8192] = 'Waiting for digital input';

  var list = [];
  function add(addr, name, access, group, extra) {
    var r = { addr: addr, name: name, access: access, group: group };
    for (var k in extra || {}) r[k] = extra[k];
    list.push(r);
  }
  function ext(base, more) {
    var o = {}, k;
    for (k in base) o[k] = base[k];
    for (k in more) o[k] = more[k];
    return o;
  }

  var S = 'System';
  add(0, 'System mode', 'R/W', S, { bits: { 0: 'Controller online' }, note: 'Set by the controller. Do not write it: turning the online bit off shuts the system down.' });
  add(1, 'Clock: year / month', 'R', S, { packed: YM });
  add(2, 'Clock: day / day of week', 'R', S, { packed: DD });
  add(3, 'Clock: hours / minutes', 'R', S, { packed: HM });
  add(4, 'Clock: seconds', 'R', S, { min: 0, max: 59, unit: 's' });
  add(5, 'Power recovery mode', 'R/W', S, { values: { 0: 'Continue', 1: 'Hold', 2: 'Off', 4: 'Start over', 8: 'Resume' } });
  add(6, 'Power recovery time', 'R/W', S, { min: 0, max: 32767, unit: 's' });
  add(7, 'Defrost operating mode', 'R/W', S, { values: { 0: 'Disabled', 1: 'Manual', 2: 'Auto' } });
  add(8, 'Defrost temperature set point', 'R/W', S, TEMP);
  add(9, 'Defrost interval', 'R/W', S, { min: 0, max: 32767, unit: 'min' });
  add(10, 'Defrost status', 'R', S, { values: { 0: 'Inactive', 1: 'In defrost', 2: 'In prechill' } });
  add(11, 'Time until next defrost', 'R', S, { min: 0, max: 32767, unit: 'min' });
  add(12, 'Product control', 'R', S, { note: 'The Rev C manual does not list the values for this register.' });
  add(13, 'Product control upper set point', 'R/W', S, TEMP);
  add(14, 'Product control lower set point', 'R/W', S, TEMP);
  add(15, 'Condensation control', 'R/W', S, { values: { 0: 'Off', 1: 'On' } });
  add(16, 'Condensation control monitor mode', 'R/W', S, { note: 'The Rev C manual prints two different value lists for this register: 0, 1, 2, 5, 6 (off, deviation, process, …) and 1, 2, 4, 8 (single, lowest, highest, average). Check your controller before writing it.' });
  add(17, 'Condensation control input selection', 'R/W', S, { bits: { 0: 'Product', 1: 'PV1', 2: 'PV2', 3: 'PV3', 4: 'PV4', 5: 'PV5', 6: 'PV6', 7: 'PV7', 8: 'PV8' } });
  add(18, 'Condensation control ramp rate limit', 'R/W', S, { scale: 10, min: 0, max: 18, note: '0 to 10.0 when the controller is set to °C, 0 to 18.0 when set to °F.' });
  add(19, 'Condensation control dewpoint limit', 'R', S, TEMP);
  add(20, 'Condensation control actual dewpoint', 'R', S, TEMP);
  add(21, 'Chamber light', 'R/W', S, { values: { 0: 'Off', 1: 'On' } });
  add(22, 'Chamber events', 'R/W', S, { bits: EVENTS_CHAMBER, note: 'Event names are for standard temperature, humidity and altitude chambers. Thermal shock models use other names. Read the register first and change only the bit you need.' });
  add(23, 'Customer events', 'R/W', S, { bits: EVENTS_CUSTOMER, note: 'Read the register first and change only the bit you need.' });

  var P = 'Program status';
  add(24, 'Program control / status', 'R/W', P, { values: { 0: 'Stop', 1: 'Stop, all off', 2: 'Hold', 4: 'Run / resume', 8: 'Autostart (status only)', 16: 'Wait (status only)', 32: 'Ramp (status only)', 64: 'Soak (status only)', 128: 'Guaranteed soak (status only)' }, writable: [0, 1, 2, 4], note: 'Write 0, 1, 2 or 4. The controller sets the other values.' });
  add(25, 'Program advance', 'R/W', P, { values: { 0: 'None', 1: 'Previous step', 2: 'Next step' }, writable: [1, 2] });
  for (i = 0; i < 5; i++) add(26 + i, 'Program name, characters ' + (2 * i + 1) + ' and ' + (2 * i + 2), 'R', P, { ascii: true, note: 'First character in the low byte. Unused positions are spaces.' });
  add(31, 'Program started: year / month', 'R', P, { packed: YM });
  add(32, 'Program started: day / day of week', 'R', P, { packed: DD });
  add(33, 'Program started: hours / minutes', 'R', P, { packed: HM });
  add(34, 'Estimated end: year / month', 'R', P, { packed: YM });
  add(35, 'Estimated end: day / day of week', 'R', P, { packed: DD });
  add(36, 'Estimated end: hours / minutes', 'R', P, { packed: HM });
  add(37, 'Program start step', 'W', P, { min: 1, max: 99 });
  add(38, 'Current step', 'R', P, { min: 1, max: 99 });
  add(39, 'Last step', 'R', P, { min: 1, max: 99 });
  add(40, 'Time left in step: hours', 'R', P, { min: 0, max: 999, unit: 'h' });
  add(41, 'Time left in step: minutes / seconds', 'R', P, { packed: ['Minutes (0–59)', 'Seconds (0–59)'] });
  add(42, 'Program wait status', 'R', P, { values: WAIT });
  add(43, 'Wait set point (or digital input number)', 'R', P, TEMP);
  add(44, 'Current step: jump-to step', 'R', P, { min: 1, max: 99 });
  add(45, 'Current step: cycles remaining', 'R', P, { min: 0, max: 999 });
  for (i = 1; i <= 5; i++) add(45 + i, 'Loop ' + i + ' target set point', 'R', P, TEMP);
  add(51, 'Last jump made from step', 'R', P, { min: 1, max: 99 });
  add(52, 'Last jump made to step', 'R', P, { min: 1, max: 99 });
  add(53, 'Total jumps made', 'R', P, { min: 0, max: 32767 });

  var A = 'Alarms';
  add(54, 'Alarm reset', 'W', A, { values: { 1: 'Alarm reset (silence)', 2: 'Pumpdown reset' } });
  add(55, 'Input alarm status', 'R', A, { bits: SENSOR_BREAK });
  add(56, 'Loop / monitor alarm status', 'R', A, { bits: INPUT_ALARM });
  add(57, 'Chamber critical alarms', 'R', A, { bits: { 0: 'Heater high limit (plenum A)', 1: 'External product safety', 2: 'Boiler over-temperature (plenum A)', 3: 'Boiler low water (plenum A)', 4: 'Dehumidifier fault (system B boiler over-temperature)', 5: 'Motor overload (plenum A)', 6: 'Fluid system high limit (plenum B heater high limit)', 7: 'Fluid system high pressure (plenum B motor overload)', 8: 'Fluid system low flow', 9: 'Door open', 10: 'System B boiler low water', 12: 'Emergency stop', 13: 'Power failure', 14: 'Transfer error' } });
  add(58, 'Refrigeration alarms', 'R', A, { bits: { 0: 'System 1(A) high/low pressure', 1: 'System 1(A) low oil pressure', 2: 'System 1(A) discharge temperature', 3: 'System 1(A) protection module', 4: 'Pumpdown disabled', 5: 'System 1(A) floodback monitor', 8: 'System 2(B) high/low pressure', 9: 'System 2(B) low oil pressure', 10: 'System 2(B) discharge temperature', 11: 'System 2(B) protection module', 13: 'System B floodback monitor' } });
  add(59, 'System status', 'R', A, { bits: { 0: 'Humidity water reservoir low', 1: 'Humidity disabled (temperature out of range)', 2: 'Humidity high dewpoint limit', 3: 'Humidity low dewpoint limit', 4: 'Door open', 5: 'Vibration door switch bypass (battery backup off / battery fail)', 6: 'Vibration inhibit', 7: 'Vibration enable', 8: 'Service air circulators', 9: 'Service heating/cooling system', 10: 'Service humidity system', 11: 'Service purge system', 12: 'Service altitude system', 13: 'Service transfer mechanism' } });

  for (n = 1; n <= 5; n++) {
    var b = 60 + 12 * (n - 1), G = 'Loop ' + n, L = 'Loop ' + n + ' ';
    add(b, L + 'set point', 'R/W', G, TEMP);
    add(b + 1, L + 'process value', 'R', G, TEMP);
    add(b + 2, L + 'output %', 'R', G, { scale: 100, min: -100, max: 100, unit: '%', note: 'The manual gives the range as -100.00 to 100.00 without a scaling example. This site assumes two implied decimals.' });
    add(b + 3, L + 'autotune', 'R/W', G, { values: { 0: 'Off (status only)', 1: 'Start autotune', 2: 'In progress (status only)', 4: 'Cancel autotune' }, writable: [1, 4] });
    add(b + 4, L + 'upper set point limit', 'R/W', G, TEMP);
    add(b + 5, L + 'lower set point limit', 'R/W', G, TEMP);
    add(b + 6, L + 'alarm type', 'R/W', G, { values: ALARM_TYPE });
    add(b + 7, L + 'alarm modes', 'R/W', G, { bits: ALARM_MODES });
    add(b + 8, L + 'alarm output', 'R/W', G, { values: ALARM_OUTPUT });
    add(b + 9, L + 'high alarm set point', 'R/W', G, TEMP);
    add(b + 10, L + 'low alarm set point', 'R/W', G, TEMP);
    add(b + 11, L + 'alarm differential', 'R/W', G, ext(TEMP, { min: 0 }));
  }
  for (n = 1; n <= 8; n++) {
    var m = 120 + 7 * (n - 1), H = 'Monitor ' + n, M = 'Monitor ' + n + ' ';
    add(m, M + 'process value', 'R', H, TEMP);
    add(m + 1, M + 'alarm type', 'R/W', H, { values: MONITOR_ALARM_TYPE });
    add(m + 2, M + 'alarm modes', 'R/W', H, { bits: ALARM_MODES });
    add(m + 3, M + 'alarm output', 'R/W', H, { values: ALARM_OUTPUT });
    add(m + 4, M + 'high alarm set point', 'R/W', H, TEMP);
    add(m + 5, M + 'low alarm set point', 'R/W', H, TEMP);
    add(m + 6, M + 'alarm differential', 'R/W', H, ext(TEMP, { min: 0 }));
  }
  add(179, 'Program step time addition', 'W', P, { min: 0, max: 32767, unit: 'min', note: 'Adds time to the current step.' });
  add(180, 'Program download / offline', 'R', P, { values: { 0: 'Online', 1: 'Offline / downloading program' }, note: 'Wait for 0 before you download a program or write any register.' });

  // Program download block. Offsets are from the start of each 15-register record.
  var header = [
    { off: 0, name: 'Autostart', values: { 0: 'Off', 1: 'By date', 2: 'By day' } },
    { off: 1, name: 'Autostart year / month', packed: YM },
    { off: 2, name: 'Autostart day / day of week', packed: DD },
    { off: 3, name: 'Autostart hours / minutes', packed: HM },
    { off: 4, name: 'Program name, characters 1 and 2', ascii: true },
    { off: 5, name: 'Program name, characters 3 and 4', ascii: true },
    { off: 6, name: 'Program name, characters 5 and 6', ascii: true },
    { off: 7, name: 'Program name, characters 7 and 8', ascii: true },
    { off: 8, name: 'Program name, characters 9 and 10', ascii: true },
    { off: 9, name: 'Total number of steps', min: 1, max: 99 }
  ];
  for (i = 1; i <= 5; i++) header.push({ off: 9 + i, name: 'Guaranteed soak band, loop ' + i, scale: 10, min: 0, max: 3276.7 });
  var GS = {};
  for (i = 0; i < 5; i++) GS[i] = 'Guaranteed soak, loop ' + (i + 1);
  for (i = 0; i < 8; i++) GS[5 + i] = 'Wait for digital input ' + (i + 1);
  var step = [
    { off: 0, name: 'Step time: hours', min: 0, max: 9999, unit: 'h' },
    { off: 1, name: 'Step time: minutes / seconds', packed: ['Minutes (0–59)', 'Seconds (0–59)'] },
    { off: 2, name: 'Chamber events', bits: EVENTS_CHAMBER },
    { off: 3, name: 'Customer events', bits: EVENTS_CUSTOMER },
    { off: 4, name: 'Guaranteed soak / wait for digital input', bits: GS, note: 'Only one digital input wait is allowed per step.' },
    { off: 5, name: 'Wait for loop', values: { 0: 'Off', 1: 'Loop 1', 2: 'Loop 2', 4: 'Loop 3', 8: 'Loop 4', 16: 'Loop 5' } },
    { off: 6, name: 'Wait for monitor', values: { 0: 'Off', 1: 'Monitor 1', 2: 'Monitor 2', 4: 'Monitor 3', 8: 'Monitor 4', 16: 'Monitor 5', 32: 'Monitor 6', 64: 'Monitor 7', 128: 'Monitor 8' } },
    { off: 7, name: 'Wait-for set point', scale: 10, min: -3276.8, max: 3276.7 },
    { off: 8, name: 'Jump to step', min: 1, max: 99, note: 'The manual gives 1 to 99. The simulator treats 0 as "no jump".' },
    { off: 9, name: 'Jump cycles', min: 0, max: 999 }
  ];
  for (i = 1; i <= 5; i++) step.push({ off: 9 + i, name: 'Loop ' + i + ' set point', scale: 10, min: -3276.8, max: 3276.7 });

  var byAddr = {};
  list.sort(function (x, y) { return x.addr - y.addr; });
  list.forEach(function (r) { byAddr[r.addr] = r; });

  return {
    list: list, byAddr: byAddr, header: header, step: step,
    LAST_CONTROL: 180, PROGRAM_FIRST: 200, PROGRAM_LAST: 1699, RECORD: 15,
    /** Definition for any address, including the program download block. */
    find: function (addr) {
      if (byAddr[addr]) return byAddr[addr];
      if (addr < 200 || addr > 1699) return null;
      var rec = Math.floor((addr - 200) / 15), off = (addr - 200) % 15;
      var d = rec === 0 ? header[off] : step[off], o = { addr: addr, access: 'W' };
      for (var k in d) o[k] = d[k];
      o.group = rec === 0 ? 'Program header' : 'Program step ' + rec;
      return o;
    }
  };
});
