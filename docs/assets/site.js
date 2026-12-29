/* Shared page parts: header, footer, copy buttons and message display. */
(function () {
  'use strict';
  var REPO = 'https://github.com/jschndlr/ezt-comms';
  var PAGES = [['connect.html', 'Get connected'], ['simulator.html', 'Simulator'], ['tools.html', 'Serial tools'], ['registers.html', 'Registers'], ['programs.html', 'Programs'], ['examples.html', 'Examples'], ['faq.html', 'FAQ']];
  var here = location.pathname.split('/').pop() || 'index.html';

  function el(tag, attrs) {
    var e = document.createElement(tag), k;
    for (k in attrs || {}) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] === true) e.setAttribute(k, '');
      else if (attrs[k] !== false && attrs[k] != null) e.setAttribute(k, attrs[k]);
    }
    for (var i = 2; i < arguments.length; i++) if (arguments[i] != null) e.append(arguments[i]);
    return e;
  }

  /** Show a message as labelled, coloured bytes. */
  function frame(bytes, opts) {
    var d = EZT.describe(bytes, opts), box = el('div', { class: 'frame' }), max = 24;
    d.parts.slice(0, max).forEach(function (p) {
      box.append(el('span', { class: p.role }, el('b', { text: EZT.hex(p.bytes) }), el('small', { text: p.label })));
    });
    if (d.parts.length > max) box.append(el('span', { class: 'address' }, el('b', { text: '…' }), el('small', { text: d.parts.length - max + ' more parts' })));
    return box;
  }
  window.EZTSite = { el: el, frame: frame, REPO: REPO };

  var nav = el('nav', { 'aria-label': 'Main' });
  PAGES.forEach(function (p) { nav.append(el('a', { href: p[0], 'aria-current': p[0] === here ? 'page' : null, text: p[1] })); });
  document.body.prepend(
    el('a', { class: 'skip', href: '#main', text: 'Skip to content' }),
    el('header', { class: 'site-head' }, el('div', { class: 'wrap' }, el('a', { class: 'brand', href: 'index.html', text: 'EZT communications' }), nav)));
  document.body.append(el('footer', { class: 'site-foot' }, el('div', { class: 'wrap' },
    el('p', { text: 'Register details come from the CSZ EZT-570S User Communication Reference Manual, Rev C. The EZT-580S uses the same registers. If this site and your manual disagree, follow your manual.' }),
    el('p', {}, el('a', { href: REPO, text: 'Files on GitHub' }), ' · ', el('a', { href: REPO + '/issues', text: 'Report a problem' })))));

  document.querySelectorAll('pre').forEach(function (pre) {
    var box = el('div', { class: 'code' });
    pre.replaceWith(box);
    box.append(pre, el('button', { class: 'small', type: 'button', text: 'Copy', onclick: function (e) {
      var b = e.target;
      navigator.clipboard.writeText(pre.textContent).then(function () { b.textContent = 'Copied'; }, function () { b.textContent = 'Press Ctrl+C'; getSelection().selectAllChildren(pre); });
      setTimeout(function () { b.textContent = 'Copy'; }, 1800);
    } }));
  });
})();
