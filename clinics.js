/* =====================================================================
   Take-a-Bite - Clinics app (Quote / Risk check / Aftercare)
   One page, no backend, no login. Everything a patient types stays in
   the browser; the only thing that ever leaves is what WhatsApp carries
   or what the encrypted fragment in the invoice link carries.
   ===================================================================== */
(function () {
  'use strict';

  var NS = 'tab.v2';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var S = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };

  /* ---------------- language ---------------- */
  var qs = new URLSearchParams(location.search);
  var lang = (qs.get('lang') || S.get(NS + '.lang') || 'en') === 'ar' ? 'ar' : 'en';
  function t(k) { var v = (T[lang] && T[lang][k] != null) ? T[lang][k] : T.en[k]; return v == null ? k : v; }
  function isPublic(c) { return !!(c && c.kind === 'public'); }
  // A clinic we list from its own published details but which has not signed up:
  // not a customer, so the patient-made disclaimer goes on every quote.
  function isListed(c) { return !!(c && c.kind === 'listed'); }
  function telLink(c) { return 'tel:' + String(c.phone || c.whatsapp || '').replace(/[^\d+]/g, ''); }
  function nm(c) { return lang === 'ar' ? (c.name_ar || c.name_en) : (c.name_en || c.name_ar); }

  /* ---------------- data ---------------- */
  var data = { version: '1.0.0', currency: 'EGP', fee_policy: { amount_egp: 15 }, clinics: [] };
  var clinics = [];
  var custom = S.get(NS + '.custom', {}) || {};

  function allClinics() {
    var out = clinics.slice();
    Object.keys(custom).forEach(function (k) { if (!out.some(function (c) { return c.code === k; })) out.push(custom[k]); });
    return out;
  }
  function findClinic(code) {
    if (!code) return null;
    var c = clinics.filter(function (x) { return x.code === code; })[0];
    return c || custom[code] || null;
  }
  function defaultClinic() {
    var real = clinics.filter(function (c) { return c.verified && c.locked_default; })[0];
    return real || clinics[0] || allClinics()[0] || null;
  }

  /* ---------------- active clinic ---------------- */
  var activeCode = qs.get('clinic') || S.get(NS + '.active') || null;
  var active = null;
  var locked = false;
  var drafts = {};          // per-clinic, memory only: {lines:[], disc:'', risk:{}}
  var invoice = null;       // {payload, token, fresh:true|false}

  function draftKey(code) { return NS + '.' + code + '.draft'; }

  function loadDraft(code) {
    if (drafts[code]) return drafts[code];
    var saved = S.get(draftKey(code), null);
    var d = { lines: [], disc: '', risk: {} };
    if (saved && saved.lines) {
      // only treatment lines and the discount are ever persisted - never a
      // patient name, phone or note.
      d.lines = saved.lines;
      d.disc = saved.disc || '';
    }
    drafts[code] = d;
    return d;
  }
  function saveDraft(code) {
    var d = drafts[code]; if (!d) return;
    S.set(draftKey(code), { lines: d.lines, disc: d.disc });
  }
  function draft() { return loadDraft(active.code); }

  /* ---------------- small helpers ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) {
    var v = Number(n || 0);
    return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  function digits(s) { return String(s || '').replace(/[^\d]/g, ''); }
  // Numbers and Latin runs inside Arabic text: keep them in one left-to-right run so the
  // bidi algorithm cannot move a '+' or a '-' to the wrong end.
  function ltr(x) { return '<bdi dir="ltr">' + esc(x) + '</bdi>'; }
  function waLink(number, text) {
    return 'https://wa.me/' + digits(number) + '?text=' + encodeURIComponent(text);
  }
  function initials(name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '--';
    return parts.slice(0, 2).map(function (p) { return p.charAt(0).toUpperCase(); }).join('.') + '.';
  }
  function quoteId() {
    var abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', s = '';
    var buf = new Uint8Array(4); (window.crypto || {}).getRandomValues && crypto.getRandomValues(buf);
    for (var i = 0; i < 4; i++) s += abc.charAt((buf[i] || Math.floor(Math.random() * 256)) % abc.length);
    return 'QT-' + s;
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.top = '-1000px';
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }
  function flash(el, msg) {
    if (!el) return;
    el.textContent = msg;
    setTimeout(function () { if (el.textContent === msg) el.textContent = ''; }, 2600);
  }

  /* ---------------- i18n strings (UI) ---------------- */
  var T = {
    en: {
      tabs_quote: 'Quote', tabs_risk: 'Risk check', tabs_after: 'Aftercare',
      search_ph: 'Search by clinic, area or code',
      unl_sum: 'Use an unlisted clinic', unl_name: 'Clinic name', unl_wa: 'WhatsApp number',
      unl_make: 'Create clinic link', unl_area: 'Area', unl_city: 'City (optional)', unl_made: 'Clinic link ready. Copy it and share it with the clinic.',
      unl_need: 'Enter the clinic name, the WhatsApp number and the area.',
      verified: 'Verified', lock_note: 'Locked to this clinic',
      switch_q: 'Switch clinic?',
      switch_body: 'This link is locked to CLINIC. Details already typed here stay with CLINIC and will not follow you.',
      no_clinic: 'Choose a clinic', clinic_list: 'Clinics', no_match: 'No clinic matches that.',
      unknown_clinic: 'That clinic link is not known here. Pick a clinic to continue.',

      q_title: 'The quote, on one page',
      q_sub: 'Fill it in with the patient in the chair, then send them a copy they can open and print.',
      q_patient: 'Patient name', q_patient_ph: 'As they want it on the invoice',
      q_phone: 'Phone', q_phone_ph: 'Optional',
      q_lines: 'Treatment', q_price_hint: 'Price in EGP, typed by the clinic',
      q_add: 'Add a line', q_notes: 'Notes', q_notes_ph: 'Anything the patient should see on the invoice',
      q_disc: 'Discount (EGP)', q_total: 'Total',
      q_fee: 'Free to use - 15 EGP platform fee applies only once a patient confirms/receives treatment.',
      q_submit: 'Generate encrypted invoice and send',
      q_err_lines: 'Add at least one treatment line.',
      q_err_price: 'Every line needs a price.',
      q_err_name: 'Add the patient name: the invoice is made out to them.',
      q_saved: 'Saved on this device. No name or phone is stored here.',
      q_draft: 'Draft kept on this device: treatment lines and discount only.',
      q_clear: 'Clear the form',

      inv_title: 'Invoice', inv_id: 'Quote ID', inv_date: 'Date', inv_to: 'For',
      inv_item: 'Treatment', inv_price: 'EGP', inv_sub: 'Subtotal', inv_disc: 'Discount', inv_total: 'Total',
      inv_fee: 'Free to use - 15 EGP platform fee applies only once a patient confirms/receives treatment.',
      inv_small: 'This is an estimate for the treatment listed above. It is not a diagnosis and not a contract. Prices change if the treatment plan changes. Anything the patient needs to know about risks, alternatives and aftercare comes from the dentist, not from this page.',
      inv_paid: 'InstaPay',
      inv_copy1: 'Copy 1 - Patient copy', inv_copy1_sub: 'Printable invoice and the encrypted link.',
      inv_copy2: 'Copy 2 - Clinic copy', inv_copy2_sub: 'WhatsApp to the clinic with the totals and the link.',
      inv_print: 'Print or save as PDF', inv_copy_link: 'Copy invoice link',
      inv_summary: 'Copy summary', inv_new: 'New quote',
      inv_copied: 'Copied.', inv_link_copied: 'Invoice link copied. Anyone with it can open the invoice.',
      inv_readonly: 'Read-only copy. Nothing here is stored on a server.',
      inv_keep: 'The invoice itself is in the link, encrypted. Keep the link to keep the invoice.',
      inv_nocrypto: 'This browser cannot make an encrypted invoice. Use a current Chrome, Safari, Edge or Firefox.',

      r_title: 'Risk check', r_sub: 'Three questions, then the clinic gets the answer on WhatsApp. Not a diagnosis.',
      r_name: 'Patient name', r_name_ph: 'So the clinic knows who is messaging',
      r_finish: 'Finish and send to the clinic',
      r_err: 'Answer all three questions.',
      r_err_name: 'Add the patient name.',
      r_result: 'Result', r_send: 'Send to the clinic on WhatsApp', r_copy: 'Copy instead',
      r_again: 'Start again',
      r_low_t: 'Low', r_mid_t: 'Mid', r_high_t: 'High',
      r_low: 'Nothing here reads as urgent. Book a normal appointment. If it changes, run the check again.',
      r_mid: 'Book within the next day or two. This is the kind of thing that gets harder to fix if it waits.',
      r_high: 'This reads as urgent. Call the clinic now. If you cannot reach them, find an emergency dentist today.',
      r_redflag_t: 'Go to A&E, not the clinic, if:',
      r_redflag: 'you are finding it hard to breathe, speak or swallow, or there is swelling around your eye, or swelling spreading into your neck or under the jaw, or you cannot open your mouth.',
      r_copied: 'Message copied. Paste it to the clinic.',
      r_note: 'The clinic sees your name, your three answers and the level. Nothing is stored on this site.',

      a_title: 'Aftercare', a_sub: 'One link per procedure. Send the link instead of explaining twice.',
      a_open: 'Open', a_back: 'All aftercare', a_do: 'Do', a_dont: "Don't",
      a_tl: 'What to expect', a_red: 'Call the clinic if', a_src: 'Where this comes from',
      a_copy: 'Copy aftercare link', a_copied: 'Link copied.',
      a_wa: 'Message the clinic', a_print: 'Print this sheet',
      a_src_note: 'Written from NHS and American Dental Association patient guidance. Your dentist\'s own instructions come first.',
      a_note: 'This sheet is general aftercare, not advice for your case.',
      powered: 'Powered by',
      p_none: 'No clinic selected.'
    },
    ar: {
      tabs_quote: 'عرض السعر', tabs_risk: 'تقييم الحالة', tabs_after: 'ما بعد العلاج',
      search_ph: 'ابحث بالاسم أو المنطقة أو الكود',
      unl_sum: 'عيادة غير موجودة في القائمة', unl_name: 'اسم العيادة', unl_wa: 'رقم واتساب',
      unl_make: '\u0623\u0646\u0634\u0626 \u0631\u0627\u0628\u0637 \u0627\u0644\u0639\u064a\u0627\u062f\u0629', unl_area: '\u0627\u0644\u0645\u0646\u0637\u0642\u0629', unl_city: '\u0627\u0644\u0645\u062f\u064a\u0646\u0629 (\u0627\u062e\u062a\u064a\u0627\u0631\u064a)', unl_made: 'الرابط جاهز. انسخه وأرسله للعيادة.',
      unl_need: '\u0627\u0643\u062a\u0628 \u0627\u0633\u0645 \u0627\u0644\u0639\u064a\u0627\u062f\u0629 \u0648\u0631\u0642\u0645 \u0648\u0627\u062a\u0633\u0627\u0628 \u0648\u0627\u0644\u0645\u0646\u0637\u0642\u0629.',
      verified: 'موثّقة', lock_note: 'مقفول على هذه العيادة',
      switch_q: 'تبديل العيادة؟',
      switch_body: 'هذا الرابط مقفول على CLINIC. ما كُتب هنا يبقى مع CLINIC ولا ينتقل معك.',
      no_clinic: 'اختر عيادة', clinic_list: 'العيادات', no_match: 'لا توجد عيادة مطابقة.',
      unknown_clinic: 'رابط العيادة غير معروف هنا. اختر عيادة للمتابعة.',

      q_title: 'عرض السعر في صفحة واحدة',
      q_sub: 'املأه والمريض أمامك، ثم أرسل له نسخة يفتحها ويطبعها.',
      q_patient: 'اسم المريض', q_patient_ph: 'كما يريده على الفاتورة',
      q_phone: 'رقم الهاتف', q_phone_ph: 'اختياري',
      q_lines: 'العلاج', q_price_hint: 'السعر بالجنيه، تكتبه العيادة',
      q_add: 'أضف سطراً', q_notes: 'ملاحظات', q_notes_ph: 'ما يجب أن يراه المريض على الفاتورة',
      q_disc: 'الخصم (جنيه)', q_total: 'الإجمالي',
      q_fee: 'مجاني للاستخدام - تُطبَّق رسوم منصة 15 جنيهاً فقط عند تأكيد المريض أو استلامه للعلاج.',
      q_submit: 'أنشئ فاتورة مشفّرة وأرسلها',
      q_err_lines: 'أضف سطر علاج واحداً على الأقل.',
      q_err_price: 'كل سطر يحتاج سعراً.',
      q_err_name: 'أضف اسم المريض: الفاتورة باسمه.',
      q_saved: 'محفوظ على هذا الجهاز. لا يُحفظ الاسم ولا الهاتف هنا.',
      q_draft: 'المسودة على هذا الجهاز: سطور العلاج والخصم فقط.',
      q_clear: 'تفريغ النموذج',

      inv_title: 'فاتورة', inv_id: 'رقم العرض', inv_date: 'التاريخ', inv_to: 'للمريض',
      inv_item: 'العلاج', inv_price: 'جنيه', inv_sub: 'المجموع', inv_disc: 'الخصم', inv_total: 'الإجمالي',
      inv_fee: 'مجاني للاستخدام - تُطبَّق رسوم منصة 15 جنيهاً فقط عند تأكيد المريض أو استلامه للعلاج.',
      inv_small: 'هذا تقدير للعلاج المذكور أعلاه، وليس تشخيصاً ولا تعاقداً. تتغير الأسعار إذا تغيرت خطة العلاج. كل ما يخص المخاطر والبدائل وما بعد العلاج يأتي من الطبيب لا من هذه الصفحة.',
      inv_paid: 'إنستاباي',
      inv_copy1: 'النسخة 1 - نسخة المريض', inv_copy1_sub: 'فاتورة للطباعة والرابط المشفّر.',
      inv_copy2: 'النسخة 2 - نسخة العيادة', inv_copy2_sub: 'واتساب للعيادة بالإجمالي والرابط.',
      inv_print: 'اطبع أو احفظ PDF', inv_copy_link: 'انسخ رابط الفاتورة',
      inv_summary: 'انسخ الملخص', inv_new: 'عرض سعر جديد',
      inv_copied: 'تم النسخ.', inv_link_copied: 'تم نسخ رابط الفاتورة. من يملكه يستطيع فتحها.',
      inv_readonly: 'نسخة للقراءة فقط. لا شيء هنا محفوظ على أي سيرفر.',
      inv_keep: 'الفاتورة نفسها داخل الرابط، مشفّرة. احتفظ بالرابط لتحتفظ بالفاتورة.',
      inv_nocrypto: 'هذا المتصفح لا يستطيع إنشاء فاتورة مشفّرة. استخدم Chrome أو Safari أو Edge أو Firefox حديثاً.',

      r_title: 'تقييم الحالة', r_sub: 'ثلاثة أسئلة، ثم تصل الإجابة للعيادة على واتساب. هذا ليس تشخيصاً.',
      r_name: 'اسم المريض', r_name_ph: 'حتى تعرف العيادة من يراسلها',
      r_finish: 'أنهِ وأرسل للعيادة',
      r_err: 'أجب عن الأسئلة الثلاثة.',
      r_err_name: 'أضف اسم المريض.',
      r_result: 'النتيجة', r_send: 'أرسل للعيادة على واتساب', r_copy: 'أو انسخ الرسالة',
      r_again: 'ابدأ من جديد',
      r_low_t: 'منخفض', r_mid_t: 'متوسط', r_high_t: 'مرتفع',
      r_low: 'لا شيء هنا يبدو عاجلاً. احجز موعداً عادياً. إذا تغيّر الوضع، أعد التقييم.',
      r_mid: 'احجز خلال يوم أو يومين. هذا ما يصعب علاجه إذا انتظر.',
      r_high: 'الوضع عاجل. اتصل بالعيادة الآن. إن لم تصل إليها، ابحث عن طبيب أسنان طوارئ اليوم.',
      r_redflag_t: 'اذهب للطوارئ فوراً، لا للعيادة، إذا:',
      r_redflag: 'كنت تجد صعوبة في التنفس أو الكلام أو البلع، أو كان هناك تورّم حول العين، أو تورّم يمتد إلى الرقبة أو تحت الفك، أو لم تستطع فتح فمك.',
      r_copied: 'تم نسخ الرسالة. الصقها للعيادة.',
      r_note: 'ترى العيادة اسمك وإجاباتك الثلاثة والمستوى. لا شيء يُحفظ على هذا الموقع.',

      a_title: 'ما بعد العلاج', a_sub: 'رابط لكل إجراء. أرسل الرابط بدل الشرح مرتين.',
      a_open: 'افتح', a_back: 'كل صفحات ما بعد العلاج', a_do: 'افعل', a_dont: 'لا تفعل',
      a_tl: 'ما تتوقعه', a_red: 'اتصل بالعيادة إذا', a_src: 'المصدر',
      a_copy: 'انسخ رابط الصفحة', a_copied: 'تم نسخ الرابط.',
      a_wa: 'راسل العيادة', a_print: 'اطبع هذه الصفحة',
      a_src_note: 'مكتوبة من إرشادات المرضى لدى NHS وجمعية طب الأسنان الأمريكية. تعليمات طبيبك تسبقها دائماً.',
      a_note: 'هذه الصفحة إرشادات عامة، وليست نصيحة لحالتك.',
      powered: 'مدعوم من',
      p_none: 'لم تُختر عيادة.'
    }
  };

  /* ---------------- crypto: AES-GCM, key inside the #fragment ---------------- */
  var te = new TextEncoder(), td = new TextDecoder();
  function b64u(bytes) {
    var a = new Uint8Array(bytes), s = '';
    for (var i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(str) {
    var s = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), a = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a;
  }
  function canCrypto() { return !!(window.crypto && window.crypto.subtle && window.TextEncoder); }

  function seal(obj) {
    var key = crypto.getRandomValues(new Uint8Array(32));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return crypto.subtle.importKey('raw', key, { name: 'AES-GCM' }, false, ['encrypt']).then(function (k) {
      return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, te.encode(JSON.stringify(obj)));
    }).then(function (ct) {
      var all = new Uint8Array(iv.length + ct.byteLength);
      all.set(iv, 0); all.set(new Uint8Array(ct), iv.length);
      return b64u(all) + '.' + b64u(key);
    });
  }
  function unseal(token) {
    var parts = String(token).split('.');
    if (parts.length !== 2) return Promise.reject(new Error('bad token'));
    var all = unb64u(parts[0]), key = unb64u(parts[1]);
    var iv = all.slice(0, 12), ct = all.slice(12);
    return crypto.subtle.importKey('raw', key, { name: 'AES-GCM' }, false, ['decrypt']).then(function (k) {
      return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, k, ct);
    }).then(function (buf) { return JSON.parse(td.decode(buf)); });
  }

  /* ---------------- clinic switcher ---------------- */
  var btn = $('#clinicBtn'), panel = $('#clinicPanel'), listEl = $('#clinicList'), searchEl = $('#clinicSearch');

  function paintBar() {
    if (!active) {
      $('#clinicName').textContent = t('no_clinic');
      $('#clinicCode').textContent = '';
      $('#clinicAv').textContent = '--';
      btn.setAttribute('data-locked', '0');
      return;
    }
    $('#clinicName').textContent = nm(active);
    var sub = [active.code];
    if (active.area) sub.push(active.area);
    if (active.city) sub.push(active.city);
    $('#clinicCode').textContent = sub.join(' - ');
    $('#clinicAv').textContent = (active.code || '--').slice(0, 2).toUpperCase();
    btn.setAttribute('data-locked', locked ? '1' : '0');
    btn.title = locked ? t('lock_note') : '';
  }

  function paintNote() {
    var n = $('#clinicNote');
    if (!active) { n.hidden = true; return; }
    var msgs = [];
    if (isPublic(active)) {
      n.hidden = false;
      n.innerHTML = '<span>' + esc(t('pub_note')) + ' <a href="' + esc(active.source || '#') + '" target="_blank" rel="noopener">' + esc(t('source')) + ': ' + esc(String(active.source || '').replace(/^https?:\/\//, '').split('/')[0]) + '</a></span>';
      return;
    }
    if (isListed(active)) {
      if (!active.source) { n.hidden = true; return; }
      var host2 = String(active.source).replace(/^https?:\/\//, '').split('/')[0];
      n.hidden = false;
      n.className = 'cl-note cl-prov';
      n.innerHTML = '<a href="' + esc(active.source) + '" target="_blank" rel="noopener">' + esc(t('source')) + ': ' + esc(host2) + '</a>';
      return;
    }
    n.className = 'cl-note';
    if (active.verified) { n.hidden = true; return; }
    if (active.source) {
      var host = active.source.replace(/^https?:\/\//, '').split('/')[0];
      msgs.push(esc(t('public_note')) + ' <a href="' + esc(active.source) + '" target="_blank" rel="noopener">' + esc(t('source')) + ': ' + esc(host) + '</a>');
    } else if (active.custom) {
      msgs.push(esc(t('unl_note')));
    } else {
    }
    n.hidden = false;
    n.innerHTML = msgs.map(function (m) { return '<span>' + m + '</span>'; }).join(' ');
  }

  function renderList(filter) {
    var f = String(filter || '').trim().toLowerCase();
    var rows = allClinics().filter(function (c) {
      if (!f) return true;
      return [c.code, c.name_en, c.name_ar, c.area, c.city].join(' ').toLowerCase().indexOf(f) >= 0;
    });
    if (!rows.length) { listEl.innerHTML = '<li class="cl-empty">' + esc(t('no_match')) + '</li>'; return; }
    listEl.innerHTML = rows.map(function (c) {
      var on = active && c.code === active.code;
      var badge = isPublic(c) ? '<span class="cl-badge pub2">' + esc(t('pub_badge')) + '</span>'
        : c.verified ? '<span class="cl-badge ok">' + esc(t('verified')) + '</span>'
        : '';
      var meta = [c.code, c.area, c.city].filter(Boolean).join(' - ');
      return '<li><button class="cl-item' + (on ? ' on' : '') + '" data-code="' + esc(c.code) + '" type="button">' +
        '<span><span class="cl-iname">' + esc(nm(c)) + '</span><span class="cl-imeta">' + esc(meta) + '</span></span>' +
        badge + '</button></li>';
    }).join('');
  }

  function openPanel() {
    panel.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    renderList('');
    searchEl.value = '';
    setTimeout(function () { try { searchEl.focus(); } catch (e) {} }, 30);
  }
  function closePanel() { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); }

  function setClinic(code, opts) {
    var c = findClinic(code);
    if (!c) return;
    active = c;
    activeCode = code;
    formMemo = { name: '', phone: '', notes: '' };
    S.set(NS + '.active', code);
    locked = !!c.locked_default || !!(opts && opts.fromLink);
    try {
      var u = new URL(location.href);
      u.searchParams.set('clinic', code);
      if (lang === 'ar') u.searchParams.set('lang', 'ar'); else u.searchParams.delete('lang');
      u.hash = location.hash && /^#(i=|u=)/.test(location.hash) ? '' : location.hash;
      history.replaceState(null, '', u.toString());
    } catch (e) {}
    paintBar(); paintNote(); paintAccount(); closePanel();
    render();
  }

  function trySwitch(code) {
    if (!active || code === active.code) { setClinic(code); return; }
    if (locked) {
      var msg = t('switch_body').replace(/CLINIC/g, nm(active));
      if (!window.confirm(t('switch_q') + '\n\n' + msg)) return;
    }
    setClinic(code);
  }

  btn.addEventListener('click', function () { panel.hidden ? openPanel() : closePanel(); });
  searchEl.addEventListener('input', function () { renderList(searchEl.value); });
  listEl.addEventListener('click', function (e) {
    var b = e.target.closest('.cl-item');
    if (b) trySwitch(b.getAttribute('data-code'));
  });
  document.addEventListener('click', function (e) {
    if (panel.hidden) return;
    if (!panel.contains(e.target) && !btn.contains(e.target)) closePanel();
  });

  /* unlisted clinic */
  function customPayload(c) {
    return b64u(te.encode(JSON.stringify({ code: c.code, n: c.name_en, w: c.whatsapp, a: c.area || '', c: c.city || '' })));
  }

  function clinicJson(c) {
    return '{\n' +
      '  "code": "' + c.code + '",\n' +
      '  "name_en": "' + (c.name_en || '') + '",\n' +
      '  "name_ar": "' + (c.name_ar || c.name_en || '') + '",\n' +
      '  "area": "' + (c.area || '') + '",\n' +
      '  "city": "' + (c.city || '') + '",\n' +
      '  "whatsapp": "' + digits(c.whatsapp) + '",\n' +
      '  "instapay_handle": "",\n' +
      '  "verified": false,\n' +
      '  "locked_default": false\n' +
      '}';
  }

  function mailtoAdd(c) {
    var subject = 'Add my clinic to Take-a-Bite: ' + c.code;
    var body = 'Please add my clinic to the Take-a-Bite clinics list.\n\n' + clinicJson(c) +
      '\n\nClinic: ' + (c.name_en || '') + '\nWhatsApp: +' + digits(c.whatsapp) + '\n';
    return 'mailto:Anotha.bite32@gmail.com?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
  }

  $('#unlMake').addEventListener('click', function () {
    var name = ($('#unlName').value || '').trim();
    var wa = digits($('#unlWa').value);
    var area = ($('#unlArea').value || '').trim();
    var city = ($('#unlCity').value || '').trim();
    var msg = $('#unlMsg');
    if (!name || wa.length < 8 || !area) { msg.textContent = t('unl_need'); return; }
    var code = 'UL' + Math.random().toString(36).slice(2, 6).toUpperCase();
    var c = { code: code, name_en: name, name_ar: name, whatsapp: wa, area: area, city: city, instapay_handle: '', verified: false, locked_default: false, custom: true };
    custom[code] = c;
    S.set(NS + '.custom', custom);
    setClinic(code);
    var link = shareLink(code);
    msg.innerHTML =
      '<div style="font-weight:800;margin-bottom:4px">' + esc(t('unl_made')) + '</div>' +
      '<a href="' + esc(link) + '" style="word-break:break-all;font-size:.78rem">' + esc(link) + '</a>' +
      '<div class="cl-actions" style="margin-top:10px">' +
        '<button class="btn btn-primary btn-sm" id="unlCopyLink" type="button">' + esc(t('unl_copy_link')) + '</button>' +
        '<a class="btn btn-ghost btn-sm" id="unlMail" href="' + esc(mailtoAdd(c)) + '">' + esc(t('unl_mail')) + '</a>' +
      '</div>' +
      '<button class="btn btn-ghost btn-sm btn-block" id="unlCopyJson" type="button" style="margin-top:8px">' + esc(t('unl_copy_json')) + '</button>' +
      '<p class="cl-hint">' + esc(t('unl_mail_note')) + '</p>';
    var cl = $('#unlCopyLink');
    if (cl) cl.addEventListener('click', function () { copyText(link).then(function (ok) { flash(msg, ok ? t('a_copied') : link); }); });
    var cj = $('#unlCopyJson');
    if (cj) cj.addEventListener('click', function () { copyText(clinicJson(c)).then(function (ok) { flash(msg, ok ? t('inv_copied') : ''); }); });
    $('#unlName').value = ''; $('#unlWa').value = ''; $('#unlArea').value = ''; $('#unlCity').value = '';
  });

  function shareLink(code) {
    var c = findClinic(code);
    var u = new URL(location.origin + location.pathname);
    u.searchParams.set('clinic', code);
    if (c && c.custom) u.searchParams.set('u', customPayload(c));
    if (lang === 'ar') u.searchParams.set('lang', 'ar');
    return u.toString();
  }

  /* ---------------- language ---------------- */
  function applyLang() {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    S.set(NS + '.lang', lang);
    var pill = $('#langPill');
    pill.textContent = lang === 'ar' ? 'English' : 'العربية';
    pill.setAttribute('hreflang', lang === 'ar' ? 'en' : 'ar');
    pill.setAttribute('lang', lang === 'ar' ? 'en' : 'ar');
    var u = new URL(location.href);
    if (lang === 'ar') u.searchParams.delete('lang'); else u.searchParams.set('lang', 'ar');
    pill.href = u.pathname + u.search + u.hash;
    $('#langBtn').textContent = lang === 'ar' ? 'English' : 'العربية';
    $$('.cl-tab').forEach(function (a) {
      var k = a.getAttribute('data-tab');
      a.textContent = k === 'quote' ? t('tabs_quote') : k === 'risk' ? t('tabs_risk') : t('tabs_after');
    });
    searchEl.placeholder = t('search_ph');
    $('#unlSum').textContent = t('unl_sum');
    $('#lblUnlName').textContent = t('unl_name');
    $('#lblUnlWa').textContent = t('unl_wa');
    $('#lblUnlArea').textContent = t('unl_area');
    $('#lblUnlCity').textContent = t('unl_city');
    $('#unlMake').textContent = t('unl_make');
    paintBar(); paintNote();
  }
  $('#langBtn').addEventListener('click', function () {
    lang = lang === 'ar' ? 'en' : 'ar';
    applyLang();
    try {
      var u = new URL(location.href);
      if (lang === 'ar') u.searchParams.set('lang', 'ar'); else u.searchParams.delete('lang');
      history.replaceState(null, '', u.toString());
    } catch (e) {}
    render();
  });

  /* ---------------- quote ---------------- */
  var PRESETS = [
    { en: 'Consultation', ar: 'استشارة' },
    { en: 'Scaling', ar: 'تنظيف الجير' },
    { en: 'Composite filling', ar: 'حشو تجميلي' },
    { en: 'RCT', ar: 'علاج عصب' },
    { en: 'Extraction', ar: 'خلع' },
    { en: 'Crown', ar: 'تلبيسة' },
    { en: 'Implant', ar: 'زرعة' }
  ];

  function quoteTotal(d) {
    var sum = 0;
    (d.lines || []).forEach(function (l) { sum += Number(l.q || 0) || 0; });
    var disc = Number(d.disc || 0) || 0;
    return Math.max(0, sum - disc);
  }

  function rowHtml(l, i) {
    return '<div class="cl-row" data-i="' + i + '">' +
      '<input data-f="n" type="text" autocomplete="off" placeholder="' + esc(t('inv_item')) + '" value="' + esc(l.n || '') + '">' +
      '<input data-f="q" class="px" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="' + esc(l.q || '') + '">' +
      '<button class="cl-rm" type="button" data-rm="' + i + '" aria-label="Remove">×</button>' +
      '</div>';
  }

  var formMemo = { name: '', phone: '', notes: '' };

  function renderQuote() {
    var d = draft();
    while (d.lines.length < 3) d.lines.push({ n: '', q: '' });
    $('#view').innerHTML =
      '<div class="card">' +
        '<h1 class="cl-h1">' + esc(t('q_title')) + '</h1>' +
        '<p class="cl-sub">' + esc(t('q_sub')) + '</p>' +
        '<div class="cl-grid2">' +
          '<label class="field"><span>' + esc(t('q_patient')) + '</span><input id="qName" type="text" autocomplete="off" value="' + esc(formMemo.name) + '" placeholder="' + esc(t('q_patient_ph')) + '"></label>' +
          '<label class="field"><span>' + esc(t('q_phone')) + '</span><input id="qPhone" type="tel" dir="ltr" autocomplete="off" value="' + esc(formMemo.phone) + '" placeholder="' + esc(t('q_phone_ph')) + '"></label>' +
        '</div>' +
        '<div class="cl-sec"><span>' + esc(t('q_lines')) + '</span><small>' + esc(t('q_price_hint')) + '</small></div>' +
        '<div class="cl-rows" id="qRows">' + d.lines.map(rowHtml).join('') + '</div>' +
        '<div class="chips" id="qPresets">' + PRESETS.map(function (p, i) {
          return '<button class="chip" type="button" data-p="' + i + '">+ ' + esc(lang === 'ar' ? p.ar : p.en) + '</button>';
        }).join('') + '</div>' +
        '<div class="cl-grid2" style="margin-top:14px">' +
          '<label class="field"><span>' + esc(t('q_disc')) + '</span><input id="qDisc" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="' + esc(d.disc || '') + '"></label>' +
          '<label class="field"><span>' + esc(t('q_notes')) + '</span><input id="qNotes" type="text" autocomplete="off" value="' + esc(formMemo.notes) + '" placeholder="' + esc(t('q_notes_ph')) + '"></label>' +
        '</div>' +
        '<div class="cl-total"><span>' + esc(t('q_total')) + '</span><b><bdi dir="ltr"><span id="qTotal">' + money(quoteTotal(d)) + '</span> ' + esc(data.currency || 'EGP') + '</bdi></b></div>' +
        (feeApplies() ? '<div class="cl-fee">' + esc(feeText()) + '</div>' : '') +
        '<button class="btn btn-primary btn-block" id="qGo" type="button" style="margin-top:14px">' + esc(t('q_submit')) + '</button>' +
        '<div class="cl-err" id="qErr"></div>' +
        '<p class="cl-hint">' + esc(t('q_draft')) + '</p>' +
        '<button class="btn btn-ghost btn-sm" id="qClear" type="button" style="margin-top:10px">' + esc(t('q_clear')) + '</button>' +
      '</div>';
    paintTotal();
  }

  function feeAmount() { return (data.fee_policy && data.fee_policy.amount_egp) || 15; }

  function syncRows() {
    var d = draft();
    $$('#qRows .cl-row').forEach(function (row) {
      var i = Number(row.getAttribute('data-i'));
      var n = $('[data-f="n"]', row), q = $('[data-f="q"]', row);
      d.lines[i] = { n: n.value, q: q.value };
    });
    saveDraft(active.code);
  }
  function paintTotal() {
    var el = $('#qTotal');
    if (el) el.textContent = money(quoteTotal(draft()));
  }

  /* one delegated listener set on #view, which never gets replaced, so a
     re-render cannot leave the form dead */
  function bindView() {
    var view = $('#view');
    view.addEventListener('input', function (e) {
      var t = e.target;
      if (!t || !t.id && !t.getAttribute) return;
      if (t.closest('#qRows')) { syncRows(); paintTotal(); return; }
      if (t.id === 'qDisc') { draft().disc = t.value; saveDraft(active.code); paintTotal(); return; }
      if (t.id === 'qName') { formMemo.name = t.value; return; }
      if (t.id === 'qPhone') { formMemo.phone = t.value; return; }
      if (t.id === 'qNotes') { formMemo.notes = t.value; return; }
    });
    view.addEventListener('click', function (e) {
      var el = e.target;
      if (el.closest('[data-rm]')) {
        var i = Number(el.closest('[data-rm]').getAttribute('data-rm'));
        syncRows();
        var d0 = draft();
        var removed = d0.lines[i];
        d0.lines.splice(i, 1);
        if (!d0.lines.length) d0.lines.push({ n: '', q: '' });
        saveDraft(active.code);
        renderQuote();
        if (window.TBMotion && removed) {
          window.TBMotion.undo(t('undo_line'), function () {
            draft().lines.splice(i, 0, removed);
            saveDraft(active.code);
            renderQuote();
          });
        }
        return;
      }
      if (el.closest('[data-p]')) {
        var p = PRESETS[Number(el.closest('[data-p]').getAttribute('data-p'))];
        if (!p) return;
        syncRows();
        var d = draft();
        var empty = d.lines.filter(function (l) { return !String(l.n || '').trim() && !String(l.q || '').trim(); })[0];
        if (empty) empty.n = lang === 'ar' ? p.ar : p.en;
        else d.lines.push({ n: lang === 'ar' ? p.ar : p.en, q: '' });
        saveDraft(active.code);
        renderQuote();
        var rows = $$('#qRows .cl-row');
        var last = rows[rows.length - 1];
        if (last) { var q = $('[data-f="q"]', last); if (q && !q.value) q.focus(); }
        return;
      }
      if (el.id === 'qClear') {
        var snap = JSON.parse(JSON.stringify({ lines: draft().lines, disc: draft().disc }));
        var snapForm = { name: formMemo.name, phone: formMemo.phone, notes: formMemo.notes };
        drafts[active.code] = { lines: [{ n: '', q: '' }, { n: '', q: '' }, { n: '', q: '' }], disc: '', risk: {} };
        formMemo = { name: '', phone: '', notes: '' };
        saveDraft(active.code);
        renderQuote();
        if (window.TBMotion) {
          window.TBMotion.undo(t('undo_clear'), function () {
            drafts[active.code].lines = snap.lines;
            drafts[active.code].disc = snap.disc;
            formMemo = snapForm;
            saveDraft(active.code);
            renderQuote();
          });
        }
        return;
      }
      if (el.id === 'qGo') { submitQuote(); return; }
      if (el.dataset && el.dataset.c) {
        var st0 = riskState();
        st0.caries[el.dataset.c] = el.dataset.v;
        Array.prototype.forEach.call(el.parentNode.children, function (el) {
          el.classList.toggle('on', el.getAttribute('data-v') === el.dataset.v);
        });
        var bd = cariesBand(st0.caries), badge = document.querySelector('.cr-badge');
        var cntEl = document.querySelector('#view .cl-sec small');
        if (cntEl) cntEl.textContent = Object.keys(st0.caries).length + '/' + CARIES.length;
        if (badge) {
          badge.className = 'cr-badge cr-' + (bd || 'none');
          badge.textContent = bd ? t('r_' + bd + '_t') : t('cr_none');
        }
        return;
      }
      if (el.id === 'crNext') {
        var st1 = riskState(), err1 = $('#crErr');
        var nmEl = $('#rName'), nm = nmEl ? nmEl.value.trim() : '';
        if (!nm) { err1.textContent = t('r_err_name'); return; }
        if (Object.keys(st1.caries).length < CARIES.length) { err1.textContent = t('cr_err'); return; }
        st1.stage = 2; render(); try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) {}
        return;
      }
      if (el.id === 'rBack') { riskState().stage = 1; render(); return; }
      if (el.id === 'rGo') {
        var st2 = riskState(), err2 = $('#rErr');
        if (RISK.some(function (q) { return !st2.urg[q.key]; })) { err2.textContent = t('r_err'); return; }
        st2.stage = 3; render(); try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) {}
        return;
      }
      if (el.id === 'rAgain') { var st3 = riskState(); st3.stage = 1; st3.caries = {}; st3.urg = {}; render(); return; }
      if (el.id === 'rCopy') { copyText(riskMessage(riskState())).then(function (ok) { flash($('#rMsg'), ok ? t('r_copied') : ''); }); return; }
      if (el.closest && el.closest('.opt')) {
        var ob = el.closest('.opt'), stq = riskState();
        var key = ob.getAttribute('data-q'), vv = Number(ob.getAttribute('data-v'));
        var qq = RISK.filter(function (x) { return x.key === key; })[0];
        var oo = qq.opts.filter(function (o) { return o.v === vv; })[0];
        stq.urg[key] = { v: vv, red: !!oo.red, label: lang === 'ar' ? oo.ar : oo.en };
        Array.prototype.forEach.call(document.querySelectorAll('.opt[data-q="' + key + '"]'), function (el) {
          el.classList.toggle('on', Number(el.getAttribute('data-v')) === vv);
        });
        var er = $('#rErr'); if (er) er.textContent = '';
        return;
      }
    });
  }

  function submitQuote() {
    syncRows();
    var d = draft(), err = $('#qErr');
    var name = ($('#qName').value || '').trim();
    var phone = ($('#qPhone').value || '').trim();
    var notes = ($('#qNotes').value || '').trim();
    var items = d.lines.filter(function (l) { return String(l.n || '').trim(); });
    if (!items.length) { err.textContent = t('q_err_lines'); return; }
    if (items.some(function (l) { return !String(l.q || '').trim() || !(Number(String(l.q).replace(/[^\d.]/g, '')) > 0); })) {
      err.textContent = t('q_err_price'); return;
    }
    if (!name) { err.textContent = t('q_err_name'); return; }
    if (!canCrypto()) { err.textContent = t('inv_nocrypto'); return; }
    err.textContent = '';
    var payload = {
      v: 1,
      id: quoteId(),
      ts: new Date().toISOString(),
      c: active.code,
      n: name,
      p: phone,
      d: Number(String(d.disc || '').replace(/[^\d.]/g, '')) || 0,
      it: items.map(function (l) { return [String(l.n).trim(), Number(String(l.q).replace(/[^\d.]/g, '')) || 0]; }),
      nt: notes,
      cur: data.currency || 'EGP'
    };
    if (active.custom) { payload.cn = active.name_en; payload.cw = digits(active.whatsapp); payload.ca = active.area || ''; payload.cc = active.city || ''; }
    payload.t = payload.it.reduce(function (a, r) { return a + r[1]; }, 0) - payload.d;
    if (payload.t < 0) payload.t = 0;
    seal(payload).then(function (token) {
      // the site keeps only a transaction record: id, date, initials, total.
      var led = S.get(NS + '.' + active.code + '.ledger', []) || [];
      led.unshift({ id: payload.id, ts: payload.ts, ini: initials(payload.n), n: payload.it.length, total: payload.t });
      S.set(NS + '.' + active.code + '.ledger', led.slice(0, 40));
      invoice = { payload: payload, token: token, fresh: true };
      location.hash = 'i=' + token;
    }).catch(function () {
      err.textContent = t('inv_nocrypto');
    });
  }

  /* ---------------- invoice ---------------- */
  function invClinic(p) {
    return findClinic(p.c) || (p.cn ? { code: p.c, name_en: p.cn, name_ar: p.cn, whatsapp: p.cw || '', area: p.ca || '', city: p.cc || '', instapay_handle: '', custom: true } : null) ||
      active || { code: p.c || '--', name_en: '', name_ar: '', whatsapp: '', instapay_handle: '', area: '', city: '' };
  }

  function invoiceLink(token) {
    var u = new URL(location.origin + location.pathname);
    u.searchParams.set('clinic', (invoice && invoice.payload.c) || (active && active.code) || '');
    u.hash = 'i=' + token;
    return u.toString();
  }

  function invoiceText(p) {
    var c = invClinic(p), L = [], ar = lang === 'ar';
    L.push(ar ? 'فاتورة Take-a-Bite' : 'Take-a-Bite invoice');
    L.push((ar ? 'رقم العرض: ' : 'Quote ID: ') + p.id);
    L.push((ar ? 'العيادة: ' : 'Clinic: ') + nm(c) + ' (' + c.code + ')');
    L.push((ar ? 'المريض: ' : 'Patient: ') + p.n);
    if (p.p) L.push((ar ? 'الهاتف: ' : 'Phone: ') + p.p);
    L.push('');
    p.it.forEach(function (r, i) { L.push((i + 1) + '. ' + r[0] + ' - ' + money(r[1]) + ' ' + p.cur); });
    L.push('');
    var sub = p.it.reduce(function (a, r) { return a + r[1]; }, 0);
    L.push((ar ? 'المجموع: ' : 'Subtotal: ') + money(sub) + ' ' + p.cur);
    if (p.d) L.push((ar ? 'الخصم: ' : 'Discount: ') + money(p.d) + ' ' + p.cur);
    L.push((ar ? 'الإجمالي: ' : 'Total: ') + money(p.t) + ' ' + p.cur);
    return L.join('\n');
  }

  function clinicCopyText(p, token) {
    var c = invClinic(p), ar = lang === 'ar', L = [];
    L.push(ar ? 'فاتورة Take-a-Bite' : 'Take-a-Bite quote');
    L.push((ar ? 'رقم العرض: ' : 'Quote ID: ') + p.id);
    L.push((ar ? 'العيادة: ' : 'Clinic: ') + nm(c) + ' (' + c.code + ')');
    L.push((ar ? 'المريض: ' : 'Patient: ') + p.n);
    if (p.p) L.push((ar ? 'الهاتف: ' : 'Phone: ') + p.p);
    L.push('');
    p.it.forEach(function (r, i) { L.push((i + 1) + '. ' + r[0] + ' - ' + money(r[1]) + ' ' + p.cur); });
    L.push('');
    var sub = p.it.reduce(function (a, r) { return a + r[1]; }, 0);
    if (p.d) L.push((ar ? 'الخصم: ' : 'Discount: ') + money(p.d) + ' ' + p.cur);
    L.push((ar ? 'الإجمالي: ' : 'Total: ') + money(p.t) + ' ' + p.cur);
    if (p.nt) L.push((ar ? 'ملاحظات: ' : 'Notes: ') + p.nt);
    L.push('');
    if (c.verified) L.push((ar ? 'مرجع رسوم المنصة: ' : 'Success fee ref: ') + 'TAB-' + feeAmount() + 'EGP / ' + p.id);
    L.push((ar ? 'الفاتورة: ' : 'Invoice: ') + invoiceLink(token));
    return L.join('\n');
  }

  function renderInvoice(token, fresh) {
    var host = $('#view');
    if (!canCrypto()) { host.innerHTML = '<div class="card"><p class="cl-err">' + esc(t('inv_nocrypto')) + '</p></div>'; return; }
    var go = invoice && invoice.token === token ? Promise.resolve(invoice.payload) : unseal(token);
    go.then(function (p) {
      var c = invClinic(p), ar = lang === 'ar';
      var sub = p.it.reduce(function (a, r) { return a + r[1]; }, 0);
      var date = new Date(p.ts);
      var dstr = isNaN(date) ? '' : date.toLocaleDateString(ar ? 'ar-EG' : 'en-GB', { year: 'numeric', month: 'short', day: 'numeric' });
      var rows = p.it.map(function (r, i) {
        return '<tr><td>' + (i + 1) + '. ' + esc(r[0]) + '</td><td class="px">' + money(r[1]) + '</td></tr>';
      }).join('');
      var pub = isPublic(c) || isListed(c);
      var contactLine = c.whatsapp ? esc(ar ? 'واتساب ' : 'WhatsApp ') + ltr('+' + digits(c.whatsapp))
        : (c.phone ? esc(ar ? 'هاتف ' : 'Tel ') + ltr(c.phone) : '');
      var clinicLine = [
        pub ? '' : esc(nm(c)),
        esc([c.area, c.city].filter(Boolean).join(', ')),
        contactLine,
        c.instapay_handle ? esc(t('inv_paid') + ': ') + ltr(c.instapay_handle) : ''
      ].filter(Boolean).map(function (x) { return '<div>' + x + '</div>'; }).join('');

      var html = '<div class="inv" id="invRoot">' +
        '<div class="inv-head">' +
          '<div><div class="inv-brand">' + esc(pub ? nm(c) : 'Take-a-Bite') + '</div><div class="inv-clinic">' + clinicLine + '</div></div>' +
          '<div class="inv-qid"><b>' + esc(p.id) + '</b>' + esc(dstr) + '</div>' +
        '</div>' +
        '<div class="inv-pt"><b>' + esc(t('inv_to')) + ':</b> ' + esc(p.n) + (p.p ? ' &middot; ' + ltr(p.p) : '') + '</div>' +
        '<table class="inv-tbl"><thead><tr><th>' + esc(t('inv_item')) + '</th><th class="px">' + esc(t('inv_price')) + '</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<div class="inv-tot">' +
          '<div><span>' + esc(t('inv_sub')) + '</span><span>' + ltr(money(sub) + ' ' + p.cur) + '</span></div>' +
          (p.d ? '<div><span>' + esc(t('inv_disc')) + '</span><span>' + ltr('-' + money(p.d) + ' ' + p.cur) + '</span></div>' : '') +
          '<div class="grand"><span>' + esc(t('inv_total')) + '</span><span>' + ltr(money(p.t) + ' ' + p.cur) + '</span></div>' +
        '</div>' +
        (p.nt ? '<div class="inv-pt" style="margin-top:10px">' + esc(p.nt) + '</div>' : '') +
        (feeApplies() ? '<div class="cl-fee">' + esc(feeText()) + '</div>' : '') +
        '<div class="inv-small">' + esc(t('inv_small')) + '</div>' +
        (isPublic(c)
          ? '<div class="inv-affil">' + esc(t('affil').replace('{c}', nm(c))) + '</div>'
          : isListed(c)
          ? '<div class="inv-affil">' + esc(t('patient_made').replace('{c}', nm(c))) + '</div>'
          : '<div class="powered">' + esc(t('powered')) + ' <a href="' + esc(new URL('index.html', location.href).toString()) + '">Take-a-Bite</a></div>') +
      '</div>';

      if (fresh) {
        html += '<div class="card no-print">' +
          '<div class="cl-grid2">' +
            '<div class="card tight" style="margin:0">' +
              '<div class="cl-sec" style="margin-top:0">' + esc(t('inv_copy1')) + '</div>' +
              '<p class="cl-hint" style="margin:0 0 10px">' + esc(t('inv_copy1_sub')) + '</p>' +
              '<button class="btn btn-primary btn-block btn-sm" id="invPrint" type="button">' + esc(t('inv_print')) + '</button>' +
              '<button class="btn btn-ghost btn-block btn-sm" id="invLink" type="button" style="margin-top:8px">' + esc(t('inv_copy_link')) + '</button>' +
            '</div>' +
            '<div class="card tight" style="margin:0">' +
              '<div class="cl-sec" style="margin-top:0">' + esc(t('inv_copy2')) + '</div>' +
              '<p class="cl-hint" style="margin:0 0 10px">' + esc(c.whatsapp ? t('inv_copy2_sub') : t('inv_copy2_sub_call')) + '</p>' +
              '<a class="btn btn-coral btn-block btn-sm" id="invWa" target="_blank" rel="noopener" href="#">' + esc(t('r_send')) + '</a>' +
              '<button class="btn btn-ghost btn-block btn-sm" id="invSum" type="button" style="margin-top:8px">' + esc(t('inv_summary')) + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="cl-msg" id="invMsg"></div>' +
          '<div class="cl-hint" style="margin-top:10px">' + esc(t('inv_keep')) + '</div>' +
          '<button class="btn btn-ghost btn-sm" id="invNew" type="button" style="margin-top:10px">' + esc(t('inv_new')) + '</button>' +
        '</div>';
      } else {
        html += '<div class="card no-print">' +
          '<p class="cl-hint" style="margin-top:0">' + esc(t('inv_readonly')) + '</p>' +
          '<button class="btn btn-primary btn-block btn-sm" id="invPrint" type="button">' + esc(t('inv_print')) + '</button>' +
        '</div>';
      }
      host.innerHTML = html;

      var link = invoiceLink(token);
      var wa = $('#invWa');
      if (wa) {
        if (c.whatsapp) { wa.href = waLink(c.whatsapp, clinicCopyText(p, token)); }
        else if (c.phone) { wa.href = telLink(c); wa.textContent = t('call_clinic'); }
        else { wa.href = '#'; wa.style.opacity = '.5'; }
      }
      var msg = $('#invMsg');
      if ($('#invPrint')) $('#invPrint').addEventListener('click', function () { window.print(); });
      if ($('#invLink')) $('#invLink').addEventListener('click', function () { copyText(link).then(function (ok) { flash(msg, ok ? t('inv_link_copied') : link); }); });
      if ($('#invSum')) $('#invSum').addEventListener('click', function () { copyText(invoiceText(p)).then(function (ok) { flash(msg, ok ? t('inv_copied') : ''); }); });
      if ($('#invNew')) $('#invNew').addEventListener('click', function () { invoice = null; location.hash = 'quote'; });
    }).catch(function () {
      host.innerHTML = '<div class="card"><p class="cl-err">' + esc(t('inv_bad')) + '</p></div>';
    });
  }

  /* ---------------- aftercare content ---------------- */
  var AFTER = {
    extraction: {
      en: {
        name: 'Tooth extraction', tag: 'The blood clot is what heals it.',
        intro: 'A socket heals by filling with a blood clot that turns into new tissue. Most of this sheet is about leaving that clot alone for the first day.',
        dos: [
          'Bite firmly on the gauze the dentist gives you for 20 to 30 minutes. A little oozing after that is normal.',
          'Take painkillers as advised, before the numbness wears off rather than after the pain starts.',
          'Eat soft, cool food for the first day, and chew on the other side.',
          'Sleep with your head a little raised the first night.',
          'From 24 hours, rinse gently with warm salt water after meals.'
        ],
        donts: [
          'Do not rinse, spit, suck or drink through a straw for the first 24 hours.',
          'Do not smoke. It is the biggest single cause of a painful dry socket.',
          'No alcohol and no very hot drinks while it heals.',
          'Do not poke the socket with a tongue, finger, brush or toothpick.',
          'No hard, crunchy or seedy food that can get stuck in the wound.'
        ],
        tl: [
          ['First 24 hours', 'Numbness wears off in 2 to 4 hours. Some blood-stained saliva is normal. The clot forms and settles.'],
          ['24 to 72 hours', 'Swelling peaks around 48 hours, then starts to go down. Ice for 10 minutes at a time. Start gentle salt rinses.'],
          ['Day 3 to 7', 'Discomfort settles. If the pain gets worse from day 3, that is a dry socket and needs the clinic.'],
          ['Week 2', 'The gum closes over. The bone underneath keeps filling in for a few months.']
        ],
        red: [
          'Bleeding that will not stop after 10 to 20 minutes of firm pressure with clean gauze.',
          'Pain that gets worse from day 3 or 4, with a bad taste: that is a dry socket.',
          'Swelling that is still growing after day 3, or any fever.',
          'Trouble breathing or swallowing, or swelling spreading into the neck.'
        ],
        src: 'NHS, wisdom tooth removal (recovery and complications). American Dental Association, extractions.'
      },
      ar: {
        name: 'خلع ضرس', tag: 'الجلطة الدموية هي التي تشفي.',
        intro: 'مكان الخلع يشفى بجلطة دموية تتحول إلى نسيج جديد. معظم هذه الصفحة عن ترك تلك الجلطة في حالها في اليوم الأول.',
        dos: [
          'عضّ على الشاش الذي أعطاك الطبيب بقوة من 20 إلى 30 دقيقة. القليل من الدم بعده طبيعي.',
          'خذ المسكنات كما نُصح لك، قبل أن يزول التخدير لا بعد أن يبدأ الألم.',
          'طعام طري وبارد في اليوم الأول، وامضغ على الناحية الأخرى.',
          'نم ووسادتك مرفوعة قليلاً في الليلة الأولى.',
          'بعد 24 ساعة، تمضمض بلطف بماء وملح دافئ بعد الأكل.'
        ],
        donts: [
          'لا تتمضمض ولا تبصق ولا تمص ولا تشرب بشفاطة في أول 24 ساعة.',
          'لا تدخن. التدخين أكبر سبب منفرد للالتهاب المؤلم المعروف بالجلطة الجافة.',
          'لا كحول ولا مشروبات ساخنة جداً أثناء الالتئام.',
          'لا تلمس مكان الخلع باللسان أو الإصبع أو الفرشاة أو عود أسنان.',
          'لا طعام صلب أو مقرمش أو بذور يمكن أن تعلق في الجرح.'
        ],
        tl: [
          ['أول 24 ساعة', 'يزول التخدير بعد ساعتين إلى أربع. بعض الريق الملوّن بالدم طبيعي. تتكوّن الجلطة وتستقر.'],
          ['24 إلى 72 ساعة', 'يبلغ التورّم ذروته عند 48 ساعة ثم يبدأ في التراجع. كمادات باردة 10 دقائق في المرة. ابدأ المضمضة الخفيفة بالملح.'],
          ['اليوم الثالث إلى السابع', 'ترتاح الأعراض. إذا اشتد الألم من اليوم الثالث فهذه جلطة جافة وتحتاج العيادة.'],
          ['الأسبوع الثاني', 'يُغلق اللحم فوق المكان، ويستمر العظم في الامتلاء لعدة أشهر.']
        ],
        red: [
          'نزيف لا يتوقف بعد ضغط قوي بالشاش النظيف من 10 إلى 20 دقيقة.',
          'ألم يشتد من اليوم الثالث أو الرابع مع طعم سيئ: هذه جلطة جافة.',
          'تورّم يستمر في الزيادة بعد اليوم الثالث، أو أي ارتفاع في الحرارة.',
          'صعوبة في التنفس أو البلع، أو تورّم يمتد إلى الرقبة.'
        ],
        src: 'NHS، خلع ضرس العقل (الالتئام والمضاعفات). الجمعية الأمريكية لطب الأسنان، الخلع.'
      }
    },
    rct: {
      en: {
        name: 'Root canal', tag: 'The tooth is sealed. The tenderness is the tissue around it.',
        intro: 'The nerve is gone, so the tooth itself cannot hurt. What aches for a few days is the ligament around it, bruised by the treatment.',
        dos: [
          'Take painkillers as advised for the first two or three days.',
          'Brush normally, gently around that tooth.',
          'Chew on the other side until the final filling or crown is in.',
          'Go to the follow-up. A root-treated tooth that is not sealed on top can get infected again.',
          'Have the crown done if it was advised. It is what stops the tooth cracking.'
        ],
        donts: [
          'Do not chew anything hard on it until the permanent restoration is in.',
          'Do not skip the crown and assume the tooth is finished.',
          'Do not ignore a returning swelling or a bad taste.',
          'Do not smoke while it is healing.'
        ],
        tl: [
          ['First 24 hours', 'Numbness wears off. The tooth may feel tender to bite on and the gum around it sore.'],
          ['2 to 3 days', 'Tenderness on biting usually peaks and then eases.'],
          ['1 week', 'Chewing should feel close to normal. The temporary filling can wear down.'],
          ['Until the crown', 'Treat the tooth as fragile. A back tooth with a large root filling cracks easily without a crown.']
        ],
        red: [
          'Pain that is getting worse after 3 days, or painkillers not helping.',
          'Swelling of the gum or face, or a bad taste or pus.',
          'Fever, or feeling unwell.',
          'The temporary filling falls out.'
        ],
        src: 'NHS, root canal treatment (recovery).'
      },
      ar: {
        name: 'علاج عصب', tag: 'الضرس مغلق، والوجع من الأنسجة حوله.',
        intro: 'العصب أُزيل، فالضرس نفسه لا يستطيع أن يوجع. الذي يؤلم لأيام هو الرباط حوله، وقد تأثر بالعلاج.',
        dos: [
          'خذ المسكنات كما نُصح لك في أول يومين أو ثلاثة.',
          'اغسل أسنانك عادة، بلطف حول هذا الضرس.',
          'امضغ على الناحية الأخرى حتى تُركَّب الحشوة أو التلبيسة النهائية.',
          'اذهب لموعد المتابعة. الضرس المعالج عصباً وغير المغلق من أعلى يمكن أن يُصاب بالعدوى مرة أخرى.',
          'اعمل التلبيسة إذا نُصح بها. هي التي تمنع الضرس من التشقق.'
        ],
        donts: [
          'لا تمضغ شيئاً صلباً عليه حتى تُركَّب الترميمة الدائمة.',
          'لا تتخطَّ التلبيسة وتفترض أن الضرس انتهى.',
          'لا تتجاهل تورّماً يعود أو طعماً سيئاً.',
          'لا تدخن أثناء الالتئام.'
        ],
        tl: [
          ['أول 24 ساعة', 'يزول التخدير. قد يكون الضرس حساساً عند العض واللحم حوله متألماً.'],
          ['2 إلى 3 أيام', 'حساسية العض تبلغ ذروتها ثم تخف.'],
          ['أسبوع', 'المضغ يقترب من الطبيعي. الحشوة المؤقتة قد تتآكل.'],
          ['حتى التلبيسة', 'تعامل مع الضرس كأنه هش. الضرس الخلفي بحشوة عصب كبيرة يتشقق بسهولة دون تلبيسة.']
        ],
        red: [
          'ألم يزداد بعد 3 أيام، أو مسكنات لا تنفع.',
          'تورّم في اللحم أو الوجه، أو طعم سيئ أو صديد.',
          'ارتفاع في الحرارة، أو إحساس بتعب عام.',
          'سقوط الحشوة المؤقتة.'
        ],
        src: 'NHS، علاج العصب (الالتئام).'
      }
    },
    implant: {
      en: {
        name: 'Dental implant', tag: 'A wound in the bone first, a tooth second.',
        intro: 'The implant is placed into bone and left to fuse with it. The first two weeks decide how well that goes.',
        dos: [
          'Ice for the first 24 hours, 10 minutes on and 10 off.',
          'Soft, cool food for the first day, then soft food while it heals.',
          'Take every medicine exactly as prescribed, including antibiotics if they were given.',
          'Keep the area clean: brush the teeth around it gently and rinse as instructed.',
          'Go to the review appointment even if it feels fine.'
        ],
        donts: [
          'Do not smoke. It is the strongest single risk factor for an implant that fails.',
          'Do not rinse hard, spit or use a straw for the first 24 hours.',
          'Do not test the implant with your tongue, finger or fingernail.',
          'No alcohol, no very hot drinks, no hard chewing on that side.'
        ],
        tl: [
          ['First 24 hours', 'Some oozing and swelling is normal. Keep the gauze on as instructed.'],
          ['24 to 72 hours', 'Swelling peaks, then settles. Bruising on the cheek is common.'],
          ['Week 1', 'Stitches are checked or removed. The gum starts to close.'],
          ['2 to 8 weeks', 'The gum heals. The bone is fusing to the implant, quietly.'],
          ['3 to 6 months', 'The crown or bridge is fitted once the implant is solid.']
        ],
        red: [
          'Pain that is getting worse after day 3 or 4.',
          'Pus, a bad taste, or a fever.',
          'The implant feels loose, or you can rock it.',
          'Numbness in the lip, tongue or chin that does not go away.'
        ],
        src: 'American Dental Association, dental implants. NHS dental guidance.'
      },
      ar: {
        name: 'زرعة أسنان', tag: 'جرح في العظم أولاً، وسنّ بعده.',
        intro: 'الزرعة تُوضع في العظم وتُترك لتلتحم به. أول أسبوعين هما اللذان يحددان نتيجة ذلك.',
        dos: [
          'كمادات باردة في أول 24 ساعة، 10 دقائق ثم 10 راحة.',
          'طعام طري وبارد في اليوم الأول، ثم طري أثناء الالتئام.',
          'خذ كل دواء كما وُصف بالضبط، بما في ذلك المضاد الحيوي إن وُصف.',
          'حافظ على نظافة المكان: اغسل الأسنان حوله بلطف وتمضمض كما أُرشدت.',
          'اذهب لموعد المراجعة حتى لو كان كل شيء على ما يرام.'
        ],
        donts: [
          'لا تدخن. التدخين أقوى عامل خطر منفرد لفشل الزرعة.',
          'لا تتمضمض بقوة ولا تبصق ولا تستخدم شفاطة في أول 24 ساعة.',
          'لا تختبر الزرعة بلسانك أو إصبعك أو ظفرك.',
          'لا كحول ولا مشروبات ساخنة جداً ولا مضغ صلب على هذه الناحية.'
        ],
        tl: [
          ['أول 24 ساعة', 'بعض الرشح والتورّم طبيعي. أبقِ الشاش كما أُرشدت.'],
          ['24 إلى 72 ساعة', 'يبلغ التورّم ذروته ثم يهدأ. ظهور كدمات على الخد شائع.'],
          ['الأسبوع الأول', 'تُفحص الغرز أو تُزال. يبدأ اللحم في الإغلاق.'],
          ['2 إلى 8 أسابيع', 'يلتئم اللحم، والعظم يلتحم بالزرعة بهدوء.'],
          ['3 إلى 6 أشهر', 'تُركَّب التلبيسة أو الجسر بعد ثبات الزرعة.']
        ],
        red: [
          'ألم يزداد بعد اليوم الثالث أو الرابع.',
          'صديد، أو طعم سيئ، أو ارتفاع في الحرارة.',
          'الزرعة تتحرك أو تستطيع تحريكها.',
          'تنميل في الشفة أو اللسان أو الذقن لا يزول.'
        ],
        src: 'الجمعية الأمريكية لطب الأسنان، زراعة الأسنان. إرشادات NHS.'
      }
    },
    scaling: {
      en: {
        name: 'Scaling and polishing', tag: 'Clean teeth often feel different before they feel better.',
        intro: 'Hard deposit and stain are removed from the teeth and from under the gum. The gums underneath were inflamed and take a few days to settle.',
        dos: [
          'Brush twice a day with fluoride toothpaste, gently along the gum line.',
          'Clean between the teeth daily with floss or interdental brushes.',
          'Expect sensitivity to cold for a few days. It settles.',
          'Keep the recall interval the dentist sets. It is based on how fast you build deposit.'
        ],
        donts: [
          'Do not stop brushing because the gums bleed. Bleeding settles as the gums heal.',
          'Do not scrub hard. Gentle and thorough beats hard and quick.',
          'Do not swap cleaning for mouthwash.',
          'Do not smoke. It hides the bleeding that would tell you the gums are inflamed.'
        ],
        tl: [
          ['Same day', 'Teeth feel rough or different and the gums may be tender.'],
          ['2 to 3 days', 'Sensitivity eases and the bleeding when brushing stops.'],
          ['1 to 2 weeks', 'Gums look tighter and pinker.'],
          ['3 to 6 months', 'The next clean, depending on your gums.']
        ],
        red: [
          'Bleeding that has not settled after two weeks.',
          'Pain, or a tooth that has become loose.',
          'Swelling, or a fever.',
          'A bad taste that does not go away.'
        ],
        src: 'NHS, how to keep your teeth clean. NHS, gum disease.'
      },
      ar: {
        name: 'تنظيف الجير والتلميع', tag: 'الأسنان النظيفة غالباً تُحسّ مختلفة قبل أن تُحسّ أفضل.',
        intro: 'يُزال الجير والبقع من الأسنان ومن تحت اللثة. اللثة التي تحته كانت ملتهبة وتحتاج أياماً لتهدأ.',
        dos: [
          'اغسل مرتين يومياً بمعجون بالفلورايد، بلطف على خط اللثة.',
          'نظّف بين الأسنان يومياً بالخيط أو فرش ما بين الأسنان.',
          'توقّع حساسية للبارد لأيام. هذا يزول.',
          'التزم بموعد التنظيف التالي الذي يحدده الطبيب، فهو مبني على سرعة ترسّب الجير عندك.'
        ],
        donts: [
          'لا تتوقف عن الغسل لأن اللثة تنزف. النزيف يزول مع التئام اللثة.',
          'لا تفرش بقوة. اللطف مع الإتقان أفضل من القوة والعجلة.',
          'لا تستبدل الغسل بغسول الفم.',
          'لا تدخن. التدخين يخفي النزيف الذي يدل على التهاب اللثة.'
        ],
        tl: [
          ['نفس اليوم', 'الأسنان تُحسّ خشنة أو مختلفة، وقد تكون اللثة متحسسة.'],
          ['2 إلى 3 أيام', 'تخف الحساسية ويتوقف النزيف عند الغسل.'],
          ['أسبوع إلى أسبوعين', 'تبدو اللثة أكثر شداً وزرقة صحية.'],
          ['3 إلى 6 أشهر', 'التنظيف التالي، حسب حالة لثتك.']
        ],
        red: [
          'نزيف لم يهدأ بعد أسبوعين.',
          'ألم، أو سنّ أصبح متحركاً.',
          'تورّم، أو ارتفاع في الحرارة.',
          'طعم سيئ لا يزول.'
        ],
        src: 'NHS، كيفية الحفاظ على نظافة الأسنان. NHS، أمراض اللثة.'
      }
    },
    crown: {
      en: {
        name: 'Crown or bridge', tag: 'The temporary is there to hold the space, not to chew with.',
        intro: 'Most of the work sits under the gum and inside the temporary. Treat the temporary as a cover, not as a tooth.',
        dos: [
          'Chew on the other side while the temporary is in.',
          'Floss carefully: pull the floss out sideways rather than snapping it up.',
          'Expect some sensitivity to hot and cold. It usually settles after the final fit.',
          'Keep the margin clean. The gum there is what decides how it looks.',
          'Go to the fit appointment. A temporary left too long leaks.'
        ],
        donts: [
          'No toffee, chewing gum or anything sticky.',
          'No ice, nuts or crusty bread on that side.',
          'Do not floss straight up through a bridge. Ask to be shown how.',
          'Do not live with a bite that feels high. It needs adjusting, not wearing in.'
        ],
        tl: [
          ['First 48 hours', 'Sensitivity and sore gums around the margin are normal.'],
          ['While the temporary is in', 'Avoid sticky and hard food. If it comes off, keep it and call.'],
          ['Fit appointment', 'Usually one to two weeks later.'],
          ['After the fit', 'The bite settles in a few days. Tell the dentist if it still feels high.']
        ],
        red: [
          'The crown or the temporary comes off or breaks.',
          'Pain on biting that does not settle after a few days.',
          'Swelling, or a fever.',
          'The tooth underneath aches at night, or turns dark.'
        ],
        src: 'American Dental Association, crowns. NHS dental guidance.'
      },
      ar: {
        name: 'تلبيسة أو جسر', tag: 'التلبيسة المؤقتة تحفظ المكان، وليست للمضغ.',
        intro: 'معظم الشغل تحت اللثة وداخل التلبيسة المؤقتة. تعامل مع المؤقتة كغطاء، لا كسنّ.',
        dos: [
          'امضغ على الناحية الأخرى ما دامت المؤقتة موجودة.',
          'استخدم الخيط بحرص: اسحبه للخارج جانبياً لا لأعلى.',
          'توقّع بعض الحساسية للحار والبارد. تزول عادة بعد التركيب النهائي.',
          'حافظ على نظافة الحافة. اللثة عندها هي التي تحدد الشكل.',
          'اذهب لموعد التركيب. المؤقتة التي تبقى طويلاً تتسرب.'
        ],
        donts: [
          'لا توفي ولا لبان ولا أي شيء لزج.',
          'لا ثلج ولا مكسرات ولا خبز قاسٍ على هذه الناحية.',
          'لا تمرر الخيط لأعلى مباشرة عبر الجسر. اطلب أن يُوضَّح لك الطريقة.',
          'لا تتعايش مع إحساس بأن العضة عالية. تحتاج ضبطاً لا تعوّداً.'
        ],
        tl: [
          ['أول 48 ساعة', 'حساسية والتهاب في اللثة حول الحافة أمر طبيعي.'],
          ['أثناء وجود المؤقتة', 'تجنّب الطعام اللزج والصلب. إذا سقطت احتفظ بها واتصل.'],
          ['موعد التركيب', 'عادة بعد أسبوع إلى أسبوعين.'],
          ['بعد التركيب', 'تستقر العضة في أيام. أخبر الطبيب إذا ظلت عالية.']
        ],
        red: [
          'سقوط التلبيسة أو المؤقتة أو كسرها.',
          'ألم عند العض لا يهدأ بعد أيام.',
          'تورّم، أو ارتفاع في الحرارة.',
          'الضرس تحتها يؤلم ليلاً، أو يتغير لونه للداكن.'
        ],
        src: 'الجمعية الأمريكية لطب الأسنان، التلبيسات. إرشادات NHS.'
      }
    },
    whitening: {
      en: {
        name: 'Teeth whitening', tag: 'Sensitivity is the usual side effect. It passes.',
        intro: 'The gel lifts stain from the enamel. Sensitivity while it works is common and expected; sharp pain that lingers is not.',
        dos: [
          'Follow the wear times exactly, and stop when told to stop.',
          'Use the desensitising gel if one was given.',
          'Keep the first 48 hours after each session free of coffee, tea, red wine, cola, turmeric and smoking.',
          'Brush gently with fluoride toothpaste.'
        ],
        donts: [
          'Do not leave the trays in longer than instructed to speed it up.',
          'Do not top up with a salon or online kit. NHS advice is that these work less well and can harm teeth and gums.',
          'Do not expect crowns, veneers or fillings to change colour. Whitening only lifts natural teeth.',
          'Do not whiten during pregnancy or breastfeeding, or under 18.'
        ],
        tl: [
          ['First days', 'Sensitivity to cold is at its strongest, then eases.'],
          ['2 to 6 weeks', 'A home course runs this long, gradually.'],
          ['48 hours after each session', 'The stain-free window. What you drink now sets the colour.'],
          ['Around 3 years', 'How long the result tends to last with care.']
        ],
        red: [
          'Sharp pain that lasts more than a few minutes.',
          'Burns or white patches on the gum.',
          'One tooth going much darker than the rest.',
          'Any swelling.'
        ],
        src: 'NHS, teeth whitening.'
      },
      ar: {
        name: 'تبييض الأسنان', tag: 'الحساسية هي العرض الجانبي المعتاد، وهي تزول.',
        intro: 'الجل يرفع البقع من المينا. الحساسية أثناء العمل شائعة ومتوقعة؛ أما الألم الحاد المستمر فليس كذلك.',
        dos: [
          'التزم بأوقات الاستخدام بالضبط، وتوقف عندما يُقال لك أن تتوقف.',
          'استخدم جل تقليل الحساسية إذا أُعطي لك.',
          'أبقِ أول 48 ساعة بعد كل جلسة بلا قهوة أو شاي أو نبيذ أحمر أو كولا أو كركم أو تدخين.',
          'اغسل بلطف بمعجون بالفلورايد.'
        ],
        donts: [
          'لا تُبقِ القوالب أطول من المدة المحددة لتسريع النتيجة.',
          'لا تكمل بطقم من صالون أو من الإنترنت. نصيحة NHS أن هذه أقل فاعلية وقد تضر الأسنان واللثة.',
          'لا تتوقع أن تتغير ألوان التلبيسات أو القشور أو الحشوات. التبييض يرفع لون الأسنان الطبيعية فقط.',
          'لا تُبيّض أثناء الحمل أو الرضاعة، ولا تحت 18 سنة.'
        ],
        tl: [
          ['الأيام الأولى', 'حساسية البارد في أقوى حالاتها ثم تخف.'],
          ['2 إلى 6 أسابيع', 'مدة الطقم المنزلي، تدريجياً.'],
          ['48 ساعة بعد كل جلسة', 'نافذة ما بعد التبييض. ما تشربه الآن يحدد اللون.'],
          ['حوالي 3 سنوات', 'المدة التي تدوم فيها النتيجة عادة مع العناية.']
        ],
        red: [
          'ألم حاد يستمر أكثر من بضع دقائق.',
          'حرق أو بقع بيضاء على اللثة.',
          'سنّ واحد يصبح أغمق بكثير من الباقي.',
          'أي تورّم.'
        ],
        src: 'NHS، تبييض الأسنان.'
      }
    }
  };
  var AFTER_ORDER = ['extraction', 'rct', 'implant', 'scaling', 'crown', 'whitening'];

  var FEE = {
    en: 'Free to use \u2014 15 EGP platform fee applies only once a patient confirms/receives treatment.',
    ar: '\u0645\u062c\u0627\u0646\u064a \u0644\u0644\u0627\u0633\u062a\u062e\u062f\u0627\u0645 \u2014 \u062a\u064f\u0637\u0628\u064e\u0651\u0642 \u0631\u0633\u0648\u0645 \u0645\u0646\u0635\u0629 15 \u062c\u0646\u064a\u0647\u0627\u064b \u0641\u0642\u0637 \u0639\u0646\u062f \u062a\u0623\u0643\u064a\u062f \u0627\u0644\u0645\u0631\u064a\u0636 \u0623\u0648 \u0627\u0633\u062a\u0644\u0627\u0645\u0647 \u0644\u0644\u0639\u0644\u0627\u062c.'
  };
  function feeText() { return (FEE[lang] || FEE.en).replace('15', String(feeAmount())); }
  function feeApplies() { return !!(active && active.verified); }

  T.en.patient_made = 'Made by the patient with the Take-a-Bite tool. {c} did not issue this quote and has not agreed to these prices.';
  T.ar.patient_made = 'أنشأها المريض بأداة Take-a-Bite. {c} لم تصدر هذا العرض ولم توافق على هذه الأسعار.';
  T.en.unl_note = 'Unlisted clinic, added on this device. Its details travel inside the link you share.';
  T.ar.unl_note = 'عيادة غير مسجّلة، أُضيفت على هذا الجهاز. بياناتها داخل الرابط الذي تشاركه.';
  T.en.unl_copy_link = 'Copy clinic link';
  T.ar.unl_copy_link = '\u0627\u0646\u0633\u062e \u0631\u0627\u0628\u0637 \u0627\u0644\u0639\u064a\u0627\u062f\u0629';
  T.en.unl_mail = 'Send my details to Take-a-Bite';
  T.ar.unl_mail = 'أرسل بياناتي إلى Take-a-Bite';
  T.en.unl_copy_json = 'Copy clinic details';
  T.ar.unl_copy_json = '\u0627\u0646\u0633\u062e \u0628\u064a\u0627\u0646\u0627\u062a \u0627\u0644\u0639\u064a\u0627\u062f\u0629';
  T.en.unl_mail_note = 'The link works now, on any phone. Sending the details lets Take-a-Bite add the clinic to the main list so it shows up in everyone else\u2019s dropdown.';
  T.ar.unl_mail_note = '\u0627\u0644\u0631\u0627\u0628\u0637 \u064a\u0639\u0645\u0644 \u0627\u0644\u0622\u0646 \u0639\u0644\u0649 \u0623\u064a \u0647\u0627\u062a\u0641. \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0628\u064a\u0627\u0646\u0627\u062a \u064a\u062a\u064a\u062d \u0625\u0636\u0627\u0641\u0629 \u0627\u0644\u0639\u064a\u0627\u062f\u0629 \u0625\u0644\u0649 \u0627\u0644\u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u0631\u0626\u064a\u0633\u064a\u0629 \u0644\u062a\u0638\u0647\u0631 \u0644\u0644\u062c\u0645\u064a\u0639.';
  T.en.public_note = 'Public listing, not confirmed by the clinic. Details taken from the listing below. Check the number before you send.';
  T.ar.public_note = '\u0642\u0627\u0626\u0645\u0629 \u0639\u0627\u0645\u0629\u060c \u063a\u064a\u0631 \u0645\u0624\u0643\u062f\u0629 \u0645\u0646 \u0627\u0644\u0639\u064a\u0627\u062f\u0629. \u0627\u0644\u0628\u064a\u0627\u0646\u0627\u062a \u0645\u0646 \u0627\u0644\u0642\u0627\u0626\u0645\u0629 \u0623\u062f\u0646\u0627\u0647. \u062a\u062d\u0642\u0642 \u0645\u0646 \u0627\u0644\u0631\u0642\u0645 \u0642\u0628\u0644 \u0627\u0644\u0625\u0631\u0633\u0627\u0644.';
  T.en.source = 'Source'; T.ar.source = '\u0627\u0644\u0645\u0635\u062f\u0631';
  T.en.public_badge = 'Public listing'; T.ar.public_badge = '\u0642\u0627\u0626\u0645\u0629 \u0639\u0627\u0645\u0629';
  T.en.inv_bad = 'This invoice link is damaged or was cut short. Ask the clinic for a new one.';
  T.ar.inv_bad = 'رابط الفاتورة تالف أو مبتور. اطلب من العيادة رابطاً جديداً.';

  T.en.affil = 'Made with the Take-a-Bite clinic tool. Not affiliated with {c}.';
  T.ar.affil = 'أُنشئت بأداة Take-a-Bite للعيادات. لا علاقة لها ب{c}.';
  T.en.inv_copy2_sub_call = 'Call the clinic with the totals, or copy the summary.';
  T.ar.inv_copy2_sub_call = '\u0627\u062a\u0635\u0644 \u0628\u0627\u0644\u0639\u064a\u0627\u062f\u0629 \u0628\u0627\u0644\u0625\u062c\u0645\u0627\u0644\u064a\u060c \u0623\u0648 \u0627\u0646\u0633\u062e \u0627\u0644\u0645\u0644\u062e\u0635.';
  T.en.pub_badge = 'Public'; T.ar.pub_badge = '\u062d\u0643\u0648\u0645\u064a';
  T.en.pub_note = 'Public hospital. Call the number; it does not take WhatsApp quotes, and it is not a Take-a-Bite customer.';
  T.ar.pub_note = '\u0645\u0633\u062a\u0634\u0641\u0649 \u062d\u0643\u0648\u0645\u064a. \u0627\u062a\u0635\u0644 \u0628\u0627\u0644\u0631\u0642\u0645\u061b \u0644\u0627 \u064a\u0633\u062a\u0642\u0628\u0644 \u0639\u0631\u0648\u0636 \u0648\u0627\u062a\u0633\u0627\u0628\u060c \u0648\u0644\u064a\u0633 \u0645\u0646 \u0639\u0645\u0644\u0627\u0621 Take-a-Bite.';
  T.en.call_clinic = 'Call the clinic'; T.ar.call_clinic = '\u0627\u062a\u0635\u0644 \u0628\u0627\u0644\u0639\u064a\u0627\u062f\u0629';
  T.en.undo_line = 'Line removed'; T.ar.undo_line = '\u062d\u064f\u0630\u0641 \u0627\u0644\u0633\u0637\u0631';
  T.en.undo_clear = 'Form cleared'; T.ar.undo_clear = '\u062a\u0645 \u062a\u0641\u0631\u064a\u063a \u0627\u0644\u0646\u0645\u0648\u0630\u062c';
  T.en.cr_step1 = 'Step 1 of 2 - caries risk'; T.ar.cr_step1 = 'الخطوة 1 من 2 - خطر التسوس';
  T.en.cr_title = 'Caries risk assessment'; T.ar.cr_title = 'تقييم خطر التسوس';
  T.en.cr_sub = "The ADA caries risk form for patients over 6, in the dentist's own words. Tick one answer per line; the band follows the form's rule.";
  T.ar.cr_sub = 'نموذج خطر التسوس لدى ADA لمن هم فوق 6 سنوات. اختر إجابة واحدة لكل سطر، والفئة تتبع قاعدة النموذج نفسه.';
  T.en.cr_running = 'Running band'; T.ar.cr_running = 'الفئة الحالية';
  T.en.cr_none = 'Nothing ticked yet'; T.ar.cr_none = 'لم يُختر شيء بعد';
  T.en.cr_next = 'Continue to the urgency questions'; T.ar.cr_next = 'تابع إلى أسئلة الاستعجال';
  T.en.cr_back = 'Back to the caries form'; T.ar.cr_back = 'رجوع إلى نموذج التسوس';
  T.en.cr_err = 'Answer every line before continuing.'; T.ar.cr_err = 'أجب عن كل سطر قبل المتابعة.';
  T.en.cr_step2 = 'Step 2 of 2 - urgency today'; T.ar.cr_step2 = 'الخطوة 2 من 2 - الاستعجال اليوم';
  T.en.cr_caries_done = 'Caries risk answered'; T.ar.cr_caries_done = 'تمت الإجابة عن خطر التسوس';
  T.en.cr_result = 'Result'; T.ar.cr_result = 'النتيجة';
  T.en.cr_caries_l = 'Caries risk'; T.ar.cr_caries_l = 'خطر التسوس';
  T.en.cr_urg_l = 'Urgency today'; T.ar.cr_urg_l = 'الاستعجال اليوم';
  T.en.cr_caries_n = 'From the ADA form answers'; T.ar.cr_caries_n = 'من إجابات نموذج ADA';
  T.en.cr_urg_n = 'From the three urgency questions'; T.ar.cr_urg_n = 'من أسئلة الاستعجال الثلاثة';
  T.en.cr_src = 'Criteria from the ADA Caries Risk Assessment Form for patients over 6 (American Dental Association, 2009, revised 2011), used in our own words. The form rule: any high-risk finding makes the assessment high; otherwise any moderate finding makes it moderate; otherwise low. The dentist may raise or lower the band on clinical judgement.';
  T.ar.cr_src = 'المعايير من نموذج تقييم خطر التسوس لدى جمعية طب الأسنان الأمريكية (2009، مراجعة 2011) لمن هم فوق 6 سنوات، بصياغتنا. قاعدة النموذج: أي عامل عالي الخطورة يجعل التقييم مرتفعاً، وإلا فأي عامل متوسط يجعله متوسطاً، وإلا فمنخفض. وللطبيب رفع الفئة أو خفضها بحكمه السريري.';
  T.en.acct_title = 'Your clinic on this device';
  T.ar.acct_title = '\u0639\u064a\u0627\u062f\u062a\u0643 \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u062c\u0647\u0627\u0632';
  T.en.acct_edit = 'Edit details'; T.ar.acct_edit = '\u0639\u062f\u0651\u0644 \u0627\u0644\u0628\u064a\u0627\u0646\u0627\u062a';
  T.en.acct_save = 'Save changes'; T.ar.acct_save = '\u0627\u062d\u0641\u0637 \u0627\u0644\u062a\u063a\u064a\u064a\u0631\u0627\u062a';
  T.en.acct_cancel = 'Cancel'; T.ar.acct_cancel = '\u0625\u0644\u063a\u0627\u0621';
  T.en.acct_forget = 'Forget this clinic on this device';
  T.ar.acct_forget = '\u0627\u0646\u0633\u064e \u0647\u0630\u0647 \u0627\u0644\u0639\u064a\u0627\u062f\u0629 \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u062c\u0647\u0627\u0632';
  T.en.acct_forget_q = 'Remove this clinic and its quote history from this device? The link you shared keeps working for other people.';
  T.ar.acct_forget_q = '\u0625\u0632\u0627\u0644\u0629 \u0647\u0630\u0647 \u0627\u0644\u0639\u064a\u0627\u062f\u0629 \u0648\u0633\u062c\u0644 \u0639\u0631\u0648\u0636\u0647\u0627 \u0645\u0646 \u0647\u0630\u0627 \u0627\u0644\u062c\u0647\u0627\u0632\u061f \u0627\u0644\u0631\u0627\u0628\u0637 \u0627\u0644\u0630\u064a \u0634\u0627\u0631\u0643\u062a\u0647 \u064a\u0628\u0642\u0649 \u0639\u0627\u0645\u0644\u0627\u064b \u0644\u0644\u0622\u062e\u0631\u064a\u0646.';
  T.en.acct_ledger = 'Quotes made on this device';
  T.ar.acct_ledger = '\u0639\u0631\u0648\u0636 \u0623\u0646\u0634\u0626\u062a \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u062c\u0647\u0627\u0632';
  T.en.acct_saved = 'Saved.'; T.ar.acct_saved = '\u062a\u0645 \u0627\u0644\u062d\u0641\u0638.';
  T.en.risk_band_t = 'Where this sits';
  T.ar.risk_band_t = '\u0645\u0648\u0642\u0639 \u0627\u0644\u062d\u0627\u0644\u0629';
  T.en.risk_band_note = 'Green, yellow and red are the colours the ADA caries risk forms use for low, moderate and high. The WHO publishes no colour scheme.';
  T.ar.risk_band_note = '\u0627\u0644\u0623\u062e\u0636\u0631 \u0648\u0627\u0644\u0623\u0635\u0641\u0631 \u0648\u0627\u0644\u0623\u062d\u0645\u0631 \u0647\u064a \u0623\u0644\u0648\u0627\u0646 \u0646\u0645\u0627\u0630\u062c ADA \u0644\u0641\u0626\u0627\u062a \u0627\u0644\u062e\u0637\u0631\u060c \u0648\u0644\u0627 \u062a\u0646\u0634\u0631 WHO \u0645\u062b\u0644 \u0647\u0630\u0627 \u0627\u0644\u062a\u062f\u0631\u062c.';
  T.en.risk_review = 'Follow-up';
  T.ar.risk_review = '\u0627\u0644\u0645\u0631\u0627\u062c\u0639\u0629';
  T.en.risk_review_val = 'every 3 to 12 months, shorter with higher risk';
  T.ar.risk_review_val = '\u0643\u0644 3 \u0625\u0644\u0649 12 \u0634\u0647\u0631\u0627\u064b\u060c \u0648\u0623\u0642\u0635\u0631 \u0643\u0644\u0645\u0627 \u0632\u0627\u062f \u0627\u0644\u062e\u0637\u0631';
  T.en.risk_short = '3 months'; T.ar.risk_short = '3 \u0634\u0647\u0648\u0631';
  T.en.risk_long = '12 months'; T.ar.risk_long = '12 \u0634\u0647\u0631\u0627\u064b';
  T.en.risk_src = 'Risk bands: ADA Caries Risk Assessment forms (low, moderate, high). Interval: EFP S3 clinical practice guideline, 2022, supportive periodontal care at 3 to 12 months, tailored to the risk profile. The ADA forms use green, yellow and red for the three bands; the WHO publishes no such scheme. Neither body publishes a fixed recall interval by band. Your dentist sets the date, and a visit your dentist has already booked is not to be skipped.';
  T.ar.risk_src = '\u0641\u0626\u0627\u062a \u0627\u0644\u062e\u0637\u0631: \u0646\u0645\u0627\u0630\u062c \u062a\u0642\u064a\u064a\u0645 \u062e\u0637\u0631 \u0627\u0644\u062a\u0633\u0648\u0633 \u0644\u062f\u0649 ADA (\u0645\u0646\u062e\u0641\u0636\u060c \u0645\u062a\u0648\u0633\u0637\u060c \u0645\u0631\u062a\u0641\u0639). \u0627\u0644\u0645\u062f\u0629: \u062f\u0644\u064a\u0644 EFP S3 \u0627\u0644\u0633\u0631\u064a\u0631\u064a\u060c 2022\u060c \u0631\u0639\u0627\u064a\u0629 \u062f\u0627\u0639\u0645\u0629 \u0643\u0644 3 \u0625\u0644\u0649 12 \u0634\u0647\u0631\u0627\u064b \u062d\u0633\u0628 \u0627\u0644\u062e\u0637\u0631. \u0644\u0627 \u062a\u0646\u0634\u0631 ADA \u0648\u0644\u0627 WHO \u062a\u062f\u0631\u062c\u0627\u064b \u0644\u0648\u0646\u064a\u0627\u064b \u0648\u0644\u0627 \u0645\u0648\u0639\u062f\u0627\u064b \u062b\u0627\u0628\u062a\u0627\u064b \u0644\u0644\u0645\u0631\u0627\u062c\u0639\u0629 \u062d\u0633\u0628 \u0627\u0644\u0641\u0626\u0629. \u0637\u0628\u064a\u0628\u0643 \u0647\u0648 \u0645\u0646 \u064a\u062d\u062f\u062f \u0627\u0644\u0645\u0648\u0639\u062f\u060c \u0648\u0644\u0627 \u064a\u064f\u062a\u062e\u0637\u0651\u0649 \u0645\u0648\u0639\u062f \u062d\u062f\u062f\u0647 \u0637\u0628\u064a\u0628\u0643.';

  /* ---------------- risk check ---------------- */
  var RISK = [
    {
      key: 'main', red: false,
      q: { en: 'What is the main problem today?', ar: 'ما المشكلة الأساسية اليوم؟' },
      opts: [
        { v: 0, en: 'A check-up, a cleaning, or a price question', ar: 'فحص أو تنظيف أو سؤال عن السعر' },
        { v: 1, en: 'Pain that comes and goes', ar: 'ألم يأتي ويذهب' },
        { v: 2, en: 'Constant pain, or pain that wakes you at night', ar: 'ألم مستمر، أو ألم يوقظك ليلاً' },
        { v: 3, red: true, en: 'A tooth has been knocked out or badly broken', ar: 'سنّ انخلع أو تكسر بشدة' }
      ]
    },
    {
      key: 'swell', red: false,
      q: { en: 'Is there swelling?', ar: 'هل هناك تورّم؟' },
      opts: [
        { v: 0, en: 'No swelling', ar: 'لا يوجد تورّم' },
        { v: 1, en: 'Swelling at the gum or in the cheek', ar: 'تورّم في اللثة أو الخد' },
        { v: 3, red: true, en: 'Swelling is closing the eye, or spreading to the jaw or neck', ar: 'تورّم يغلق العين أو يمتد للفك أو الرقبة' }
      ]
    },
    {
      key: 'signs', red: false,
      q: { en: 'Any of these with it?', ar: 'هل معك أي من هذه؟' },
      opts: [
        { v: 0, en: 'None of these', ar: 'لا شيء من هذه' },
        { v: 1, en: 'Fever, or feeling generally unwell', ar: 'ارتفاع في الحرارة أو إحساس بتعب عام' },
        { v: 3, red: true, en: 'Trouble breathing or swallowing', ar: 'صعوبة في التنفس أو البلع' }
      ]
    }
  ];

  function riskState() { var d = draft(); if (!d.risk) d.risk = {}; return d.risk; }

  /* ---------------- the clinic's own account on this device ---------------- */
  var acctEdit = false;

  function paintAccount() {
    var box = $('#clinicAcct');
    if (!box) return;
    if (!active) { box.innerHTML = ''; return; }
    var led = S.get(NS + '.' + active.code + '.ledger', []) || [];
    var h = '';
    if (active.custom) {
      h += '<div style="border-top:1px solid var(--cream);margin-top:12px;padding-top:10px">' +
        '<div class="cl-sec" style="margin:0 0 6px">' + esc(t('acct_title')) + '</div>';
      if (acctEdit) {
        h += '<label class="field"><span>' + esc(t('unl_name')) + '</span><input id="acctName" type="text" value="' + esc(active.name_en) + '"></label>' +
          '<label class="field"><span>' + esc(t('unl_wa')) + '</span><input id="acctWa" type="tel" dir="ltr" value="' + esc(digits(active.whatsapp)) + '"></label>' +
          '<div class="cl-grid2"><label class="field"><span>' + esc(t('unl_area')) + '</span><input id="acctArea" type="text" value="' + esc(active.area || '') + '"></label>' +
          '<label class="field"><span>' + esc(t('unl_city')) + '</span><input id="acctCity" type="text" value="' + esc(active.city || '') + '"></label></div>' +
          '<div class="cl-actions"><button class="btn btn-primary btn-sm" id="acctSave" type="button">' + esc(t('acct_save')) + '</button>' +
          '<button class="btn btn-ghost btn-sm" id="acctCancel" type="button">' + esc(t('acct_cancel')) + '</button></div>';
      } else {
        h += '<p class="cl-hint" style="margin:0 0 8px">' + esc(active.name_en) + ' &middot; ' + ltr('+' + digits(active.whatsapp)) +
          (active.area || active.city ? ' &middot; ' + esc([active.area, active.city].filter(Boolean).join(', ')) : '') + '</p>' +
          '<div class="cl-actions"><button class="btn btn-ghost btn-sm" id="acctEditBtn" type="button">' + esc(t('acct_edit')) + '</button>' +
          '<button class="btn btn-ghost btn-sm" id="acctLink" type="button">' + esc(t('unl_copy_link')) + '</button></div>' +
          '<a class="btn btn-ghost btn-sm btn-block" id="acctMail" href="' + esc(mailtoAdd(active)) + '" style="margin-top:8px">' + esc(t('unl_mail')) + '</a>' +
          '<button class="btn btn-ghost btn-sm btn-block" id="acctForget" type="button" style="margin-top:8px">' + esc(t('acct_forget')) + '</button>';
      }
      h += '</div>';
    }
    if (led.length) {
      h += '<div style="border-top:1px solid var(--cream);margin-top:12px;padding-top:10px">' +
        '<div class="cl-sec" style="margin:0 0 4px">' + esc(t('acct_ledger')) + '</div><ul class="cl-list" style="max-height:140px">' +
        led.slice(0, 8).map(function (r) {
          return '<li style="padding:3px 2px;font-size:.8rem;color:var(--muted)">' + ltr(r.id) + ' &middot; ' + esc(r.ini) + ' &middot; ' + ltr(money(r.total) + ' ' + (data.currency || 'EGP')) + '</li>';
        }).join('') + '</ul></div>';
    }
    box.innerHTML = h;
  }

  function bindAccount() {
    var panel = $('#clinicPanel');
    if (!panel) return;
    panel.addEventListener('click', function (e) {
      var t2 = e.target;
      if (t2.id === 'acctEditBtn') { acctEdit = true; paintAccount(); return; }
      if (t2.id === 'acctCancel') { acctEdit = false; paintAccount(); return; }
      if (t2.id === 'acctSave') {
        var n = ($('#acctName').value || '').trim(), w = digits($('#acctWa').value);
        if (!n || w.length < 8) return;
        active.name_en = n; active.name_ar = n; active.whatsapp = w;
        active.area = ($('#acctArea').value || '').trim(); active.city = ($('#acctCity').value || '').trim();
        custom[active.code] = active;
        S.set(NS + '.custom', custom);
        acctEdit = false;
        paintBar(); paintNote(); paintAccount(); render();
        return;
      }
      if (t2.id === 'acctLink') {
        copyText(shareLink(active.code)).then(function (ok) { flash($('#unlMsg'), ok ? t('a_copied') : shareLink(active.code)); });
        return;
      }
      if (t2.id === 'acctForget') {
        if (!window.confirm(t('acct_forget_q'))) return;
        delete custom[active.code];
        S.set(NS + '.custom', custom);
        S.del(draftKey(active.code));
        S.del(NS + '.' + active.code + '.ledger');
        acctEdit = false;
        var d0 = defaultClinic();
        if (d0) setClinic(d0.code); else { active = null; paintBar(); render(); }
        return;
      }
    });
  }

  function riskLevel(r) {
    var score = 0, red = false;
    RISK.forEach(function (q) {
      var a = r[q.key];
      if (a == null) return;
      var opt = q.opts.filter(function (o) { return o.v === a.v; })[0];
      if (!opt) return;
      score += opt.v;
      if (opt.red) red = true;
    });
    if (red || score >= 4) return 'high';
    if (score >= 2) return 'mid';
    return 'low';
  }

  /* ---- Stage 1: the ADA Caries Risk Assessment (form for patients over 6) ---- */
  var CARIES = [
    { id: 'fl', g: 'contrib', en: 'Fluoride exposure (water, supplements, professional applications, toothpaste)',
      ar: 'التعرض للفلورايد (الماء أو المكملات أو التطبيقات المهنية أو المعجون)',
      o: [['low', 'Yes', 'نعم'], ['high', 'No', 'لا']] },
    { id: 'sug', g: 'contrib', en: 'Sugary foods or drinks, including juice, soft drinks, energy drinks and medicinal syrups',
      ar: 'أطعمة أو مشروبات سكرية، بما فيها العصائر والمشروبات الغازية ومشروبات الطاقة والشراب الدوائي',
      o: [['low', 'Mainly at mealtimes', 'أساساً مع الوجبات'], ['mod', 'Prolonged between meals', 'لفترات طويلة بين الوجبات'], ['high', 'Frequent, all day', 'متكرر طوال اليوم']] },
    { id: 'sib', g: 'contrib', en: 'Caries in mother, caregiver or siblings (ages 6 to 14)',
      ar: 'تسوس لدى الأم أو مقدم الرعاية أو الأشقاء (من 6 إلى 14 سنة)',
      o: [['low', 'None in 24 months', 'لا شيء في 24 شهراً'], ['mod', 'In the last 7 to 23 months', 'في آخر 7 إلى 23 شهراً'], ['high', 'In the last 6 months', 'في آخر 6 أشهر']] },
    { id: 'home', g: 'contrib', en: 'Dental home: a regular clinic the patient attends',
      ar: 'عيادة منتظمة يتابع فيها المريض',
      o: [['low', 'Yes', 'نعم'], ['mod', 'No', 'لا']] },
    { id: 'needs', g: 'health', en: 'Special health care needs that limit oral care',
      ar: 'احتياجات صحية خاصة تحدّ من العناية بالفم',
      o: [['low', 'No', 'لا'], ['mod', 'Yes, over 14', 'نعم، فوق 14'], ['high', 'Yes, 6 to 14', 'نعم، من 6 إلى 14']] },
    { id: 'chemo', g: 'health', en: 'Chemotherapy or radiation therapy',
      ar: 'علاج كيميائي أو إشعاعي',
      o: [['low', 'No', 'لا'], ['high', 'Yes', 'نعم']] },
    { id: 'eat', g: 'health', en: 'Eating disorder',
      ar: 'اضطراب في الأكل',
      o: [['low', 'No', 'لا'], ['mod', 'Yes', 'نعم']] },
    { id: 'meds', g: 'health', en: 'Medicines that reduce saliva',
      ar: 'أدوية تقلّل اللعاب',
      o: [['low', 'No', 'لا'], ['mod', 'Yes', 'نعم']] },
    { id: 'drug', g: 'health', en: 'Drug or alcohol misuse',
      ar: 'إساءة استخدام أدوية أو كحول',
      o: [['low', 'No', 'لا'], ['mod', 'Yes', 'نعم']] },
    { id: 'new36', g: 'clinical', en: 'New cavities or fillings in the last 36 months',
      ar: 'تسوس أو حشوات جديدة في آخر 36 شهراً',
      o: [['low', 'None', 'لا شيء'], ['mod', '1 or 2', 'واحد أو اثنان'], ['high', '3 or more', 'ثلاثة أو أكثر']] },
    { id: 'cav', g: 'clinical', en: 'Cavities or fillings visible now, on X-ray or in the mouth',
      ar: 'تسوس أو حشوات ظاهرة الآن، بالأشعة أو في الفم',
      o: [['low', 'None', 'لا شيء'], ['mod', '1 or 2', 'واحد أو اثنان'], ['high', '3 or more', 'ثلاثة أو أكثر']] },
    { id: 'miss', g: 'clinical', en: 'Teeth lost to decay in the last 36 months',
      ar: 'أسنان فُقدت بسبب التسوس في آخر 36 شهراً',
      o: [['low', 'No', 'لا'], ['high', 'Yes', 'نعم']] },
    { id: 'plaque', g: 'clinical', en: 'Visible plaque', ar: 'جير أو بلاك ظاهر',
      o: [['low', 'No', 'لا'], ['mod', 'Yes', 'نعم']] },
    { id: 'morph', g: 'clinical', en: 'Tooth shape that makes cleaning hard',
      ar: 'شكل أسنان يصعّب التنظيف',
      o: [['low', 'No', 'لا'], ['mod', 'Yes', 'نعم']] },
    { id: 'inter', g: 'clinical', en: 'Fillings between the teeth', ar: 'حشوات بين الأسنان',
      o: [['low', 'No', 'لا'], ['mod', 'Yes', 'نعم']] },
    { id: 'root', g: 'clinical', en: 'Exposed root surfaces', ar: 'أسطح جذور مكشوفة',
      o: [['low', 'No', 'لا'], ['mod', 'Yes', 'نعم']] },
    { id: 'over', g: 'clinical', en: 'Fillings with overhangs, open margins or food packing',
      ar: 'حشوات بحواف زائدة أو غير محكمة أو احتباس طعام',
      o: [['low', 'No', 'لا'], ['mod', 'Yes', 'نعم']] },
    { id: 'appl', g: 'clinical', en: 'Fixed or removable brace or appliance',
      ar: 'تقويم أو جهاز ثابت أو متحرك',
      o: [['low', 'No', 'لا'], ['mod', 'Yes', 'نعم']] },
    { id: 'dry', g: 'clinical', en: 'Severe dry mouth', ar: 'جفاف شديد في الفم',
      o: [['low', 'No', 'لا'], ['high', 'Yes', 'نعم']] }
  ];
  var CARIES_GROUPS = [
    ['contrib', 'Contributing conditions', 'عوامل مساعدة'],
    ['health', 'General health', 'الصحة العامة'],
    ['clinical', 'Clinical findings', 'الفحص السريري']
  ];

  function cariesBand(c) {
    var any = false, high = false, mod = false;
    CARIES.forEach(function (q) {
      var v = c[q.id];
      if (!v) return;
      any = true;
      if (v === 'high') high = true;
      if (v === 'mod') mod = true;
    });
    if (high) return 'high';
    if (mod) return 'mod';
    return any ? 'low' : null;
  }

  function riskState() { var d = draft(); if (!d.risk) d.risk = { stage: 1, caries: {}, urg: {} }; return d.risk; }

  function renderRisk() {
    var st = riskState();
    if (!st.stage) st.stage = 1;
    if (!st.caries) st.caries = {};
    if (!st.urg) st.urg = {};
    if (st.stage === 1) return renderCariesStage(st);
    if (st.stage === 2) return renderUrgStage(st);
    return renderRiskResult(st);
  }

  function renderCariesStage(st) {
    var done = Object.keys(st.caries).length;
    var body = CARIES_GROUPS.map(function (g) {
      var rows = CARIES.filter(function (q) { return q.g === g[0]; }).map(function (q) {
        var opts = q.o.map(function (o) {
          var on = st.caries[q.id] === o[0];
          return '<button class="cr-opt cr-' + o[0] + (on ? ' on' : '') + '" type="button" data-c="' + q.id + '" data-v="' + o[0] + '">' + esc(lang === 'ar' ? o[2] : o[1]) + '</button>';
        }).join('');
        return '<div class="cr-row"><div class="cr-q">' + esc(lang === 'ar' ? q.ar : q.en) + '</div><div class="cr-opts">' + opts + '</div></div>';
      }).join('');
      return '<details class="cr-group" open><summary>' + esc(lang === 'ar' ? g[2] : g[1]) + '</summary>' + rows + '</details>';
    }).join('');
    var band = cariesBand(st.caries);
    $('#view').innerHTML =
      '<div class="card">' +
        '<div class="cl-sec" style="margin-top:0"><span>' + esc(t('cr_step1')) + '</span><small>' + esc(done + '/' + CARIES.length) + '</small></div>' +
        '<h1 class="cl-h1">' + esc(t('cr_title')) + '</h1>' +
        '<p class="cl-sub">' + esc(t('cr_sub')) + '</p>' +
        '<label class="field"><span>' + esc(t('r_name')) + '</span><input id="rName" type="text" autocomplete="off" placeholder="' + esc(t('r_name_ph')) + '"></label>' +
        '<div id="crBody">' + body + '</div>' +
        '<div class="cr-sum"><span>' + esc(t('cr_running')) + '</span><b class="cr-badge cr-' + (band || 'none') + '">' + esc(band ? t('r_' + band + '_t') : t('cr_none')) + '</b></div>' +
        '<button class="btn btn-primary btn-block" id="crNext" type="button" style="margin-top:12px">' + esc(t('cr_next')) + '</button>' +
        '<div class="cl-err" id="crErr"></div>' +
        '<p class="cl-hint">' + esc(t('cr_src')) + '</p>' +
      '</div>';
  }

  function renderUrgStage(st) {
    var r = st.urg;
    var body = RISK.map(function (q) {
      var opts = q.opts.map(function (o) {
        var on = r[q.key] && r[q.key].v === o.v;
        return '<button class="opt' + (on ? ' on' : '') + '" type="button" data-q="' + q.key + '" data-v="' + o.v + '">' +
          '<span class="dot"></span><span>' + esc(lang === 'ar' ? o.ar : o.en) + '</span></button>';
      }).join('');
      return '<div class="risk-q"><div class="risk-qt">' + esc(lang === 'ar' ? q.q.ar : q.q.en) + '</div><div class="risk-opts">' + opts + '</div></div>';
    }).join('');
    $('#view').innerHTML =
      '<div class="card">' +
        '<div class="cl-sec" style="margin-top:0"><span>' + esc(t('cr_step2')) + '</span><small>' + esc(t('cr_caries_done')) + '</small></div>' +
        '<h1 class="cl-h1">' + esc(t('r_title')) + '</h1>' +
        '<p class="cl-sub">' + esc(t('r_sub')) + '</p>' +
        '<div id="rQs">' + body + '</div>' +
        '<button class="btn btn-primary btn-block" id="rGo" type="button" style="margin-top:6px">' + esc(t('r_finish')) + '</button>' +
        '<button class="btn btn-ghost btn-sm btn-block" id="rBack" type="button" style="margin-top:8px">' + esc(t('cr_back')) + '</button>' +
        '<div class="cl-err" id="rErr"></div>' +
        '<p class="cl-hint">' + esc(t('r_note')) + '</p>' +
      '</div>';
  }

  function renderRiskResult(st) {
    var lvl = riskLevel(st.urg), band = cariesBand(st.caries) || 'low';
    var out = $('#view');
    out.innerHTML =
      '<div class="card">' +
        '<div class="cl-sec" style="margin-top:0"><span>' + esc(t('cr_result')) + '</span></div>' +
        '<div class="res-2">' +
          '<div class="res-box res-caries res-' + band + '">' +
            '<div class="res-k">' + esc(t('cr_caries_l')) + '</div>' +
            '<div class="res-v">' + esc(t('r_' + band + '_t')) + '</div>' +
            '<div class="res-n">' + esc(t('cr_caries_n')) + '</div>' +
          '</div>' +
          '<div class="res-box res-urg res-' + lvl + '">' +
            '<div class="res-k">' + esc(t('cr_urg_l')) + '</div>' +
            '<div class="res-v">' + esc(t('r_' + lvl + '_t')) + '</div>' +
            '<div class="res-n">' + esc(t('cr_urg_n')) + '</div>' +
          '</div>' +
        '</div>' +
        (lvl === 'high' ? '<div class="redflag" style="margin-top:12px"><b>' + esc(t('r_redflag_t')) + '</b>' + esc(t('r_redflag')) + '</div>' : '') +
        '<p class="cl-sub" style="margin-top:12px">' + esc(t('r_' + lvl)) + '</p>' +
        riskBar(band) +
        '<div class="cl-actions" style="margin-top:14px">' +
          (active.whatsapp
            ? '<a class="btn btn-coral" id="rWa" target="_blank" rel="noopener" href="' + esc(waLink(active.whatsapp, riskMessage(st))) + '">' + esc(t('r_send')) + '</a>'
            : '<a class="btn btn-coral" id="rWa" href="' + esc(telLink(active)) + '">' + esc(t('call_clinic')) + '</a>') +
          '<button class="btn btn-ghost" id="rCopy" type="button">' + esc(t('r_copy')) + '</button>' +
        '</div>' +
        '<button class="btn btn-ghost btn-sm btn-block" id="rAgain" type="button" style="margin-top:8px">' + esc(t('r_again')) + '</button>' +
        '<div class="cl-msg" id="rMsg"></div>' +
      '</div>';
  }

  function riskBar(band) {
    var idx = { low: 0, mid: 1, high: 2 }[band] || 0;
    var keys = ['low', 'mid', 'high'];
    var segs = keys.map(function (k, i) {
      return '<div class="rb-seg rb-' + k + (i === idx ? ' on' : '') + '">' + esc(t('r_' + k + '_t')) + '</div>';
    }).join('');
    return '<div class="riskbar">' +
      '<div class="rb-head"><b>' + esc(t('risk_band_t')) + '</b><span>' + esc(t('risk_band_note')) + '</span></div>' +
      '<div class="rb-track">' + segs + '</div>' +
      '<div class="rb-scale"><span>' + esc(t('risk_short')) + '</span><span>' + esc(t('risk_long')) + '</span></div>' +
      '<div class="rb-review"><b>' + esc(t('risk_review')) + ':</b> ' + esc(t('risk_review_val')) + '</div>' +
      '<p class="rb-src">' + esc(t('risk_src')) + '</p>' +
      '</div>';
  }

  function riskMessage(st) {
    var ar = lang === 'ar', L = [], band = cariesBand(st.caries) || 'low', lvl = riskLevel(st.urg);
    L.push(ar ? 'تقييم - Take-a-Bite' : 'Take-a-Bite assessment');
    L.push((ar ? 'العيادة: ' : 'Clinic: ') + active.code);
    var nameEl = $('#rName');
    L.push((ar ? 'المريض: ' : 'Patient: ') + ((nameEl && nameEl.value.trim()) || '-'));
    L.push((ar ? 'خطر التسوس (نموذج ADA): ' : 'Caries risk (ADA form): ') + t('r_' + band + '_t'));
    L.push((ar ? 'درجة الاستعجال: ' : 'Urgency: ') + t('r_' + lvl + '_t'));
    L.push('');
    L.push(ar ? 'إجابات الاستعجال:' : 'Urgency answers:');
    RISK.forEach(function (q, i) {
      var a = st.urg[q.key];
      L.push((i + 1) + '. ' + (ar ? q.q.ar : q.q.en) + ' ' + (a ? a.label : '-'));
    });
    return L.join('\n');
  }

  /* ---------------- aftercare ---------------- */
  function renderAfterIndex() {
    var cards = AFTER_ORDER.map(function (k) {
      var a = AFTER[k][lang] || AFTER[k].en;
      return '<a class="ac-card" href="#aftercare/' + k + '"><b>' + esc(a.name) + '</b><small>' + esc(a.tag) + '</small></a>';
    }).join('');
    $('#view').innerHTML =
      '<div class="card">' +
        '<h1 class="cl-h1">' + esc(t('a_title')) + '</h1>' +
        '<p class="cl-sub">' + esc(t('a_sub')) + '</p>' +
        '<div class="ac-grid">' + cards + '</div>' +
      '</div>';
  }

  function renderAfter(key) {
    var a = AFTER[key] && (AFTER[key][lang] || AFTER[key].en);
    if (!a) { renderAfterIndex(); return; }
    var link = afterLink(key);
    var wa = active && active.whatsapp ? waLink(active.whatsapp, (lang === 'ar' ? 'استفسار عن ' : 'Question about ') + a.name) : '';
    $('#view').innerHTML =
      '<div class="ac-nav no-print"><a class="btn btn-ghost btn-sm" href="#aftercare">← ' + esc(t('a_back')) + '</a></div>' +
      '<div class="card">' +
        '<h1 class="cl-h1">' + esc(a.name) + '</h1>' +
        '<p class="cl-sub" style="margin-bottom:8px">' + esc(a.tag) + '</p>' +
        '<p style="font-size:.92rem;line-height:1.6">' + esc(a.intro) + '</p>' +
        '<div class="ac-sec ac-do"><h3>' + esc(t('a_do')) + '</h3><ul class="ac-list">' + a.dos.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' +
        '<div class="ac-sec ac-dont"><h3>' + esc(t('a_dont')) + '</h3><ul class="ac-list">' + a.donts.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' +
        '<div class="ac-sec"><h3>' + esc(t('a_tl')) + '</h3><ul class="ac-tl">' + a.tl.map(function (x) {
          return '<li><b>' + esc(x[0]) + '</b>' + esc(x[1]) + '</li>';
        }).join('') + '</ul></div>' +
        '<div class="ac-red"><h3>' + esc(t('a_red')) + '</h3><ul>' + a.red.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' +
        '<div class="ac-src"><b>' + esc(t('a_src')) + ':</b> ' + esc(a.src) + '. ' + esc(t('a_src_note')) + '</div>' +
        (isPublic(active) ? '' : '<div class="powered">' + esc(t('powered')) + ' <a href="' + esc(new URL('index.html', location.href).toString()) + '">Take-a-Bite</a></div>') +
      '</div>' +
      '<div class="card no-print">' +
        (wa ? '<a class="btn btn-coral btn-block" href="' + esc(wa) + '" target="_blank" rel="noopener">' + esc(t('a_wa')) + '</a>' : '') +
        '<div class="cl-actions">' +
          '<button class="btn btn-ghost" id="acCopy" type="button">' + esc(t('a_copy')) + '</button>' +
          '<button class="btn btn-ghost" id="acPrint" type="button">' + esc(t('a_print')) + '</button>' +
        '</div>' +
        '<div class="cl-msg" id="acMsg"></div>' +
        '<p class="cl-hint">' + esc(t('a_note')) + '</p>' +
      '</div>';
    $('#acCopy').addEventListener('click', function () { copyText(link).then(function (ok) { flash($('#acMsg'), ok ? t('a_copied') : link); }); });
    $('#acPrint').addEventListener('click', function () { window.print(); });
  }

  function afterLink(key) {
    var u = new URL(location.origin + location.pathname);
    u.searchParams.set('clinic', active ? active.code : '');
    if (active && active.custom) u.searchParams.set('u', customPayload(active));
    if (lang === 'ar') u.searchParams.set('lang', 'ar');
    u.hash = 'aftercare/' + key;
    return u.toString();
  }

  /* ---------------- router ---------------- */
  function route() {
    var h = location.hash.replace(/^#/, '');
    if (h.indexOf('i=') === 0) return { name: 'invoice', token: h.slice(2) };
    if (h.indexOf('aftercare/') === 0) return { name: 'after', key: h.slice(10) };
    if (h === 'risk') return { name: 'risk' };
    if (h === 'aftercare') return { name: 'after' };
    return { name: 'quote' };
  }

  function render() {
    if (!active) {
      $('#view').innerHTML = '<div class="card"><p class="cl-err">' + esc(t('p_none')) + '</p></div>';
      return;
    }
    var r = route();
    $$('.cl-tab').forEach(function (a) {
      var k = a.getAttribute('data-tab');
      var on = (k === 'quote' && (r.name === 'quote' || r.name === 'invoice')) || (k === 'risk' && r.name === 'risk') ||
        (k === 'aftercare' && r.name === 'after');
      a.classList.toggle('on', on);
    });
    if (r.name === 'invoice') { renderInvoice(r.token, !!(invoice && invoice.fresh && invoice.token === r.token)); return; }
    if (r.name === 'risk') { renderRisk(); return; }
    if (r.name === 'after') { r.key ? renderAfter(r.key) : renderAfterIndex(); return; }
    renderQuote();
  }

  window.addEventListener('hashchange', function () {
    if (route().name !== 'invoice') invoice = null;
    render();
  });

  /* ---------------- boot ---------------- */
  function registerCustom() {
    var raw = qs.get('u');
    var h = location.hash.replace(/^#/, '');
    var fromHash = false;
    if (!raw && h.indexOf('u=') === 0) { raw = h.slice(2); fromHash = true; }
    if (!raw) return;
    try {
      var o = JSON.parse(td.decode(unb64u(raw)));
      if (o && o.code) {
        custom[o.code] = {
          code: o.code, name_en: o.n || o.code, name_ar: o.n || o.code,
          whatsapp: o.w || '', area: o.a || '', city: o.c || '', instapay_handle: '',
          verified: false, locked_default: false, custom: true
        };
        S.set(NS + '.custom', custom);
        if (!activeCode) activeCode = o.code;
      }
    } catch (e) {}
    if (fromHash) {
      try { history.replaceState(null, '', location.pathname + location.search + '#quote'); } catch (e) {}
    }
  }

  function boot() {
    // The JSON is the source of truth; the copy in the page is only for opening the
    // file directly or a failed fetch, so a clinic added to the JSON still shows up.
    var load = fetch('clinics.json', { cache: 'no-store' }).then(function (r) { return r.json(); })
      .catch(function () {
        if (window.TAB_CLINICS_FALLBACK) return window.TAB_CLINICS_FALLBACK;
        throw new Error('clinics.json unavailable');
      });
    load.then(function (d) {
      if (d && d.clinics) { data = d; clinics = d.clinics.slice(); }
    }).catch(function () {
      if (window.TAB_CLINICS_FALLBACK) { data = window.TAB_CLINICS_FALLBACK; clinics = data.clinics.slice(); }
    }).then(function () {
      applyLang();
      bindView();
      bindAccount();
      registerCustom();
      var wanted = activeCode ? findClinic(activeCode) : null;
      var note = $('#clinicNote');
      if (activeCode && !wanted) {
        note.hidden = false;
        note.innerHTML = '<span>' + esc(t('unknown_clinic')) + '</span>';
        setTimeout(function () { paintNote(); }, 5000);
      }
      var c = wanted || defaultClinic();
      if (c) setClinic(c.code, { fromLink: !!qs.get('clinic') });
      else render();
    });
  }

  boot();
})();
