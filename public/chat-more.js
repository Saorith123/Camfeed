/* 💬 Chats on the website, the same as the phone app:
   📌 pin · 🗄️ archive · 🔕 mute · ✉️ mark unread · 🛡️ restrict · ✏️ nickname · 🗑️ delete (for me / for both)
   folders: Archive, Restricted, Message requests · "who can message me" · "typing…" under the name.
   Everything is kept on the server (the same lists as the app), so the phone and the website always agree. */
(function () {
  'use strict';
  if (!document.getElementById('contactsList')) return;
  var EN = (function () { try { return localStorage.getItem('camfeed_lang') === 'en'; } catch (e) { return false; } })();
  var L = {
    more: ['ជម្រើសឆាត', 'Chat options'], accept: ['✅ ទទួលយក', '✅ Accept'], accepted: ['បានផ្លាស់ទៅ Chats', 'Moved to Chats'],
    pin: ['📌 ខ្ទាស់ (Pin)', '📌 Pin'], unpin: ['📌 ឈប់ខ្ទាស់', '📌 Unpin'], arch: ['🗄️ ដាក់ក្នុង Archive', '🗄️ Archive'], unarch: ['🗄️ ដកចេញពី Archive', '🗄️ Unarchive'], archived: ['បានដាក់ក្នុង Archive', 'Archived'],
    mute: ['🔕 បិទការជូនដំណឹង (Mute)', '🔕 Mute'], unmute: ['🔔 បើកការជូនដំណឹង', '🔔 Unmute'], muted: ['បានបិទការជូនដំណឹង', 'Muted'], unmuted: ['បានបើកការជូនដំណឹងវិញ', 'Notifications on again'],
    m1: ['1 ម៉ោង', '1 hour'], m8: ['8 ម៉ោង', '8 hours'], m24: ['24 ម៉ោង', '24 hours'], m0: ['រហូតដល់ខ្ញុំបើកវិញ', 'Until I turn it back on'], muteFor: ['បិទការជូនដំណឹងរយៈពេល', 'Mute for'],
    unread: ['✉️ សម្គាល់ថាមិនទាន់អាន', '✉️ Mark as unread'], read: ['✉️ សម្គាល់ថាបានអាន', '✉️ Mark as read'],
    restrict: ['🛡️ ដាក់កម្រិត (Restrict)', '🛡️ Restrict'], restrictSub: ['គេមិនដឹង ហើយសាររបស់គេមិនរោទ៍', 'They are not told, and their messages do not ring'], unrestrict: ['🛡️ ឈប់ដាក់កម្រិត', '🛡️ Unrestrict'], restricted: ['បានដាក់កម្រិត — មើលបានក្នុង ⋮ › គណនីដែលបានដាក់កម្រិត', 'Restricted — see ⋮ › Restricted accounts'],
    nick: ['✏️ ឈ្មោះហៅក្រៅ', '✏️ Nickname'], nickQ: ['ឈ្មោះដែលអ្នកហៅ {0} (មានតែអ្នកឃើញ)', 'The name you call {0} (only you see it)'], nickSaved: ['បានរក្សាទុកឈ្មោះហៅក្រៅ', 'Nickname saved'],
    del: ['🗑️ លុបការសន្ទនា', '🗑️ Delete the conversation'], delQ: ['លុបការសន្ទនានេះ?', 'Delete this conversation?'], delMe: ['លុបសម្រាប់តែខ្ញុំ', 'Delete for me'], delMeG: ['សមាជិកផ្សេងនៅឃើញសារដដែល', 'Other members still see the messages'], delMe1: ['ម្ខាងទៀតនៅឃើញសារដដែល', 'The other person still sees the messages'],
    delBoth: ['លុបសម្រាប់ទាំងពីរនាក់', 'Delete for both'], delAll: ['លុបសម្រាប់គ្រប់គ្នា (អ្នកគ្រប់គ្រងក្រុម)', 'Delete for everybody (group manager)'], delBothSub: ['សារ រូបភាព វីដេអូ និងសំឡេង ត្រូវលុបជារៀងរហូត', 'Messages, photos, videos and voice are deleted for ever'], deleted: ['បានលុបការសន្ទនា', 'Conversation deleted'],
    cancel: ['បោះបង់', 'Cancel'], save: ['រក្សាទុក', 'Save'], net: ['បណ្ដាញមានបញ្ហា', 'Network problem'],
    who: ['អ្នកណាអាចផ្ញើសារមកខ្ញុំ', 'Who can message me'], everybody: ['គ្រប់គ្នា', 'Everybody'], friendsOnly: ['តែមិត្តភក្តិ', 'Friends only'],
    whoOn: ['សារពីអ្នកដែលមិនមែនជាមិត្តភក្តិ ចូលទៅ «សារពីអ្នកមិនស្គាល់» ហើយមិនរោទ៍', 'Messages from people who are not friends go to "Message requests" and do not ring'], whoOff: ['អ្នកណាក៏ផ្ញើសារចូល Chats បាន', 'Anybody can write to your Chats'],
    active: ['🟢 ស្ថានភាពសកម្ម', '🟢 Active status'], fArch: ['🗄️ ឆាតដែលបានដាក់ក្នុង Archive', '🗄️ Archived chats'], fRes: ['🛡️ គណនីដែលបានដាក់កម្រិត', '🛡️ Restricted accounts'], fReq: ['✉️ សារពីអ្នកមិនស្គាល់ (Message requests)', '✉️ Message requests'],
    tArch: ['Archive', 'Archive'], tRes: ['គណនីដែលបានដាក់កម្រិត', 'Restricted accounts'], tReq: ['សារពីអ្នកមិនស្គាល់', 'Message requests'], back: ['← ត្រឡប់ទៅ Chats', '← Back to Chats'], empty: ['មិនមានទេ', 'Nothing here'],
    typing: ['កំពុងសរសេរ…', 'typing…'], typingG: ['{0} កំពុងសរសេរ…', '{0} is typing…'], sendingVideo: ['កំពុងផ្ញើវីដេអូ…', 'sending a video…']
  };
  var t = function (k) { return (L[k] || [k, k])[EN ? 1 : 0]; };
  var tf = function (k, a) { return t(k).replace(/\{(\d)\}/g, function (m, i) { return a[i] == null ? '' : a[i]; }); };
  var api = function (u, b) {
    return fetch(u, b ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) } : { cache: 'no-store' })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok && j && j.success !== false) j.success = false; return j; }); }).catch(function () { return { success: false }; });
  };
  var low = function (s) { return String(s || '').trim().toLowerCase(); };
  var prefs = {}, known = new Set(), requestsOn = false, activeOn = true, nick = {}, folder = '', ready = false;

  // ---- styles ----
  var css = document.createElement('style');
  css.textContent = '.cm-dots{position:absolute;right:8px;bottom:4px;width:28px;height:24px;line-height:1;border-radius:50%;border:none;background:transparent;color:#64748b;font-size:18px;cursor:pointer;opacity:.55}' +
    '.cf-contact-card{position:relative}.cf-contact-card:hover .cm-dots{opacity:1;background:#eef2f7}.cm-ic{font-size:12px;margin-left:4px}' +
    '.cm-veil{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9000;display:flex;align-items:flex-end;justify-content:center}' +
    '.cm-sheet{background:#fff;color:#111;width:100%;max-width:460px;border-radius:18px 18px 0 0;padding:10px 0 calc(12px + env(safe-area-inset-bottom));max-height:86vh;overflow-y:auto}' +
    '@media(min-width:700px){.cm-veil{align-items:center}.cm-sheet{border-radius:18px}}' +
    '.cm-sheet h3{margin:6px 18px 10px;font-size:16.5px}.cm-it{display:block;width:100%;text-align:left;border:none;background:none;padding:12px 18px;font-size:15px;font-family:inherit;cursor:pointer;color:inherit}' +
    '.cm-it:hover{background:#f2f3f5}.cm-it small{display:block;color:#65676b;font-size:12.5px}.cm-it.red{color:#dc2626}.cm-it b{float:right;color:#1877f2}' +
    '.cm-seg{display:flex;gap:6px;margin:0 18px 6px}.cm-seg button{flex:1;border:1.5px solid #e4e6eb;background:#fff;border-radius:12px;padding:9px;font-weight:700;font-family:inherit;cursor:pointer}.cm-seg button.on{border-color:#1877f2;color:#1877f2;background:#e7f3ff}' +
    '.cm-note{margin:0 18px 10px;color:#65676b;font-size:12.5px}.cm-row{display:flex;align-items:center;justify-content:space-between;padding:12px 18px;font-size:15px}' +
    '.cm-sw{width:46px;height:26px;border-radius:13px;border:none;background:#bcc0c4;position:relative;cursor:pointer}.cm-sw::after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;transition:.2s}.cm-sw.on{background:#1877f2}.cm-sw.on::after{left:23px}' +
    '.cm-in{display:block;width:calc(100% - 36px);margin:0 18px 10px;border:1px solid #ccd0d5;border-radius:10px;padding:11px 12px;font-size:15px;font-family:inherit}' +
    '.cm-btns{display:flex;gap:8px;justify-content:flex-end;margin:4px 18px}.cm-b{border:none;border-radius:10px;padding:9px 16px;font-weight:700;font-family:inherit;cursor:pointer;background:#1877f2;color:#fff}.cm-b.gray{background:#e4e6eb;color:#111}' +
    '.cm-folder{display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #eef0f3;font-weight:800}.cm-folder button{border:none;background:#eef2f7;border-radius:16px;padding:6px 12px;font-family:inherit;font-weight:700;cursor:pointer}' +
    '#cmMore{position:relative}#cmMore.dot::after{content:"";position:absolute;right:2px;top:2px;width:9px;height:9px;border-radius:50%;background:#ef4444}' +
    '@media(max-width:600px){#hdrProfile{display:none!important}}' +
    '#cmTyping{font-size:12px;color:#1877f2;font-weight:700;min-height:0}' +
    'html[data-theme="dark"] .cm-sheet{background:#242526;color:#e4e6eb}html[data-theme="dark"] .cm-it:hover{background:#3a3b3c}html[data-theme="dark"] .cm-seg button{background:#3a3b3c;border-color:#3a3b3c;color:#e4e6eb}html[data-theme="dark"] .cm-in{background:#3a3b3c;color:#e4e6eb;border-color:#4e4f50}';
  document.head.appendChild(css);

  function toast(s) { try { if (window.showToast) return window.showToast(s); } catch (e) {} var d = document.createElement('div'); d.textContent = s; d.style.cssText = 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:rgba(17,17,17,.9);color:#fff;padding:10px 16px;border-radius:18px;z-index:9500;font-size:14px;max-width:90vw;text-align:center'; document.body.appendChild(d); setTimeout(function () { d.remove(); }, 2600); }
  function sheet(build) {
    var v = document.createElement('div'); v.className = 'cm-veil'; var s = document.createElement('div'); s.className = 'cm-sheet'; v.appendChild(s);
    var close = function () { v.remove(); }; v.addEventListener('click', function (e) { if (e.target === v) close(); });
    build(s, close); document.body.appendChild(v); return close;
  }
  function item(s, text, sub, fn, red) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'cm-it' + (red ? ' red' : ''); b.textContent = text;
    if (sub) { var sm = document.createElement('small'); sm.textContent = sub; b.appendChild(sm); }
    b.onclick = fn; s.appendChild(b); return b;
  }
  function h3(s, text) { var h = document.createElement('h3'); h.textContent = text; s.appendChild(h); }

  // ---- what each conversation is ----
  var keyOf = function (c) { return low(c && c.email); };
  var pref = function (c) { return prefs[keyOf(c)] || {}; };
  var isGroup = function (c) { return !!(c && (c.is_group || String(c.email || '').indexOf('group:') === 0)); };
  var isRestricted = function (c) { return pref(c).restricted === true; };
  var isArchived = function (c) { var a = pref(c).archived_at; if (!a) return false; var tt = c.last_time ? new Date(c.last_time) : null; return !tt || tt <= new Date(a); };
  var isRequest = function (c) { if (!requestsOn || isGroup(c) || pref(c).accepted === true) return false; if (String(c.last_message || '') === 'Start a conversation') return false; return !known.has(keyOf(c)); };
  var whereIs = function (c) { return isRestricted(c) ? 'restricted' : isRequest(c) ? 'requests' : isArchived(c) ? 'archived' : ''; };
  var nameOf = function (c) { return nick[keyOf(c)] || ((c.first_name || '') + ' ' + (c.last_name || '')).trim(); };

  async function loadPrefs() {
    var r = await Promise.all([api('/api/chat-prefs'), api('/api/nicknames')]);
    if (r[0] && r[0].success) {
      prefs = {}; (r[0].prefs || []).forEach(function (x) { var k = low(x.peer || x.peer_email); if (k) prefs[k] = x; });
      known = new Set((r[0].known || []).map(function (x) { return low(x.email); }));
      requestsOn = r[0].requestsOn === true; activeOn = r[0].activeStatus !== false;
    }
    if (r[1] && r[1].success) { nick = {}; (r[1].nicknames || []).forEach(function (x) { if (x.nickname) nick[low(x.peer_email)] = x.nickname; }); }
    ready = true;
  }
  async function setPref(c, change, done) {
    var k = keyOf(c), body = Object.assign({}, change); if (isGroup(c)) body.peer = c.email; else body.peer_email = c.email;
    var r = await api('/api/chat-prefs', body);
    if (r.success && r.pref) { prefs[k] = r.pref; if (done) toast(done); } else toast(t('net'));
    redraw();
  }
  var conv = function () { try { return allConversations; } catch (e) { return []; } };   // the page's own list
  function redraw() { try { renderContacts(conv()); } catch (e) {} }

  // ---- the list: the folder's conversations, pinned first, nicknames, 📌 🔕, a ⋯ button on each ----
  var orig = window.renderContacts;
  if (typeof orig !== 'function') return;
  window.renderContacts = function (list) {
    var searching = !!(document.getElementById('searchContactInput') || {}).value;
    var src = (list || []).slice();
    var counts = { archived: 0, restricted: 0, requests: 0 };
    if (ready && list === conv()) src.forEach(function (c) { var w = whereIs(c); if (w) counts[w]++; });
    var shown = (!ready || searching || list !== conv()) ? src : src.filter(function (c) { return whereIs(c) === folder; });
    if (ready && !searching) shown.sort(function (a, b) { return (pref(b).pinned === true) - (pref(a).pinned === true); });
    var view = shown.map(function (c) { var n = nick[keyOf(c)]; return n ? Object.assign({}, c, { first_name: n, last_name: '' }) : c; });
    if (folder && !view.length) { var box0 = document.getElementById('contactsList'); box0.innerHTML = ''; }
    else orig(view);
    var box = document.getElementById('contactsList');
    if (folder) {
      var bar = document.createElement('div'); bar.className = 'cm-folder';
      var bk = document.createElement('button'); bk.type = 'button'; bk.textContent = t('back'); bk.onclick = function () { folder = ''; redraw(); };
      bar.appendChild(bk); var tt = document.createElement('span'); tt.textContent = t(folder === 'archived' ? 'tArch' : folder === 'restricted' ? 'tRes' : 'tReq'); bar.appendChild(tt);
      box.insertBefore(bar, box.firstChild);
      if (folder === 'requests') {
        var row = document.createElement('div'); row.className = 'cm-row'; row.style.borderBottom = '1px solid #eef0f3';
        row.appendChild(document.createTextNode(t('who') + ': ' + (requestsOn ? t('friendsOnly') : t('everybody'))));
        box.insertBefore(row, bar.nextSibling);
      }
      if (!view.length) { var e = document.createElement('div'); e.style.cssText = 'padding:24px;text-align:center;color:#64748b'; e.textContent = t('empty'); box.appendChild(e); }
    }
    var more = document.getElementById('cmMore'); if (more) more.classList.toggle('dot', counts.requests > 0);
    if (more) more.dataset.counts = JSON.stringify(counts);
    var byKey = {}; shown.forEach(function (c) { byKey[keyOf(c)] = c; });
    box.querySelectorAll('.cf-contact-card').forEach(function (card) {
      var c = byKey[card.getAttribute('data-email') || ''];
      if (!c) return;
      var p = pref(c), nm = card.querySelector('.cf-contact-name');
      if (nm) { if (p.pinned) nm.appendChild(Object.assign(document.createElement('span'), { className: 'cm-ic', textContent: '📌' })); if (p.muted) nm.appendChild(Object.assign(document.createElement('span'), { className: 'cm-ic', textContent: '🔕' })); }
      if (p.unread) card.classList.add('is-unread');
      var d = document.createElement('button'); d.type = 'button'; d.className = 'cm-dots'; d.textContent = '⋯'; d.title = t('more');
      d.onclick = function (ev) { ev.stopPropagation(); rowMenu(c); };
      card.appendChild(d);
      card.addEventListener('contextmenu', function (ev) { ev.preventDefault(); rowMenu(c); });
    });
  };

  // ---- the menu of one conversation (like a long press in the app) ----
  function rowMenu(c) {
    var p = pref(c), g = isGroup(c), unread = p.unread === true || (parseInt(c.unread_count, 10) || 0) > 0, archived = isArchived(c);
    sheet(function (s, close) {
      h3(s, nameOf(c) || t('more'));
      var go = function (fn) { return function () { close(); fn(); }; };
      if (isRequest(c)) item(s, t('accept'), '', go(function () { setPref(c, { accepted: true }, t('accepted')); }));
      item(s, p.pinned ? t('unpin') : t('pin'), '', go(function () { setPref(c, { pinned: !p.pinned }); }));
      item(s, archived ? t('unarch') : t('arch'), '', go(function () { setPref(c, { archived: !archived }, archived ? '' : t('archived')); }));
      item(s, p.muted ? t('unmute') : t('mute'), '', go(function () { if (p.muted) setPref(c, { muted: false }, t('unmuted')); else muteSheet(c); }));
      item(s, unread ? t('read') : t('unread'), '', go(function () { if (unread) c.unread_count = 0; setPref(c, { unread: !unread }); }));
      if (!g) item(s, p.restricted ? t('unrestrict') : t('restrict'), p.restricted ? '' : t('restrictSub'), go(function () { setPref(c, { restricted: !p.restricted }, p.restricted ? '' : t('restricted')); }));
      if (!g) item(s, t('nick'), nick[keyOf(c)] || '', go(function () { nickSheet(c); }));
      item(s, t('del'), '', go(function () { deleteSheet(c); }), true);
    });
  }
  function muteSheet(c) {
    sheet(function (s, close) {
      h3(s, t('muteFor'));
      [[1, 'm1'], [8, 'm8'], [24, 'm24'], [0, 'm0']].forEach(function (x) { item(s, t(x[1]), '', function () { close(); setPref(c, { muted: true, mute_hours: x[0] }, t('muted')); }); });
    });
  }
  function nickSheet(c) {
    sheet(function (s, close) {
      h3(s, tf('nickQ', [((c.first_name || '') + ' ' + (c.last_name || '')).trim()]));
      var inp = document.createElement('input'); inp.className = 'cm-in'; inp.maxLength = 40; inp.value = nick[keyOf(c)] || ''; s.appendChild(inp);
      var bt = document.createElement('div'); bt.className = 'cm-btns';
      var no = document.createElement('button'); no.className = 'cm-b gray'; no.textContent = t('cancel'); no.onclick = close;
      var ok = document.createElement('button'); ok.className = 'cm-b'; ok.textContent = t('save');
      ok.onclick = async function () {
        var v = inp.value.trim(); ok.disabled = true;
        var r = await api('/api/nicknames', { peer_email: c.email, nickname: v });
        close();
        if (!r.success) { toast(t('net')); return; }
        if (v) nick[keyOf(c)] = v; else delete nick[keyOf(c)];
        toast(t('nickSaved')); redraw();
        try { if (activeFriend && keyOf(activeFriend) === keyOf(c)) document.getElementById('activeChatName').innerText = nameOf(c); } catch (e) {}
      };
      bt.appendChild(no); bt.appendChild(ok); s.appendChild(bt); setTimeout(function () { inp.focus(); }, 50);
    });
  }
  function deleteSheet(c) {
    var g = isGroup(c);
    sheet(function (s, close) {
      h3(s, t('delQ'));
      var run = async function (scope) {
        close();
        var body = { scope: scope }; if (g) body.peer = c.email; else body.peer_email = c.email;
        var r = await api('/api/chat-clear', body);
        if (!r.success) { toast(r.error || t('net')); return; }
        toast(t('deleted'));
        try { if (activeFriend && keyOf(activeFriend) === keyOf(c)) { lastMessagesSignature = ''; await fetchMessages(true); } } catch (e) {}
        try { loadConversations(); } catch (e) {}
      };
      item(s, t('delMe'), g ? t('delMeG') : t('delMe1'), function () { run('me'); });
      item(s, g ? t('delAll') : t('delBoth'), t('delBothSub'), function () { run('both'); }, true);
      item(s, t('cancel'), '', close);
    });
  }

  // ---- ⋮ next to the search: who can message me, active status, the folders ----
  function moreMenu() {
    var counts = {}; try { counts = JSON.parse(document.getElementById('cmMore').dataset.counts || '{}'); } catch (e) {}
    sheet(function (s, close) {
      h3(s, t('who'));
      var seg = document.createElement('div'); seg.className = 'cm-seg';
      var note = document.createElement('div'); note.className = 'cm-note';
      var draw = function () { seg.children[0].classList.toggle('on', !requestsOn); seg.children[1].classList.toggle('on', requestsOn); note.textContent = requestsOn ? t('whoOn') : t('whoOff'); };
      [[false, 'everybody'], [true, 'friendsOnly']].forEach(function (x) {
        var b = document.createElement('button'); b.type = 'button'; b.textContent = t(x[1]);
        b.onclick = async function () { if (requestsOn === x[0]) return; requestsOn = x[0]; draw(); var r = await api('/api/chat-prefs/requests', { on: x[0] }); if (!r.success) { requestsOn = !x[0]; draw(); toast(t('net')); } redraw(); };
        seg.appendChild(b);
      });
      s.appendChild(seg); s.appendChild(note); draw();
      var row = document.createElement('div'); row.className = 'cm-row'; row.appendChild(document.createTextNode(t('active')));
      var sw = document.createElement('button'); sw.type = 'button'; sw.className = 'cm-sw' + (activeOn ? ' on' : '');
      sw.onclick = async function () {
        activeOn = !activeOn; sw.classList.toggle('on', activeOn);
        var r = await fetch('/api/settings/active-status', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ show: activeOn }) }).catch(function () { return null; });
        if (!r || !r.ok) { activeOn = !activeOn; sw.classList.toggle('on', activeOn); toast(t('net')); }
      };
      row.appendChild(sw); s.appendChild(row);
      var open = function (f) { return function () { close(); folder = f; redraw(); }; };
      item(s, t('fArch'), '', open('archived')).appendChild(Object.assign(document.createElement('b'), { textContent: counts.archived || '' }));
      item(s, t('fRes'), '', open('restricted')).appendChild(Object.assign(document.createElement('b'), { textContent: counts.restricted || '' }));
      item(s, t('fReq'), '', open('requests')).appendChild(Object.assign(document.createElement('b'), { textContent: counts.requests || '' }));
    });
  }
  var head = document.querySelector('.cf-sidebar-head');
  if (head) { var mb = document.createElement('button'); mb.type = 'button'; mb.id = 'cmMore'; mb.className = 'cf-new-group-btn'; mb.textContent = '⋮'; mb.title = t('more'); mb.onclick = moreMenu; head.appendChild(mb); }
  // the open chat: ⋯ in its header too
  var tools = document.querySelector('.cf-header-tools');
  if (tools) { var hb = document.createElement('button'); hb.type = 'button'; hb.className = 'cf-tool-circle'; hb.textContent = '⋯'; hb.title = t('more'); hb.onclick = function () { try { if (activeFriend) rowMenu(conv().find(function (c) { return keyOf(c) === keyOf(activeFriend); }) || activeFriend); } catch (e) {} }; tools.appendChild(hb); }

  // ---- opening a chat: its nickname in the header; a "marked unread" mark goes away ----
  var origOpen = window.openChat;
  if (typeof origOpen === 'function') window.openChat = async function (f) {
    var r = origOpen.apply(this, arguments);
    try { var n = nick[keyOf(f)]; if (n) document.getElementById('activeChatName').innerText = n; if (pref(f).unread) setPref(f, { unread: false }); } catch (e) {}
    return r;
  };

  // ---- "typing…" ----
  var info = document.querySelector('.cf-header-info');
  var ty = document.createElement('div'); ty.id = 'cmTyping'; if (info) info.appendChild(ty);
  var lastSent = 0;
  var who = function () { try { return activeFriend; } catch (e) { return null; } };
  var target = function (f) { return f.is_group || String(f.email).indexOf('group:') === 0 ? { group: f.group_id || String(f.email).slice(6) } : { chat_with: f.email }; };
  var inp = document.getElementById('messageTextInput');
  if (inp) inp.addEventListener('input', function () {
    var f = who(); if (!f || !inp.value.trim()) return;
    if (Date.now() - lastSent < 3000) return; lastSent = Date.now();
    api('/api/chat/typing', target(f));
  });
  setInterval(async function () {
    var f = who(); if (!f || document.hidden) { ty.textContent = ''; return; }
    var tg = target(f), q = tg.group ? '?group=' + encodeURIComponent(tg.group) : '?chat_with=' + encodeURIComponent(f.email);
    var d = await api('/api/chat/typing' + q);
    if (who() !== f) return;
    ty.textContent = d && d.typing ? (tg.group ? tf('typingG', [(d.names || []).join(', ')]) : t('typing')) : (d && d.sendingVideo ? t('sendingVideo') : '');
  }, 3000);

  loadPrefs().then(redraw);
  setInterval(function () { if (!document.hidden) loadPrefs(); }, 60000);
})();
