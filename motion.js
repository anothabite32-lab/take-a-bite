/* =====================================================================
   Take-a-Bite - motion layer (shared by every page)
   Progressive: if anything here fails, the page works exactly as before.
   ===================================================================== */
(function () {
  'use strict';
  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var reduce = !!(mq && mq.matches);
  var fine = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)').matches : false;
  var raf = window.requestAnimationFrame || function (f) { return setTimeout(f, 16); };
  var caf = window.cancelAnimationFrame || clearTimeout;

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }

  /* ---------- 7. icon morphing on the menu button ---------- */
  function bars() {
    $$('details.menu > summary').forEach(function (s) {
      if (s.querySelector('.m-bars')) return;
      var b = document.createElement('span');
      b.className = 'm-bars';
      b.innerHTML = '<i></i><i></i><i></i>';
      s.insertBefore(b, s.firstChild);
    });
  }

  /* ---------- 2. tab indicator ---------- */
  function tabPill() {
    var wrap = $('.cl-tabs');
    if (!wrap) return;
    var pill = $('.m-pill', wrap);
    if (!pill) { pill = document.createElement('div'); pill.className = 'm-pill'; wrap.appendChild(pill); }
    function place() {
      var on = $('.cl-tab.on', wrap);
      if (!on) { pill.style.width = '0px'; return; }
      pill.style.width = on.offsetWidth + 'px';
      pill.style.transform = 'translateX(' + on.offsetLeft + 'px)';
      pill.style.left = '0px';
    }
    place();
    window.addEventListener('resize', place);
    new MutationObserver(place).observe(wrap, { subtree: true, attributes: true, attributeFilter: ['class'] });
    setTimeout(place, 60);
  }

  /* ---------- 9. slide direction on the clinics views ---------- */
  var lastTab = -1;
  function slide() {
    var view = $('#view');
    if (!view) return;
    var tabs = $$('.cl-tab');
    var idx = 0;
    tabs.forEach(function (a, i) { if (a.classList.contains('on')) idx = i; });
    var dir = (lastTab >= 0 && idx < lastTab) ? 'back' : 'fwd';
    lastTab = idx;
    if (reduce) return;
    view.classList.remove('m-slide');
    void view.offsetWidth;
    view.setAttribute('data-dir', dir);
    view.classList.add('m-slide');
  }
  window.addEventListener('hashchange', function () { setTimeout(slide, 0); });

  /* ---------- 3. number counter ---------- */
  function fmt(n) { return Math.round(n).toLocaleString('en-US'); }

  function animateNumber(el, from, to) {
    if (reduce || from === to) { el.textContent = fmt(to); return; }
    var start = performance.now(), dur = 320, token = (el.__mTok || 0) + 1;
    el.__mTok = token;
    el.__mAnim = true;
    function step(now) {
      if (el.__mTok !== token) return;            /* interruptible */
      var p = Math.min(1, (now - start) / dur);
      var e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(from + (to - from) * e);
      if (p < 1) { raf(step); return; }
      el.__mAnim = false;
      el.textContent = fmt(to);
      var pend = el.__mPending;
      el.__mPending = null;
      if (pend != null && pend !== to) animateNumber(el, to, pend);
    }
    raf(step);
  }

  function counter() {
    var el = $('#qTotal');
    if (!el || el.__mBound) return;
    el.__mBound = true;
    var prev = Number(String(el.textContent).replace(/[^\d.-]/g, '')) || 0;
    new MutationObserver(function () {
      var now = Number(String(el.textContent).replace(/[^\d.-]/g, '')) || 0;
      if (el.__mAnim) { el.__mPending = now; return; }   /* do not fight our own frames */
      if (now === prev) return;
      var from = prev;
      prev = now;
      animateNumber(el, from, now);
    }).observe(el, { childList: true, characterData: true, subtree: true });
  }

  /* ---------- 6. mouse spotlight + 5. magnetic buttons ---------- */
  function pointerFx() {
    if (!fine || reduce) return;
    document.addEventListener('pointermove', function (e) {
      var card = e.target.closest && e.target.closest('.card, .tcard, .fact, .ac-card');
      if (card) {
        var r = card.getBoundingClientRect();
        card.style.setProperty('--mx', (e.clientX - r.left) + 'px');
        card.style.setProperty('--my', (e.clientY - r.top) + 'px');
      }
    }, { passive: true });

    $$('.btn').forEach(function (b) {
      if (b.__mMag) return;
      b.__mMag = true;
      b.addEventListener('pointermove', function (e) {
        var r = b.getBoundingClientRect();
        var dx = (e.clientX - (r.left + r.width / 2)) / r.width;
        var dy = (e.clientY - (r.top + r.height / 2)) / r.height;
        b.style.transform = 'translate(' + (dx * 3).toFixed(2) + 'px,' + (dy * 2).toFixed(2) + 'px)';
      });
      b.addEventListener('pointerleave', function () { b.style.transform = ''; });
    });
  }

  /* ---------- 8. expanding buttons: trailing arrow ---------- */
  function expandArrows() {
    $$('.btn').forEach(function (b) {
      if (b.__mArrow || b.querySelector('.m-arrow')) return;
      if (b.hasAttribute('data-no-arrow')) return;
      b.__mArrow = true;
      var s = document.createElement('span');
      s.className = 'm-arrow';
      s.textContent = '\u2192';
      b.appendChild(s);
    });
  }

  /* ---------- 4. expanding cards on the aftercare sections ---------- */
  function expanding() {
    $$('.ac-sec:not(.ac-red)').forEach(function (sec) {
      if (sec.__mExp) return;
      var h = sec.querySelector('h3');
      if (!h) return;
      sec.__mExp = true;
      var body = document.createElement('div');
      body.className = 'm-exp';
      while (h.nextSibling) body.appendChild(h.nextSibling);
      h.classList.add('m-exp-head');
      var caret = document.createElement('span');
      caret.className = 'm-caret';
      h.appendChild(caret);
      sec.appendChild(body);
      h.setAttribute('role', 'button');
      h.setAttribute('tabindex', '0');
      function toggle() {
        var open = !body.hidden;
        body.hidden = open;
        sec.classList.toggle('m-exp-open', !open);
        if (open) sec.classList.remove('m-exp-open'); else sec.classList.add('m-exp-open');
      }
      h.addEventListener('click', toggle);
      h.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    });
  }

  /* ---------- 10. animated sorting of the clinic list ---------- */
  var lastPos = {};
  function flipSort() {
    var list = $('#clinicList');
    if (!list) return;
    new MutationObserver(function () {
      var items = $$('.cl-item', list);
      items.forEach(function (it) {
        var key = it.getAttribute('data-code') || '';
        var r = it.getBoundingClientRect();
        var old = lastPos[key];
        if (old && !reduce) {
          var dy = old.top - r.top;
          if (Math.abs(dy) > 2) {
            it.style.transition = 'none';
            it.style.transform = 'translateY(' + dy + 'px)';
            raf(function () {
              it.style.transition = 'transform .26s cubic-bezier(.22,.61,.36,1)';
              it.style.transform = '';
            });
          }
        }
        lastPos[key] = { top: r.top };
      });
    }).observe(list, { childList: true });
  }

  /* ---------- 11. drag and drop on the quote lines ---------- */
  function dragRows() {
    var wrap = $('#qRows');
    if (!wrap) return;
    $$('.cl-row', wrap).forEach(function (row) {
      if (row.__mGrip) return;
      row.__mGrip = true;
      var g = document.createElement('span');
      g.className = 'm-grip m-drag';
      g.textContent = '\u283F';
      g.setAttribute('aria-label', 'Drag to reorder');
      row.insertBefore(g, row.firstChild);
      g.addEventListener('pointerdown', start);
    });
    function start(e) {
      if (reduce) return;
      var row = e.target.closest('.cl-row');
      if (!row) return;
      e.preventDefault();
      var startY = e.clientY, moved = false;
      row.classList.add('m-dragging');
      try { e.target.setPointerCapture(e.pointerId); } catch (err) {}
      function move(ev) {
        if (Math.abs(ev.clientY - startY) > 4) moved = true;
        var rows = $$('.cl-row', wrap);
        rows.forEach(function (r) { r.classList.remove('m-drop-line'); });
        var over = rows.filter(function (r) {
          var b = r.getBoundingClientRect();
          return ev.clientY >= b.top && ev.clientY <= b.bottom;
        })[0];
        if (over && over !== row) over.classList.add('m-drop-line');
        row.style.transform = 'translateY(' + (ev.clientY - startY) + 'px)';
      }
      function up(ev) {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        row.classList.remove('m-dragging');
        row.style.transform = '';
        var rows = $$('.cl-row', wrap);
        var target = rows.filter(function (r) { return r.classList.contains('m-drop-line'); })[0];
        rows.forEach(function (r) { r.classList.remove('m-drop-line'); });
        if (moved && target && target !== row) {
          var r = row.getBoundingClientRect(), t = target.getBoundingClientRect();
          if (r.top < t.top) target.parentNode.insertBefore(row, target.nextSibling);
          else target.parentNode.insertBefore(row, target);
          wrap.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    }
  }

  /* ---------- 13. animated undo ---------- */
  var toast = null, toastTimer = null;
  function undo(msg, onUndo) {
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'm-undo';
      toast.innerHTML = '<span></span><button type="button"></button>';
      document.body.appendChild(toast);
    }
    toast.querySelector('span').textContent = msg;
    var btn = toast.querySelector('button');
    btn.textContent = document.documentElement.lang === 'ar' ? '\u062a\u0631\u0627\u062c\u0639' : 'Undo';
    btn.onclick = function () { hide(); if (onUndo) onUndo(); };
    toast.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hide, 7000);
    function hide() { toast.classList.remove('on'); }
  }
  window.TBMotion = { undo: undo, reduce: reduce };

  /* ---------- run, and re-run when the clinics views re-render ---------- */
  function run() {
    bars(); tabPill(); counter(); expandArrows(); expanding(); dragRows();
  }
  function boot() {
    run();
    pointerFx();
    flipSort();
    var view = $('#view');
    if (view) {
      new MutationObserver(function () { run(); }).observe(view, { childList: true });
      setTimeout(slide, 80);
    }
    var list = $('#clinicList');
    if (list) setTimeout(flipSort, 100);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
