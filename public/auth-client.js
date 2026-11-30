/* CamFeed auth client: adds the login token to every /api request (fetch, XHR, sendBeacon)
   so existing pages keep working without editing each call. Load it first in <head>. */
(function () {
  'use strict';
  var TOKEN_KEY = 'camfeed_token', USER_KEY = 'camfeed_user', TOKENS_KEY = 'camfeed_tokens_v1', SAVED_KEY = 'camfeed_saved_accounts_v1';
  var ID_RE = /^1\d{14}$/;   // people are known by a random 15-digit id, not by e-mail
  var TOKEN_PATHS = ['/api/login', '/api/register', '/api/settings/password', '/api/settings/pw-forgot/apply', '/api/settings/logout-all', '/api/password/reset', '/api/telegram/exchange', '/api/telegram/complete'];
  var NO_REDIRECT_PATHS = ['/api/login', '/api/register', '/api/telegram/exchange', '/api/telegram/complete'];

  function getToken() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function readJson(key, fallback) { try { var v = JSON.parse(localStorage.getItem(key) || 'null'); return v && typeof v === 'object' ? v : fallback; } catch (e) { return fallback; } }
  // one token per saved account, so switching accounts also switches who the server thinks you are
  function rememberToken(token, id) {
    if (!id) { var cu = readJson(USER_KEY, null); id = cu && cu.email; }
    if (!id) return;
    var map = readJson(TOKENS_KEY, {}); map[id] = token;
    try { localStorage.setItem(TOKENS_KEY, JSON.stringify(map)); } catch (e) {}
  }
  function setToken(t, id) { try { localStorage.setItem(TOKEN_KEY, t); } catch (e) {} rememberToken(t, id); }
  function useAccount(id) {                       // switch to a saved account; false if we no longer hold its login
    var map = readJson(TOKENS_KEY, {});
    if (!id || typeof map[id] !== 'string' || !map[id]) return false;
    try { localStorage.setItem(TOKEN_KEY, map[id]); } catch (e) { return false; }
    return true;
  }
  function forgetAccount(id) { var map = readJson(TOKENS_KEY, {}); delete map[id]; try { localStorage.setItem(TOKENS_KEY, JSON.stringify(map)); } catch (e) {} }
  function clearSession() { try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch (e) {} }

  // Old versions stored the user's password inside camfeed_user: wipe it and force a fresh login.
  try {
    var raw = localStorage.getItem(USER_KEY);
    if (raw) {
      var u = JSON.parse(raw);
      if (u && Object.prototype.hasOwnProperty.call(u, 'password')) clearSession();
    } else {
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch (e) { clearSession(); }

  // Before this update the stored user carried the real e-mail. Swap it for the public id once, before any page code runs.
  try {
    var stored = readJson(USER_KEY, null), tok = getToken();
    if (stored && stored.email && !ID_RE.test(String(stored.email)) && tok && localStorage.getItem('camfeed_idmode') !== 'plain') {
      var x = new XMLHttpRequest();
      x.open('GET', '/api/user-profile?email=' + encodeURIComponent(stored.email) + '&viewerEmail=' + encodeURIComponent(stored.email), false);
      x.setRequestHeader('Authorization', 'Bearer ' + tok);
      x.send();
      if (x.status === 401) { clearSession(); }
      else if (x.status === 200) {
        var d = JSON.parse(x.responseText);
        if (d && d.success && d.user && ID_RE.test(String(d.user.email))) {
          stored.email = d.user.email;
          if (d.user.contact_mail) stored.contact_mail = d.user.contact_mail;
          localStorage.setItem(USER_KEY, JSON.stringify(stored));
          rememberToken(tok, stored.email);
          var saved = readJson(SAVED_KEY, []);   // older saved accounts carry the old e-mail and no stored login: they must be added again
          if (Array.isArray(saved)) localStorage.setItem(SAVED_KEY, JSON.stringify(saved.filter(function (s) { return s && ID_RE.test(String(s.email)); })));
        } else if (d && d.success && d.user) { localStorage.setItem('camfeed_idmode', 'plain'); }   // the server is not hiding e-mails (switch is off): leave everything as it is
      }
    }
  } catch (e) { /* offline or an old server: pages keep working with what they have */ }

  function apiPath(url) {
    try {
      var a = new URL(String(url), window.location.href);
      if (a.origin === window.location.origin && a.pathname.indexOf('/api/') === 0) return a.pathname;
    } catch (e) {}
    return null;
  }

  function onLoggedOut() {
    clearSession();
    var p = window.location.pathname;
    if (!(p === '/' || /\/index\.html$/.test(p))) window.location.href = 'index.html';
  }

  // 🔄 the server renews a login older than 7 days (X-CamFeed-Token): keep it, or the website logged people out after 30 days
  function keepRenewed(sentToken, newToken) {
    if (!newToken || newToken.split('.').length !== 3 || !sentToken || sentToken !== getToken() || newToken === sentToken) return;
    setToken(newToken);
  }

  // ---- fetch ----
  var origFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    var url = (typeof input === 'string' || input instanceof URL) ? String(input) : (input && input.url) || '';
    var path = apiPath(url);
    if (!path) return origFetch(input, init);

    var headers = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
    var token = getToken();
    if (token && !headers.has('Authorization')) headers.set('Authorization', 'Bearer ' + token);

    var res;
    if (input instanceof Request && !init) res = await origFetch(new Request(input, { headers: headers }));
    else res = await origFetch(input, Object.assign({}, init, { headers: headers }));

    try { keepRenewed(token, res.headers.get('X-CamFeed-Token')); } catch (e) {}
    if (res.status === 401 && NO_REDIRECT_PATHS.indexOf(path) === -1) {
      // only the server's "please log in again" logs out (another 401 of one page is not a reason to lose the login)
      var why = null; try { why = await res.clone().json(); } catch (e) {}
      if (!why || why.code === 'AUTH_REQUIRED') onLoggedOut();
    } else if (res.ok && TOKEN_PATHS.indexOf(path) !== -1) {
      try {
        var d = await res.clone().json();   // awaited so the token is saved before the page's next call
        if (d && typeof d.token === 'string') setToken(d.token, d.user && d.user.email);
      } catch (e) {}
    }
    return res;
  };

  // ---- XMLHttpRequest (upload progress bars) ----
  var xOpen = XMLHttpRequest.prototype.open, xSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__camApi = apiPath(url);
    return xOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    if (this.__camApi) {
      var t = getToken();
      if (t) { try { this.setRequestHeader('Authorization', 'Bearer ' + t); } catch (e) {} }
      this.addEventListener('load', function () {
        try { keepRenewed(t, this.getResponseHeader('X-CamFeed-Token')); } catch (e) {}
        if (this.status === 401) { var why = null; try { why = JSON.parse(this.responseText); } catch (e) {} if (!why || why.code === 'AUTH_REQUIRED') onLoggedOut(); }
      });
    }
    return xSend.apply(this, arguments);
  };

  // ---- sendBeacon cannot set headers: use a keepalive fetch instead (still works while the page closes) ----
  if (navigator.sendBeacon) {
    var origBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (url, data) {
      if (apiPath(url)) {
        try {
          var h = { 'Content-Type': (data && data.type) || 'application/json' };
          var t = getToken();
          if (t) h.Authorization = 'Bearer ' + t;
          origFetch(url, { method: 'POST', body: data, headers: h, keepalive: true }).catch(function () {});
          return true;
        } catch (e) {}
      }
      return origBeacon(url, data);
    };
  }

  // Escapes text before it is put into page HTML (names, posts, comments ...). Use esc(value) inside templates.
  window.esc = function (v) {
    return String(v === null || v === undefined ? '' : v).replace(/[&<>"'`]/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[ch];
    });
  };


  // Makes web links clickable in posts, comments and chat. Text is escaped FIRST, then only http(s):// and www. links are wrapped,
  // so nobody can slip in HTML or javascript: links. Use linkify(value) instead of esc(value) where links should be clickable.
  window.linkify = function (v) {
    var safe = window.esc(v);
    // also bare t.me/… camfeedkh.com/… (not inside an e-mail), and #tags in blue
    safe = safe.replace(/(^|[\s(>])((?:https?:\/\/|www\.)[^\s<>"']+|[a-zA-Z0-9][a-zA-Z0-9\-]*(?:\.[a-zA-Z0-9\-]+)*\.(?:com|net|org|me|kh|io|app|link|co|info|tv|gg|ly|page|site|online|store|shop|asia|biz|xyz)\b(?:\/[^\s<>"']*)?)/gi, function (all, pre, url) {
      var tail = '';
      var m = /[.,;:!?)\]\u17D4\u17D5]+$/.exec(url); if (m) { tail = m[0]; url = url.slice(0, url.length - tail.length); }
      if (!url) return all;
      var href = /^https?:\/\//i.test(url) ? url : 'https://' + url;
      return pre + '<a href="' + href + '" target="_blank" rel="noopener noreferrer nofollow ugc" class="cf-link" onclick="event.stopPropagation()">' + url + '</a>' + tail;
    });
    try {
      safe = safe.replace(new RegExp('(^|[\\s(>])(#[\\p{L}\\p{M}\\p{N}_]*[\\p{L}\\p{M}][\\p{L}\\p{M}\\p{N}_]*)', 'gu'), '$1<span class="cf-tag">$2</span>');   // old browsers without \p: plain text
    } catch (e) {}
    return safe;
  };
  (function () { try { var st = document.createElement('style'); st.textContent = 'a.cf-link{color:#1877f2;text-decoration:underline;word-break:break-all}.cf-tag{color:#1877f2;font-weight:600}'; (document.head || document.documentElement).appendChild(st); } catch (e) {} })();

  // For values inside an inline handler such as onclick="f('...')": use  decodeURIComponent('${ea(value)}')
  window.ea = function (v) {
    return encodeURIComponent(String(v === null || v === undefined ? '' : v)).replace(/[!'()*]/g, function (ch) { return '%' + ch.charCodeAt(0).toString(16).toUpperCase(); });
  };

  // ---- Dark mode: one switch for every page. Pages without their own dark colours are inverted (pictures / videos are turned back). ----
  (function () {
    // 'light' / 'dark' / 'auto' (follow the phone, like the app)
    var mq = null; try { mq = window.matchMedia('(prefers-color-scheme: dark)'); } catch (e) {}
    function mode() { try { var m = localStorage.getItem('camfeed_theme'); return m === 'dark' || m === 'auto' ? m : 'light'; } catch (e) { return 'light'; } }
    function eff(m) { return m === 'auto' ? (mq && mq.matches ? 'dark' : 'light') : (m === 'dark' ? 'dark' : 'light'); }
    function apply(m) { try { document.documentElement.setAttribute('data-theme', eff(m)); } catch (e) {} }
    apply(mode());
    try { if (mq) (mq.addEventListener ? mq.addEventListener('change', function () { if (mode() === 'auto') apply('auto'); }) : mq.addListener(function () { if (mode() === 'auto') apply('auto'); })); } catch (e) {}
    try {
      var st = document.createElement('style'); st.id = 'camfeed-dark-style';
      st.textContent = 'html[data-theme="dark"]:not([data-native-dark]){filter:invert(1) hue-rotate(180deg);background:#fff}' +
        'html[data-theme="dark"]:not([data-native-dark]) img,html[data-theme="dark"]:not([data-native-dark]) video,html[data-theme="dark"]:not([data-native-dark]) canvas,' +
        'html[data-theme="dark"]:not([data-native-dark]) iframe,html[data-theme="dark"]:not([data-native-dark]) picture,html[data-theme="dark"]:not([data-native-dark]) [style*="background-image"]{filter:invert(1) hue-rotate(180deg)}';
      (document.head || document.documentElement).appendChild(st);
    } catch (e) {}
    window.CamTheme = {
      get: function () { return eff(mode()); },                 // what is shown now: 'dark' / 'light'
      mode: mode,                                               // what was chosen: 'light' / 'dark' / 'auto'
      set: function (v) { v = v === 'dark' || v === 'auto' ? v : 'light'; try { localStorage.setItem('camfeed_theme', v); } catch (e) {} apply(v); }
    };
    try { window.addEventListener('storage', function (e) { if (e.key === 'camfeed_theme') apply(mode()); }); } catch (e) {}   // another tab changed it
  })();

  window.CamAuth = { getToken: getToken, setToken: setToken, useAccount: useAccount, forgetAccount: forgetAccount, logout: function () {
    var u = readJson(USER_KEY, null);
    try { fetch('/api/logout', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (e) {}   // ends this device's login on the server
    try {
      if (u && u.email) {                                   // stay in the "recent accounts" list (name + picture only), but the login is forgotten
        var list = readJson(SAVED_KEY, []); if (!Array.isArray(list)) list = [];
        var i = list.findIndex(function (a) { return a && a.email === u.email; });
        if (i === -1) list.unshift(u); else list[i] = Object.assign({}, list[i], u);
        localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, 5)));
        forgetAccount(u.email);
      }
    } catch (e) {}
    clearSession(); window.location.href = 'index.html';
  } };
})();

// Inside the CamFeed phone app the five main tabs are drawn by the app at the bottom of the screen: hide the copy at the top.
(function () {
  try {
    if (/CamFeedApp/.test(navigator.userAgent || '')) {
      var st = document.createElement('style');
      st.textContent = '.nav-menus{display:none!important}';
      (document.head || document.documentElement).appendChild(st);
    }
  } catch (e) {}
})();

// 📞 A call rings on EVERY page (shops, stock & money, settings…), not only Feed / Messages / Friends / Profile.
// Pages that already load call.js keep it; the others get it here. Inside the app's small website window the app rings by itself (CamFeedSheet).
(function () {
  try {
    if (window.self !== window.top || window.CamFeedSheet) return;
    if (/(?:^|\/)(?:admin|party|live|maintenance|offline|index|signup-helper|verify|delete-account|apk)\.html$/i.test(location.pathname) || location.pathname === '/') return;
    var u = null; try { u = JSON.parse(localStorage.getItem('camfeed_user') || 'null'); } catch (e) {}
    if (!u || !u.email) return;
    function add() {
      if (window.CamCall || document.querySelector('script[src*="call.js"]')) return;
      var s = document.createElement('script'); s.src = '/call.js'; s.defer = true;
      (document.head || document.documentElement).appendChild(s);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add); else add();
  } catch (e) {}
})();
