/* ⋮ on a post (Feed and Profile), the same extras as the phone app:
   📌 pin my post to my profile · ©️ report a copyright problem (somebody else's post) · ©️ answer a report against my post */
(function () {
  'use strict';
  var EN = (function () { try { return localStorage.getItem('camfeed_lang') === 'en'; } catch (e) { return false; } })();
  var L = {
    pin: ['📌 ខ្ទាស់នៅលើប្រូហ្វាល', '📌 Pin to my profile'], unpin: ['📌 ឈប់ខ្ទាស់ពីប្រូហ្វាល', '📌 Unpin from my profile'], pinDone: ['បានខ្ទាស់ (ច្រើនបំផុត 3)', 'Pinned (3 at most)'], unpinDone: ['បានឈប់ខ្ទាស់', 'Unpinned'],
    cr: ['©️ រាយការណ៍ការរំលោភកម្មសិទ្ធិ', '©️ Report a copyright problem'], crD: ['សម្រាប់ម្ចាស់ស្នាដៃពិត (ឬអ្នកតំណាង)។ CamFeed នឹងពិនិត្យ ហើយដកការបង្ហោះចេញ បើវាពិតជាការរំលោភ។', 'For the real owner of the work (or someone acting for them). CamFeed checks it and removes the post if it really breaks copyright.'],
    crO: ['ស្នាដៃដើមរបស់ខ្ញុំ (តំណ ឬកន្លែងដែលមាន)', 'My original work (a link, or where it is)'], crW: ['ពន្យល់៖ ស្នាដៃអ្វី ហើយហេតុអ្វីជារបស់អ្នក', 'Explain: which work, and why it is yours'],
    crA: ['ខ្ញុំបញ្ជាក់ថា ព័ត៌មាននេះពិតប្រាកដ ហើយខ្ញុំជាម្ចាស់ស្នាដៃ ឬមានសិទ្ធិតំណាងម្ចាស់។ ការរាយការណ៍មិនពិតអាចនាំឲ្យគណនីរបស់ខ្ញុំត្រូវបានដាក់កម្រិត។', 'I confirm this is true, and I own the work or may act for the owner. A false report can get my account limited.'],
    crNeed: ['សូមដាក់ស្នាដៃដើម ឬពន្យល់បន្ថែម', 'Please add the original work or explain more'], crAgree: ['សូមបញ្ជាក់ខាងលើសិន', 'Please confirm first'], crSent: ['បានផ្ញើទៅ CamFeed ហើយ។ យើងនឹងពិនិត្យ ហើយប្រាប់អ្នកវិញ។', 'Sent to CamFeed. We will check it and tell you.'],
    crDup: ['អ្នកបានរាយការណ៍ការបង្ហោះនេះរួចហើយ', 'You already reported this post'], crLim: ['ថ្ងៃនេះអ្នករាយការណ៍ច្រើនពេកហើយ', 'Too many reports today'], crFail: ['បញ្ជូនមិនបាន', 'Could not send'], send: ['ផ្ញើទៅ CamFeed', 'Send to CamFeed'],
    ans: ['©️ ឆ្លើយការរាយការណ៍កម្មសិទ្ធិ', '©️ Answer the copyright report'], ansHint: ['ឧ. ខ្ញុំថតវីដេអូនេះដោយខ្លួនឯង ឬខ្ញុំមានការអនុញ្ញាតពីម្ចាស់', 'e.g. I filmed this video myself, or the owner allowed me'], ansSent: ['បានផ្ញើចម្លើយទៅ CamFeed ហើយ', 'Your answer was sent to CamFeed'],
    cancel: ['បោះបង់', 'Cancel'], sendA: ['ផ្ញើ', 'Send'], net: ['បណ្ដាញមានបញ្ហា', 'Network problem']
  };
  var t = function (k) { return (L[k] || [k, k])[EN ? 1 : 0]; };
  var api = function (u, b) {
    return fetch(u, b ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) } : { cache: 'no-store' })
      .then(function (r) { return r.json().then(function (j) { j = j || {}; j._status = r.status; if (!r.ok && j.success !== false) j.success = false; return j; }); }).catch(function () { return { success: false }; });
  };
  var el = function (tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  var me = (function () { try { return JSON.parse(localStorage.getItem('camfeed_user') || 'null'); } catch (e) { return null; } })();
  if (!me) return;
  function toast(s) { var d = el('div', '', s); d.style.cssText = 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:rgba(17,17,17,.9);color:#fff;padding:10px 16px;border-radius:18px;z-index:9500;font-size:14px;max-width:90vw;text-align:center'; document.body.appendChild(d); setTimeout(function () { d.remove(); }, 2800); }
  var css = el('style');
  css.textContent = '.po-veil{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9000;display:flex;align-items:center;justify-content:center;padding:14px}.po-box{background:#fff;color:#111;border-radius:16px;padding:18px;width:100%;max-width:460px;max-height:88vh;overflow-y:auto}' +
    '.po-box h3{margin:0 0 8px;font-size:17px}.po-box p{margin:0 0 10px;color:#65676b;font-size:13.5px}.po-box textarea,.po-box input[type=text]{width:100%;box-sizing:border-box;border:1px solid #ccd0d5;border-radius:10px;padding:10px 12px;font-size:15px;font-family:inherit;margin-bottom:8px}' +
    '.po-box label{display:flex;gap:8px;align-items:flex-start;font-size:13px;margin:6px 0}.po-act{display:flex;gap:8px;justify-content:flex-end;margin-top:10px}.po-b{border:none;border-radius:10px;padding:9px 16px;font-weight:700;font-family:inherit;cursor:pointer;background:#1877f2;color:#fff}.po-b.gray{background:#e4e6eb;color:#111}' +
    'html[data-theme="dark"] .po-box{background:#242526;color:#e4e6eb}';
  document.head.appendChild(css);
  function modal(build) { var v = el('div', 'po-veil'), b = el('div', 'po-box'); v.appendChild(b); var close = function () { v.remove(); }; v.addEventListener('click', function (e) { if (e.target === v) close(); }); build(b, close); document.body.appendChild(v); }
  function btn(text, cls, fn) { var b = el('button', 'po-b ' + (cls || ''), text); b.type = 'button'; b.onclick = fn; return b; }

  var pins = null;
  async function loadPins() { var d = await api('/api/pins?email=' + encodeURIComponent(me.email)); pins = d && d.success ? (d.ids || []).map(Number) : []; }

  function claimForm(postId) {
    modal(function (b, close) {
      b.appendChild(el('h3', '', t('cr'))); b.appendChild(el('p', '', t('crD')));
      var o = el('input'); o.type = 'text'; o.maxLength = 500; o.placeholder = t('crO'); b.appendChild(o);
      var w = el('textarea'); w.rows = 4; w.maxLength = 1000; w.placeholder = t('crW'); b.appendChild(w);
      var lb = el('label'), cb = el('input'); cb.type = 'checkbox'; lb.appendChild(cb); lb.appendChild(el('span', '', t('crA'))); b.appendChild(lb);
      var a = el('div', 'po-act'); a.appendChild(btn(t('cancel'), 'gray', close));
      var go = btn(t('send'), '', async function () {
        if (o.value.trim().length < 3 && w.value.trim().length < 10) { toast(t('crNeed')); return; }
        if (!cb.checked) { toast(t('crAgree')); return; }
        go.disabled = true;
        var r = await api('/api/copyright/claim', { post_id: postId, original: o.value.trim(), note: w.value.trim(), agree: true });
        go.disabled = false;
        if (r.success) { close(); toast(t('crSent')); return; }
        toast(r._status === 409 || r.error === 'already' ? t('crDup') : (r._status === 429 || r.error === 'limit' ? t('crLim') : t('crFail')));
      });
      a.appendChild(go); b.appendChild(a);
    });
  }
  function answerForm(postId) {
    modal(function (b, close) {
      b.appendChild(el('h3', '', t('ans')));
      var w = el('textarea'); w.rows = 4; w.maxLength = 1000; w.placeholder = t('ansHint'); b.appendChild(w);
      var a = el('div', 'po-act'); a.appendChild(btn(t('cancel'), 'gray', close));
      var go = btn(t('sendA'), '', async function () {
        if (w.value.trim().length < 5) { w.focus(); return; }
        go.disabled = true; var r = await api('/api/copyright/answer', { post_id: postId, note: w.value.trim() }); go.disabled = false;
        if (r.success) { close(); toast(t('ansSent')); } else toast(t('crFail'));
      });
      a.appendChild(go); b.appendChild(a); setTimeout(function () { w.focus(); }, 50);
    });
  }
  async function decorate(menu, postId) {
    if (!menu || menu.dataset.po === '1') return; menu.dataset.po = '1';
    var mine = /openEditPostModal/.test(menu.innerHTML);
    var add = function (text, fn, color, first) { var b = el('button', '', text); b.type = 'button'; if (color) b.style.color = color; b.onclick = function (e) { e.stopPropagation(); menu.style.display = 'none'; fn(); }; if (first) menu.insertBefore(b, menu.firstChild); else menu.appendChild(b); return b; };
    if (!mine) { add(t('cr'), function () { claimForm(postId); }, '#d93025'); return; }
    if (!menu.querySelector('.pm-pinbtn')) {
      if (pins === null) await loadPins();
      var on = pins.indexOf(postId) >= 0;
      var pb = add(on ? t('unpin') : t('pin'), async function () {
        var r = await api('/api/pins/' + postId, { on: !on });
        if (!r.success) { toast(t('net')); return; }
        await loadPins(); toast(on ? t('unpinDone') : t('pinDone')); menu.dataset.po = ''; pb.remove(); if (cb) cb.remove();
      }, '', true);
      pb.className = 'pm-pinbtn';
    }
    var cb = null;
    var p = await api('/api/copyright/pending/' + postId);
    if (p && p.pending) cb = add(t('ans'), function () { answerForm(postId); }, '#b45309');
  }
  function hook(name, idOf) {
    var orig = window[name]; if (typeof orig !== 'function') return;
    window[name] = function (event, postId) {
      var r = orig.apply(this, arguments);
      try { decorate(document.getElementById(idOf(postId)), Number(postId)); } catch (e) {}
      return r;
    };
  }
  hook('togglePostOptionsMenu', function (id) { return 'postOptionsMenu-' + id; });   // Feed
  hook('togglePostMenu', function (id) { return 'post-menu-' + id; });               // Profile
})();
