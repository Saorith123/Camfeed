/* 👤 Profile on the website, the same as the phone app:
   📌 pinned posts at the top (3 at most; the owner pins from the ⋮ menu of a post)
   📚 the "Series" tab(s): the owner's videos grouped in folders, in order (ភាគទី 1, 2, 3 …), plus single videos;
      the owner can make a folder, add videos, take one out, and delete a folder. */
(function () {
  'use strict';
  var content = document.getElementById('profileContent'), tabsBar = document.querySelector('.profile-tabs');
  if (!content || !tabsBar) return;
  var EN = (function () { try { return localStorage.getItem('camfeed_lang') === 'en'; } catch (e) { return false; } })();
  var L = {
    pinned: ['📌 បានខ្ទាស់', '📌 Pinned'], pin: ['📌 ខ្ទាស់នៅលើប្រូហ្វាល', '📌 Pin to profile'], unpin: ['📌 ឈប់ខ្ទាស់', '📌 Unpin'], pinDone: ['បានខ្ទាស់ (ច្រើនបំផុត 3)', 'Pinned (3 at most)'], unpinDone: ['បានឈប់ខ្ទាស់', 'Unpinned'],
    tab: ['រឿង', 'Series'], ep: ['ភាគទី', 'Episode'], videos: ['{0} វីដេអូ', '{0} videos'], none: ['មិនទាន់មានទេ', 'Nothing yet'], noneMine: ['ដាក់វីដេអូរបស់អ្នកជារឿងភាគ (ភាគទី 1, 2, 3 …) ឲ្យអ្នកមើលតាមលំដាប់', 'Group your videos into a series (episode 1, 2, 3 …) so people watch them in order'],
    newS: ['＋ បង្កើតរឿងថ្មី', '＋ New series'], title: ['ឈ្មោះរឿង', 'Series name'], titleHint: ['ឧ. ម្ហូបខ្មែរងាយៗ', 'e.g. Easy Khmer food'], unit: ['ពាក្យមុខលេខ (ទទេ = ភាគទី)', 'Word before the number (empty = Episode)'], unitHint: ['ឧ. មេរៀនទី', 'e.g. Lesson'],
    desc: ['អំពីរឿងនេះ (មិនបាច់ក៏បាន)', 'About this series (optional)'], create: ['បង្កើត', 'Create'], cancel: ['បោះបង់', 'Cancel'], save: ['រក្សាទុក', 'Save'],
    add: ['＋ បន្ថែមវីដេអូ', '＋ Add videos'], pick: ['ជ្រើសវីដេអូរបស់អ្នក', 'Choose your videos'], addN: ['បន្ថែម ({0})', 'Add ({0})'], inOther: ['នៅក្នុងរឿងផ្សេង', 'in another series'],
    remove: ['ដកចេញ', 'Remove'], delS: ['🗑️ លុបរឿងនេះ', '🗑️ Delete this series'], delQ: ['លុបរឿងនេះ? វីដេអូនៅដដែល មិនត្រូវលុបទេ។', 'Delete this series? The videos stay, they are not deleted.'], back: ['← ត្រឡប់', '← Back'],
    net: ['បណ្ដាញមានបញ្ហា សូមព្យាយាមម្ដងទៀត', 'Network problem, please try again'], loading: ['កំពុងផ្ទុក…', 'Loading…'], play: ['▶ មើលពីភាគទី 1', '▶ Watch from the start'], noVideos: ['អ្នកមិនទាន់មានវីដេអូទេ', 'You have no videos yet']
  };
  var t = function (k) { return (L[k] || [k, k])[EN ? 1 : 0]; };
  var tf = function (k, a) { return t(k).replace(/\{(\d)\}/g, function (m, i) { return a[i] == null ? '' : a[i]; }); };
  var api = function (u, b, method) {
    return fetch(u, b || method ? { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined } : { cache: 'no-store' })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok && j && j.success !== false) j.success = false; return j; }); }).catch(function () { return { success: false }; });
  };
  var el = function (tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  var me = function () { try { return currentUser; } catch (e) { return null; } };
  var owner = function () { try { return (loadedProfileUser && loadedProfileUser.email) || profileEmail; } catch (e) { return ''; } };
  var isMine = function () { var m = me(); return !!(m && String(m.email || '').toLowerCase() === String(owner() || '').toLowerCase()); };
  var thumbOf = function (x) {
    if (x.thumb_url) return x.thumb_url;
    try { var a = JSON.parse(x.media_url || x.first_media || '[]'); if (Array.isArray(a) && a[0]) return a[0].thumb || a[0].poster || ''; } catch (e) {}
    return '';
  };
  var secs = function (v) { v = Math.round(Number(v) || 0); if (!v) return ''; var m = Math.floor(v / 60), s = v % 60; return m + ':' + String(s).padStart(2, '0'); };
  var epLabel = function (unit, n) { if (unit === '#none') return ''; return (String(unit || '').trim() || t('ep')) + ' ' + n; };

  var css = el('style');
  css.textContent = '.pm-pin{display:inline-block;background:#e7f3ff;color:#1877f2;font-size:12px;font-weight:800;border-radius:10px;padding:2px 9px;margin:10px 0 0 14px}' +
    '.pm-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}@media(min-width:640px){.pm-grid{grid-template-columns:repeat(3,1fr)}}' +
    '.pm-card{background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.08);cursor:pointer;position:relative}' +
    '.pm-th{aspect-ratio:9/12;background:#111 center/cover no-repeat;position:relative}.pm-th .b{position:absolute;left:6px;bottom:6px;background:rgba(0,0,0,.65);color:#fff;font-size:11.5px;font-weight:700;border-radius:6px;padding:1px 6px}' +
    '.pm-th .f{position:absolute;right:6px;top:6px;background:rgba(0,0,0,.6);color:#fff;font-size:13px;border-radius:6px;padding:1px 6px}' +
    '.pm-card .n{padding:7px 9px;font-weight:700;font-size:13.5px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}' +
    '.pm-bar{display:flex;gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap}.pm-btn{border:none;border-radius:10px;padding:9px 14px;font-weight:700;font-family:inherit;cursor:pointer;background:#1877f2;color:#fff}.pm-btn.gray{background:#e4e6eb;color:#111}.pm-btn.red{background:#fdecee;color:#d93025}' +
    '.pm-ep{display:flex;gap:10px;align-items:center;background:#fff;border-radius:12px;padding:8px;margin-bottom:8px;box-shadow:0 1px 3px rgba(0,0,0,.06);cursor:pointer}.pm-ep .th{width:110px;height:66px;border-radius:8px;background:#111 center/cover no-repeat;flex:0 0 auto;position:relative}' +
    '.pm-ep .th .b{position:absolute;right:4px;bottom:4px;background:rgba(0,0,0,.65);color:#fff;font-size:11px;border-radius:5px;padding:0 5px}.pm-ep .tx{flex:1;min-width:0}.pm-ep .e{color:#1877f2;font-weight:800;font-size:12.5px}.pm-ep .c{font-weight:600;font-size:14px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}' +
    '.pm-x{border:none;background:#f0f2f5;border-radius:50%;width:30px;height:30px;cursor:pointer;flex:0 0 auto}.pm-head{background:#fff;border-radius:12px;padding:14px;margin-bottom:10px}.pm-head h3{margin:0 0 4px;font-size:18px}.pm-head p{margin:0;color:#65676b;font-size:14px;white-space:pre-wrap}' +
    '.pm-empty{background:#fff;border-radius:12px;padding:30px;text-align:center;color:#65676b}' +
    '.pm-veil{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9000;display:flex;align-items:center;justify-content:center;padding:14px}.pm-box{background:#fff;border-radius:16px;padding:18px;width:100%;max-width:460px;max-height:88vh;overflow-y:auto}' +
    '.pm-box h3{margin:0 0 12px}.pm-box label{display:block;font-weight:700;font-size:13.5px;margin:10px 0 4px}.pm-box input,.pm-box textarea{width:100%;box-sizing:border-box;border:1px solid #ccd0d5;border-radius:10px;padding:10px 12px;font-size:15px;font-family:inherit}' +
    '.pm-act{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}.pm-pick{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}.pm-pick div{aspect-ratio:9/12;background:#111 center/cover no-repeat;border-radius:8px;position:relative;cursor:pointer;border:3px solid transparent}' +
    '.pm-pick div.on{border-color:#1877f2}.pm-pick div.on::after{content:"✓";position:absolute;right:4px;top:2px;background:#1877f2;color:#fff;border-radius:50%;width:20px;height:20px;text-align:center;font-weight:800;font-size:13px}.pm-pick small{position:absolute;left:3px;bottom:3px;background:rgba(0,0,0,.6);color:#fff;font-size:10px;border-radius:4px;padding:0 4px}' +
    'html[data-theme="dark"] .pm-card,html[data-theme="dark"] .pm-ep,html[data-theme="dark"] .pm-head,html[data-theme="dark"] .pm-empty,html[data-theme="dark"] .pm-box{background:#242526;color:#e4e6eb}';
  document.head.appendChild(css);

  function modal(build) {
    var v = el('div', 'pm-veil'), b = el('div', 'pm-box'); v.appendChild(b);
    var close = function () { v.remove(); }; v.addEventListener('click', function (e) { if (e.target === v) close(); });
    build(b, close); document.body.appendChild(v); return close;
  }
  function btn(text, cls, fn) { var b = el('button', 'pm-btn ' + (cls || ''), text); b.type = 'button'; b.onclick = fn; return b; }

  // ---------------------------------------------------------------- 📌 pins
  var pins = [];
  async function loadPins() { var d = await api('/api/pins?email=' + encodeURIComponent(owner())); pins = d && d.success ? (d.ids || []).map(Number) : []; }
  function applyPins() {
    // the pinned ones at the top (newest pin first), with a small label
    for (var i = pins.length - 1; i >= 0; i--) {
      var card = content.querySelector('.post-card[data-post-id="' + pins[i] + '"]');
      if (!card) continue;
      if (!card.querySelector('.pm-pin')) card.insertBefore(el('div', 'pm-pin', t('pinned')), card.firstChild);
      content.insertBefore(card, content.firstChild);
    }
    if (!isMine()) return;
    content.querySelectorAll('.post-card').forEach(function (card) {
      var id = Number(card.getAttribute('data-post-id')), menu = card.querySelector('.dropdown-menu');
      if (!menu || menu.querySelector('.pm-pinbtn')) return;
      var on = pins.indexOf(id) >= 0, b = el('button', 'pm-pinbtn', on ? t('unpin') : t('pin')); b.type = 'button';
      b.onclick = async function () {
        menu.style.display = 'none';
        var r = await api('/api/pins/' + id, { on: !on });
        if (!r.success) { alert(t('net')); return; }
        await loadPins();
        content.querySelectorAll('.pm-pin').forEach(function (x) { x.remove(); }); content.querySelectorAll('.pm-pinbtn').forEach(function (x) { x.remove(); });
        applyPins();
      };
      menu.insertBefore(b, menu.firstChild);
    });
  }
  // the list is drawn by the page (sometimes after we start): put the pins on top each time it changes
  var pinsReady = false, mt = null, mo = new MutationObserver(function () {
    if (!pinsReady) return; clearTimeout(mt);
    mt = setTimeout(function () { mo.disconnect(); try { applyPins(); } finally { mo.observe(content, { childList: true }); } }, 120);
  });
  mo.observe(content, { childList: true });
  var origLoad = window.loadTabContent;
  if (typeof origLoad === 'function') window.loadTabContent = async function (tab) {
    var r = await origLoad.apply(this, arguments);
    if (tab === 'posts' || tab === 'videos') { await loadPins(); pinsReady = true; mo.disconnect(); try { applyPins(); } finally { mo.observe(content, { childList: true }); } }
    return r;
  };

  // ---------------------------------------------------------------- 📚 series tab(s)
  var tabBtns = [];
  async function addSeriesTabs() {
    var who = owner(); if (!who) return;
    var d = await api('/api/series?email=' + encodeURIComponent(who));
    if (!d.success) return;
    var tabs = [{ id: null, name: d.tab || '' }].concat(d.tabs || []);
    var any = (d.items || []).length > 0;
    tabBtns.forEach(function (b) { b.remove(); }); tabBtns = [];
    var after = document.getElementById('tab-videos');
    tabs.forEach(function (tb, i) {
      if (!any && !isMine() && i === 0) return;           // nothing to show to the others
      var b = el('button', 'tab-btn', '📚 ' + (String(tb.name || '').trim() || t('tab'))); b.type = 'button'; b.id = 'tab-series' + (tb.id ? '-' + tb.id : '');
      b.onclick = function () {
        document.querySelectorAll('.tab-btn').forEach(function (x) { x.classList.remove('active'); }); b.classList.add('active');
        try { currentTab = 'series'; } catch (e) {}
        showShelf(tb.id);
      };
      after.parentNode.insertBefore(b, after.nextSibling); after = b; tabBtns.push(b);
    });
  }
  async function showShelf(tabId) {
    content.innerHTML = ''; content.appendChild(el('div', 'pm-empty', t('loading')));
    var d = await api('/api/series?email=' + encodeURIComponent(owner()) + (tabId ? '&tab=' + tabId : ''));
    content.innerHTML = '';
    if (!d.success) { content.appendChild(el('div', 'pm-empty', t('net'))); return; }
    if (isMine()) { var bar = el('div', 'pm-bar'); bar.appendChild(btn(t('newS'), '', function () { newSeries(tabId); })); content.appendChild(bar); }
    var items = d.items || [];
    if (!items.length) { content.appendChild(el('div', 'pm-empty', isMine() ? t('noneMine') : t('none'))); return; }
    var g = el('div', 'pm-grid');
    items.forEach(function (x) {
      var c = el('div', 'pm-card'), th = el('div', 'pm-th'), pic = thumbOf(x);
      if (pic) th.style.backgroundImage = 'url("' + String(pic).replace(/"/g, '') + '")';
      if (x.kind === 'folder') { th.appendChild(el('span', 'f', '📚')); th.appendChild(el('span', 'b', tf('videos', [x.count || 0]))); c.appendChild(th); c.appendChild(el('div', 'n', x.title)); c.onclick = function () { showSeries(x.id, tabId); }; }
      else { if (x.video_secs) th.appendChild(el('span', 'b', secs(x.video_secs))); c.appendChild(th); c.appendChild(el('div', 'n', String(x.content || '').trim() || '▶')); c.onclick = function () { location.href = 'videos.html?v=' + x.id; }; }
      g.appendChild(c);
    });
    content.appendChild(g);
  }
  async function showSeries(id, tabId) {
    content.innerHTML = ''; content.appendChild(el('div', 'pm-empty', t('loading')));
    var d = await api('/api/series/' + id);
    content.innerHTML = '';
    var bar = el('div', 'pm-bar'); bar.appendChild(btn(t('back'), 'gray', function () { showShelf(tabId); })); content.appendChild(bar);
    if (!d.success) { content.appendChild(el('div', 'pm-empty', t('net'))); return; }
    var s = d.series, items = d.items || [];
    var h = el('div', 'pm-head'); h.appendChild(el('h3', '', s.title)); h.appendChild(el('div', 'pm-muted', tf('videos', [items.length])));
    if (s.description) h.appendChild(el('p', '', s.description)); content.appendChild(h);
    var tools = el('div', 'pm-bar');
    if (items.length) tools.appendChild(btn(t('play'), '', function () { location.href = 'videos.html?v=' + items[0].id; }));
    if (isMine()) {
      tools.appendChild(btn(t('add'), 'gray', function () { pickVideos(id, items, function () { showSeries(id, tabId); }); }));
      tools.appendChild(btn(t('delS'), 'red', async function () { if (!confirm(t('delQ'))) return; var r = await api('/api/series/' + id, null, 'DELETE'); if (r.success) showShelf(tabId); else alert(t('net')); }));
    }
    content.appendChild(tools);
    items.forEach(function (x) {
      var r = el('div', 'pm-ep'), th = el('div', 'th'), pic = thumbOf(x);
      if (pic) th.style.backgroundImage = 'url("' + String(pic).replace(/"/g, '') + '")';
      if (x.video_secs) th.appendChild(el('span', 'b', secs(x.video_secs)));
      r.appendChild(th);
      var tx = el('div', 'tx'); var lb = epLabel(s.unit, x.ep); if (lb) tx.appendChild(el('div', 'e', lb)); tx.appendChild(el('div', 'c', String(x.content || '').trim() || '▶')); r.appendChild(tx);
      r.onclick = function () { location.href = 'videos.html?v=' + x.id; };
      if (isMine()) { var xb = el('button', 'pm-x', '✕'); xb.type = 'button'; xb.title = t('remove'); xb.onclick = async function (e) { e.stopPropagation(); var q = await api('/api/series/' + id + '/items/' + x.id, null, 'DELETE'); if (q.success) showSeries(id, tabId); else alert(t('net')); }; r.appendChild(xb); }
      content.appendChild(r);
    });
  }
  function newSeries(tabId) {
    modal(function (b, close) {
      b.appendChild(el('h3', '', t('newS').replace('＋ ', '')));
      b.appendChild(el('label', '', t('title'))); var ti = el('input'); ti.maxLength = 120; ti.placeholder = t('titleHint'); b.appendChild(ti);
      b.appendChild(el('label', '', t('unit'))); var un = el('input'); un.maxLength = 30; un.placeholder = t('unitHint'); b.appendChild(un);
      b.appendChild(el('label', '', t('desc'))); var de = el('textarea'); de.rows = 3; de.maxLength = 1000; b.appendChild(de);
      var a = el('div', 'pm-act'); a.appendChild(btn(t('cancel'), 'gray', close));
      var go = btn(t('create'), '', async function () {
        if (!ti.value.trim()) { ti.focus(); return; }
        go.disabled = true;
        var r = await api('/api/series', { title: ti.value.trim(), unit: un.value.trim(), description: de.value.trim(), tabId: tabId || null });
        go.disabled = false;
        if (!r.success) { alert(t('net')); return; }
        close(); await addSeriesTabs(); var tb = document.getElementById('tab-series' + (tabId ? '-' + tabId : '')); if (tb) tb.classList.add('active');
        showSeries(r.series.id, tabId);
      });
      a.appendChild(go); b.appendChild(a); setTimeout(function () { ti.focus(); }, 50);
    });
  }
  async function pickVideos(id, have, done) {
    var m = me(); var d = await api('/api/posts?email=' + encodeURIComponent(m.email) + '&profileEmail=' + encodeURIComponent(m.email) + '&type=videos');
    var list = (d && d.posts || []).filter(function (p) { return String(p.user_email || '').toLowerCase() === String(m.email).toLowerCase() && !p.shared_post_id; });
    var inThis = new Set(have.map(function (x) { return x.id; })), picked = [];
    modal(function (b, close) {
      b.appendChild(el('h3', '', t('pick')));
      if (!list.length) { b.appendChild(el('div', 'pm-empty', t('noVideos'))); }
      var g = el('div', 'pm-pick');
      list.forEach(function (p) {
        if (inThis.has(p.id)) return;
        var c = el('div'), pic = thumbOf(p); if (pic) c.style.backgroundImage = 'url("' + String(pic).replace(/"/g, '') + '")';
        if (p.video_secs) c.appendChild(el('small', '', secs(p.video_secs)));
        c.onclick = function () { var i = picked.indexOf(p.id); if (i >= 0) { picked.splice(i, 1); c.classList.remove('on'); } else { picked.push(p.id); c.classList.add('on'); } go.textContent = tf('addN', [picked.length]); };
        g.appendChild(c);
      });
      b.appendChild(g);
      var a = el('div', 'pm-act'); a.appendChild(btn(t('cancel'), 'gray', close));
      var go = btn(tf('addN', [0]), '', async function () {
        if (!picked.length) return; go.disabled = true;
        var r = await api('/api/series/' + id + '/items', { postIds: picked });
        go.disabled = false; if (!r.success) { alert(t('net')); return; }
        close(); done();
      });
      a.appendChild(go); b.appendChild(a);
    });
  }

  // wait until the page knows whose profile this is
  var tries = 0;
  (function waitOwner() {
    var ok = false; try { ok = !!loadedProfileUser; } catch (e) {}
    if (ok || tries++ > 40) { addSeriesTabs(); loadPins().then(function () { pinsReady = true; mo.disconnect(); try { applyPins(); } finally { mo.observe(content, { childList: true }); } }); return; }
    setTimeout(waitOwner, 250);
  })();
})();
