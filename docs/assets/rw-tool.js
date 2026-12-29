/* Read and write registers. The website and the desktop program share it.
 * opts.address()        controller address or unit ID; throws if it is not valid
 * opts.exchange(rtu)    sends a request and resolves with
 *                       { sent, received, protocol }; received is null for no reply
 * opts.prefix           keeps element ids unique */
(function (root) {
  'use strict';
  var R = EZT.registers;
  function h(tag, attrs) {
    var e = document.createElement(tag), k;
    for (k in attrs || {}) { if (k === 'text') e.textContent = attrs[k]; else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]); }
    for (var i = 2; i < arguments.length; i++) if (arguments[i] != null) e.append(arguments[i]);
    return e;
  }

  /** A message as labelled, coloured bytes. */
  function frame(bytes, opts) {
    var d = EZT.describe(bytes, opts), box = h('div', { class: 'frame' }), max = 24;
    d.parts.slice(0, max).forEach(function (p) {
      box.append(h('span', { class: p.role }, h('b', { text: EZT.hex(p.bytes) }), h('small', { text: p.label })));
    });
    if (d.parts.length > max) box.append(h('span', { class: 'address' }, h('b', { text: '…' }), h('small', { text: d.parts.length - max + ' more parts' })));
    return box;
  }

  function mount(box, opts) {
    var id = opts.prefix || 'rw';
    var reg = h('input', { id: id + '-reg', list: id + '-list', value: '61', autocomplete: 'off' }), list = h('datalist', { id: id + '-list' });
    var n = h('input', { id: id + '-n', type: 'number', min: 1, max: 60, value: 1 }), repeat = h('input', { id: id + '-repeat', type: 'checkbox' });
    var value = h('input', { id: id + '-value', placeholder: '40.0' }), about = h('p'), status = h('p', { class: 'status', role: 'status' });
    var readBtn = h('button', { type: 'button', class: 'primary', text: 'Read', onclick: read }), writeBtn = h('button', { type: 'button', text: 'Write', onclick: write });
    var body = h('tbody'), table = h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Register' }), h('th', { text: 'Name' }), h('th', { text: 'Value' }), h('th', { text: 'Raw' }))), body), wire = h('div');
    table.hidden = true;
    R.list.forEach(function (r) { list.append(h('option', { value: r.addr + ' - ' + r.name })); });
    box.append(
      h('div', { class: 'row' }, h('label', { class: 'field grow' }, 'Register', reg), h('label', { class: 'field' }, 'How many', n), readBtn, h('label', { class: 'check' }, repeat, 'Repeat every second')),
      list, about,
      h('div', { class: 'row' }, h('label', { class: 'field' }, 'New value', value), writeBtn),
      status, h('div', { class: 'scroll' }, table), wire);

    function say(text, cls) { status.textContent = text; status.className = 'status ' + (cls || ''); }
    function register() {
      var m = reg.value.trim().match(/^([0-9]+)/), a = m ? +m[1] : NaN;
      if (!(a >= 0 && a <= 180)) throw new Error('Enter a register from 0 to 180, or pick one from the list.');
      return a;
    }
    async function exchange(req) {
      wire.replaceChildren(); table.hidden = true;
      var x = await opts.exchange(req), how = { kind: 'response', request: x.sent, protocol: x.protocol };
      wire.replaceChildren(h('p', { class: 'dir', text: 'Sent' }), frame(x.sent, { protocol: x.protocol }));
      if (!x.received) throw new Error('No reply. The controller also stays silent when the address is wrong.');
      wire.append(h('p', { class: 'dir', text: 'Received' }), frame(x.received, how));
      var d = EZT.describe(x.received, how), r;
      if (!d.crcOk) throw new Error(x.protocol === 'tcp' ? 'The reply is not a valid Modbus TCP message.' : 'The reply arrived damaged. Check the parity setting, the cable and nearby electrical noise.');
      r = x.protocol === 'tcp' ? EZT.fromTcp(x.received) : x.received;
      if (r[0] !== req[0] || (r[1] & 0x7F) !== req[1]) throw new Error('The reply does not match the request.');
      if (r[1] & 0x80) throw new Error('Refused: ' + (EZT.EXCEPTIONS[r[2]] || 'code ' + r[2]).toLowerCase() + '.');
      return d;
    }
    async function read() {
      try {
        var a = register(), c = Number(n.value);
        if (!(c >= 1 && c <= 60) || c !== Math.floor(c)) throw new Error('You can read 1 to 60 registers at a time.');
        if (a + c > 181) throw new Error('Only registers 0 to 180 can be read. Ask for ' + (181 - a) + ' or fewer.');
        var d = await exchange(EZT.readRequest(opts.address(), a, c));
        body.replaceChildren();
        d.values.forEach(function (v) {
          var def = R.find(v.addr);
          body.append(h('tr', {}, h('td', { class: 'num', text: v.addr }), h('td', { text: def ? def.name : 'Not listed' }), h('td', { text: v.text }), h('td', { class: 'num mono', text: v.raw + ' (' + EZT.hexWord(v.raw) + ')' })));
        });
        table.hidden = false;
        say('Read at ' + new Date().toLocaleTimeString() + '.', 'ok');
      } catch (e) { say(e.message, 'bad'); }
    }
    async function write() {
      try {
        var a = register(), d = R.byAddr[a], text = value.value.trim();
        if (!d || d.access === 'R') throw new Error('Register ' + a + ' cannot be written.');
        if (a === 0) throw new Error('This page does not write register 0, because clearing it shuts the system down.');
        if (!text || !isFinite(Number(text))) throw new Error('Enter a number.');
        var v = Number(text);
        if (d.min !== undefined && (v < d.min || v > d.max)) throw new Error('Enter a value from ' + d.min + ' to ' + d.max + '.');
        await exchange(EZT.writeRequest(opts.address(), a, EZT.encode(a, v)));
        say('Register ' + a + ' was written: ' + EZT.format(a, EZT.encode(a, v)) + '.', 'ok');
      } catch (e) { say(e.message, 'bad'); }
    }
    repeat.onchange = async function () {
      while (repeat.checked) {
        if (!readBtn.disabled) await read();
        await new Promise(function (ok) { setTimeout(ok, 1000); });
      }
    };
    reg.oninput = function () {
      var t = '';
      try {
        var a = register(), d = R.find(a);
        if (d) t = d.name + '. ' + (d.access === 'R' ? 'Read only.' : d.access === 'W' ? 'Write only.' : 'Can be read and written.') +
          (d.values ? ' Values: ' + (d.writable || Object.keys(d.values).slice(0, 8)).map(function (k) { return k + ' = ' + d.values[k]; }).join(', ') + '.' : d.bits ? ' Each bit is a separate flag. Write the sum of the bits you want on.' : d.scale && d.access !== 'R' ? ' Type the value with its decimal, such as 40.0.' : '');
        else t = 'This register is not in the manual.';
      } catch (e) { /* still typing */ }
      about.textContent = t;
    };
    reg.oninput();
    return {
      enable: function (canRead, canWrite) { readBtn.disabled = !canRead; writeBtn.disabled = !canWrite; },
      stop: function () { repeat.checked = false; }
    };
  }
  root.EZTReadWrite = { mount: mount, frame: frame };
})(globalThis);
