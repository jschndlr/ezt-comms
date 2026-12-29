/* The simulator's control panel. The website and the desktop program share it.
 * backend.snapshot(sinceLogId) and backend.action(name, args) return promises. */
(function (root) {
  'use strict';
  var LOOPS = ['Loop 1 (temperature)', 'Loop 2 (humidity)', 'Loop 3', 'Loop 4', 'Loop 5'];
  function h(tag, attrs) {
    var e = document.createElement(tag), k;
    for (k in attrs || {}) { if (k === 'text') e.textContent = attrs[k]; else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]); }
    for (var i = 2; i < arguments.length; i++) e.append(arguments[i]);
    return e;
  }

  function mount(box, backend) {
    var last = 0, R = EZT.registers, checks = [], fields = {};
    var status = h('p', { class: 'status', role: 'status' });
    function act(name, args, done) {
      return backend.action(name, args).then(function () { status.textContent = done || ''; status.className = 'status ok'; return refresh(); },
        function (e) { status.textContent = e.message; status.className = 'status bad'; });
    }

    var cards = LOOPS.map(function (name) {
      var pv = h('div', { class: 'pv' }), sp = h('div');
      return { el: h('div', { class: 'loop' }, h('h4', { text: name }), pv, sp), pv: pv, sp: sp };
    });
    var loops = h('div', { class: 'loops' });
    cards.forEach(function (c) { loops.append(c.el); });
    var program = h('p'), alarms = h('p');

    function num(id, label, min, max) {
      var i = h('input', { type: 'number', min: min, max: max, step: 1, id: 'sim-' + id });
      fields[id] = i;
      return h('label', { class: 'field' }, label, i);
    }
    var mode = h('select', { id: 'sim-mode' });
    [['none', 'Off'], ['silent', 'Do not reply'], ['badcrc', 'Reply with a wrong CRC'], ['exception1', 'Refuse: illegal command'], ['exception2', 'Refuse: illegal address'], ['exception3', 'Refuse: illegal value']]
      .forEach(function (o) { mode.append(h('option', { value: o[0], text: o[1] })); });
    function applyFaults() {
      return act('faults', { mode: mode.value, every: +fields.every.value, delay: +fields.delay.value }, mode.value === 'none' && !+fields.delay.value ? 'Faults are off.' : 'Fault settings applied.');
    }
    function switches(title, items) {
      var s = h('div', { class: 'switches' });
      items.forEach(function (it) {
        var c = h('input', { type: 'checkbox' });
        c.addEventListener('change', function () { it.set(c.checked); });
        checks.push({ box: c, on: it.on });
        s.append(h('label', { class: 'check' }, c, it.label));
      });
      return h('details', {}, h('summary', { text: title }), s);
    }
    function bitItems(reg) {
      return Object.keys(R.byAddr[reg].bits).map(function (b) {
        return { label: R.byAddr[reg].bits[b], on: function (s) { return s.regs[reg] & (1 << b); }, set: function (v) { act('bit', { register: reg, bit: +b, on: v }); } };
      });
    }
    var inputs = [];
    for (var i = 1; i <= 8; i++) (function (n) {
      inputs.push({ label: 'Digital input ' + n, on: function (s) { return s.digital & (1 << (n - 1)); }, set: function (v) { act('digital', { input: n, on: v }); } });
    })(i);
    var events = Object.keys(R.byAddr[22].bits).map(function (b) {
      return { label: R.byAddr[22].bits[b], on: function (s) { return s.regs[22] & (1 << b); }, set: function (v) { act('write', { register: 22, value: v ? latest.regs[22] | 1 << b : latest.regs[22] & ~(1 << b) }); } };
    });
    var log = h('ol', { class: 'log', 'aria-label': 'Messages', tabindex: '0' });

    box.append(
      loops, program, alarms,
      h('div', { class: 'row' },
        h('button', { type: 'button', text: 'Run program', onclick: function () { act('write', { register: 24, value: 4 }); } }),
        h('button', { type: 'button', text: 'Hold', onclick: function () { act('write', { register: 24, value: 2 }); } }),
        h('button', { type: 'button', text: 'Stop', onclick: function () { act('write', { register: 24, value: 0 }); } }),
        h('button', { type: 'button', text: 'Reset simulator', onclick: function () { act('reset', {}, 'Simulator reset.'); } })),
      h('div', { class: 'row' }, num('address', 'Controller address', 1, 247), num('speed', 'Speed (1 = real time)', 1, 600),
        h('button', { type: 'button', text: 'Apply', onclick: function () {
          act('address', { value: +fields.address.value }).then(function () { if (!status.classList.contains('bad')) act('speed', { value: +fields.speed.value }, 'Settings applied.'); });
        } })),
      status,
      h('h3', { text: 'Test how your software handles problems' }),
      h('div', { class: 'row' }, h('label', { class: 'field' }, 'Fault', mode), num('every', 'On every nth message', 1, 1000), num('delay', 'Reply delay (ms)', 0, 10000),
        h('button', { type: 'button', text: 'Apply fault', onclick: applyFaults })),
      switches('Chamber events', events), switches('Digital inputs', inputs),
      switches('Critical alarms', bitItems(57)), switches('Refrigeration alarms', bitItems(58)), switches('Sensor breaks', bitItems(55)), switches('System status', bitItems(59)),
      h('h3', { text: 'Messages' }), log);

    var latest = null, first = true;
    function show(s) {
      latest = s;
      cards.forEach(function (c, k) {
        var b = 60 + 12 * k;
        c.pv.textContent = EZT.format(b + 1, s.regs[b + 1]);
        c.sp.textContent = 'Set point ' + EZT.format(b, s.regs[b]);
      });
      var r = s.regs, st = r[24];
      program.textContent = 'Program "' + s.program + '": ' + (s.downloading ? 'receiving…' : r[180] ? 'loading…' : !st ? 'stopped' :
        EZT.format(24, st).replace(' (status only)', '').toLowerCase() + ', step ' + r[38] + ' of ' + r[39] + ', ' + r[40] + ' h ' + EZT.hi(r[41]) + ' min ' + EZT.lo(r[41]) + ' s left') + '.';
      var a = [55, 56, 57, 58].filter(function (n) { return r[n]; }).map(function (n) { return EZT.format(n, r[n]); });
      alarms.textContent = 'Alarms: ' + (a.join('; ') || 'none') + '.';
      alarms.style.color = a.length ? 'var(--bad)' : '';
      checks.forEach(function (c) { c.box.checked = !!c.on(s); });
      if (first) {
        fields.address.value = s.address; fields.speed.value = s.speed;
        mode.value = s.faults.mode; fields.every.value = s.faults.every; fields.delay.value = s.faults.delay;
        first = false;
      }
      s.log.forEach(function (e) {
        last = Math.max(last, e.id);
        var li = h('li', {}, h('time', { text: new Date(e.time).toLocaleTimeString() }), h('span', { class: e.level, text: e.text }));
        if (e.rx) li.append(h('code', { text: 'In   ' + e.rx }));
        if (e.tx) li.append(h('code', { text: 'Out  ' + e.tx }));
        log.prepend(li);
      });
      while (log.children.length > 200) log.lastChild.remove();
    }
    var busy = null;
    function refresh() {
      if (busy) return busy;
      busy = backend.snapshot(last).then(show, function () { status.textContent = 'The simulator is not running. Start it again and reload this page.'; status.className = 'status bad'; })
        .then(function () { busy = null; });
      return busy;
    }
    refresh();
    setInterval(refresh, 500);
  }

  /** Backend for a simulated controller living in this page. */
  function local(device) {
    var then = Date.now();
    setInterval(function () { var now = Date.now(); device.tick(Math.min(60, (now - then) / 1000)); then = now; }, 200);
    return {
      snapshot: function (since) { return Promise.resolve(device.snapshot(since)); },
      action: function (name, args) { return new Promise(function (ok) { device.action(name, args); ok(); }); }
    };
  }
  root.EZTPanel = { mount: mount, local: local };
})(globalThis);
