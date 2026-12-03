// 🎖 CamFeed badges for the website: Level · VIP · Star, drawn here as small pictures (SVG) from the settings in Admin › 🎖 Badges.
// The app draws the very same shapes (lib/cf_badges.dart). Use: CfBadges.set(config) once, then CfBadges.chips(person) next to a name.
(function () {
  'use strict';
  var DEF = {
    level: [
      { from: 1, to: 10, shape: 'round', rim: ['#ffffff', '#b9c4d4', '#7d8ba1'], core: ['#6aa3ff', '#2453c7'], chip: ['#7fa8e8', '#3a63c2'], anim: 'none', km: 'ប្រាក់ · ខៀវ', en: 'Silver / Blue' },
      { from: 11, to: 30, shape: 'shield', rim: ['#fff4c2', '#e6b53e', '#9a6a12'], core: ['#f7c948', '#c78a12'], chip: ['#f2c14e', '#b9800f'], anim: 'none', km: 'មាស', en: 'Gold' },
      { from: 31, to: 50, shape: 'hex', rim: ['#ffffff', '#cfe3ea', '#7fa3b2'], core: ['#9fe3f0', '#3f8da3'], chip: ['#8fd3e2', '#3a8299'], anim: 'none', km: 'ប្លាទីន', en: 'Platinum' },
      { from: 51, to: 70, shape: 'wings', rim: ['#ffe1a8', '#e0a23a', '#8c5a10'], core: ['#ff5a6e', '#a3122e'], chip: ['#ef4d63', '#9e1530'], anim: 'none', km: 'ត្បូងទទឹមក្រហម', en: 'Ruby Red' },
      { from: 71, to: 90, shape: 'crown', rim: ['#ffe9a3', '#d9a73a', '#7d5410'], core: ['#a066ff', '#4a1aa8'], chip: ['#9b5cf6', '#4b1aa3'], anim: 'none', km: 'ស្វាយរាជ', en: 'Royal Purple' },
      { from: 91, to: 100, shape: 'legend', rim: ['#fff1b0', '#f1c040', '#8a5a00'], core: ['#2b2338', '#0b0812'], chip: ['#3a2f12', '#0e0b06'], anim: 'aura', km: 'មាសរឿងព្រេង', en: 'Legendary' },
    ],
    vip: [
      { km: 'VIP ប្រាក់', en: 'VIP Silver', body: ['#f4f7fb', '#a9b6c8', '#6c7a90'], edge: ['#ffffff', '#b5c1d1', '#6c7a90'], text: '#ffffff', name: '#dbe4f0', frame: ['#e6edf6', '#8c9bb0', '#e6edf6'], deco: 'none' },
      { km: 'VIP មាស', en: 'VIP Gold', body: ['#3a2a06', '#14100a'], edge: ['#fff1b8', '#e3ad2f', '#8f5f0b'], text: '#f6cd55', name: '#f6cd55', frame: ['#fde68a', '#d4a017', '#fde68a'], deco: 'laurel' },
      { km: 'VIP ប្លាទីន', en: 'VIP Platinum', body: ['#e9fbff', '#8ad6e6', '#3b8aa0'], edge: ['#ffffff', '#b5e3ee', '#3b8aa0'], text: '#ffffff', name: '#9ee8f5', frame: ['#e0fbff', '#5fc4d9', '#e0fbff'], deco: 'facet' },
      { km: 'VIP រាជ', en: 'VIP Royal', body: ['#3f6be0', '#152a7a'], edge: ['#fff0b3', '#e5b13a', '#8a5c0c'], text: '#ffe08a', name: '#9cc3ff', frame: ['#2f5bd3', '#f2c94c', '#2f5bd3'], deco: 'crown' },
      { km: 'VIP អធិរាជ', en: 'VIP Imperial', body: ['#e2303f', '#7a0d1c'], edge: ['#fff0b3', '#e5b13a', '#8a5c0c'], text: '#ffe08a', name: '#ff9aa6', frame: ['#c81e2f', '#f2c94c', '#c81e2f'], deco: 'bigcrown' },
      { km: 'VIP រឿងព្រេង', en: 'VIP Legend', body: ['#2a2030', '#07050b'], edge: ['#fff3b8', '#f0bd3a', '#8a5a00'], text: '#f7d774', name: '#f7d774', frame: ['#f7d774', '#ff6b9a', '#8b5cf6', '#f7d774'], deco: 'legend' },
    ],
    star: [
      { km: 'តារាកំពុងរះ', en: 'Rising Star', c: ['#7ef0c8', '#14a37f'], ring: '#0f766e' },
      { km: 'តារាពេញនិយម', en: 'Popular Star', c: ['#ffb199', '#f0476a'], ring: '#be123c' },
      { km: 'តារាឆ្នើម', en: 'Elite Star', c: ['#f4f0ff', '#a78bfa'], ring: '#5b21b6' },
      { km: 'តារារាជ', en: 'Royal Star', c: ['#fff1b0', '#e5a823'], ring: '#1e3a8a' },
      { km: 'តារារឿងព្រេង', en: 'Legend Star', c: ['#fff3b8', '#f0bd3a'], ring: '#0b0812' },
    ],
  };
  var C = DEF, uid = 0;
  var css = '.cfb-li{position:relative;display:inline-block;flex:none;vertical-align:middle;background:center/100% 100% no-repeat}.cfb-li b{position:absolute;left:36%;right:2%;top:0;bottom:0;display:flex;align-items:center;justify-content:center;font-weight:900;font-family:system-ui,sans-serif;line-height:1;text-shadow:0 1px 2px rgba(0,0,0,.55)}.cfb{display:inline-flex;align-items:center;gap:3px;vertical-align:middle;flex:none}.cfb-c{display:inline-flex;align-items:center;gap:2px;height:16px;padding:0 5px 0 2px;border-radius:8px;font:800 10.5px/1 system-ui,sans-serif;color:#fff;white-space:nowrap;text-shadow:0 1px 1px rgba(0,0,0,.35)}.cfb-c svg{width:13px;height:13px;flex:none}.cfb-s{padding:0 2px}'
    + '.cfb-spin{animation:cfbspin 8s linear infinite;transform-origin:32px 32px}@keyframes cfbspin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion: reduce){.cfb-spin{animation:none}}';
  if (typeof document !== 'undefined' && !document.getElementById('cfb-css')) { var st = document.createElement('style'); st.id = 'cfb-css'; st.textContent = css; (document.head || document.documentElement).appendChild(st); }

  function grad(stops) {
    var g = 'cfg' + (++uid), s = '<linearGradient id="' + g + '" x1="0" y1="0" x2="0" y2="1">';
    stops.forEach(function (c, i) { s += '<stop offset="' + (stops.length > 1 ? i / (stops.length - 1) : 0) + '" stop-color="' + c + '"/>'; });
    return { id: g, def: s + '</linearGradient>' };
  }
  function star(cx, cy, R, r) { var p = []; for (var i = 0; i < 10; i++) { var a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r : R; p.push((cx + rr * Math.cos(a)).toFixed(1) + ',' + (cy + rr * Math.sin(a)).toFixed(1)); } return p.join(' '); }
  var SHIELD = 'M32 5 L53 12 V30 C53 44 44 54 32 59 C20 54 11 44 11 30 V12 Z', HEX = 'M32 4 L55 17 V47 L32 60 L9 47 V17 Z',
    CREST = 'M32 5 C40 9 49 9 55 8 V31 C55 45 45 55 32 60 C19 55 9 45 9 31 V8 C15 9 24 9 32 5 Z',
    INSH = 'M32 10 L48 15.5 V30 C48 41 41 49 32 53 C23 49 16 41 16 30 V15.5 Z', INHEX = 'M32 13 L50 23.5 V46.5 L32 57 L14 46.5 V23.5 Z';
  function wings(f) { return '<path d="M12 22 C4 22 1 30 3 38 C6 34 9 33 12 34 Z" fill="' + f + '"/><path d="M52 22 C60 22 63 30 61 38 C58 34 55 33 52 34 Z" fill="' + f + '"/>'; }
  function crown(y, f, w) { return '<path d="M' + (32 - w) + ' ' + (y + 8) + ' L' + (32 - w) + ' ' + y + ' L' + (32 - w / 2) + ' ' + (y + 4) + ' L32 ' + (y - 3) + ' L' + (32 + w / 2) + ' ' + (y + 4) + ' L' + (32 + w) + ' ' + y + ' L' + (32 + w) + ' ' + (y + 8) + ' Z" fill="' + f + '" stroke="rgba(0,0,0,.25)" stroke-width=".8"/>'; }
  function rays(c, anim) { var s = '<g class="' + (anim ? 'cfb-spin' : '') + '" opacity=".55">'; for (var i = 0; i < 12; i++) { var a = i * Math.PI / 6; s += '<path d="M32 32 L' + (32 + 31 * Math.cos(a - .07)).toFixed(1) + ' ' + (32 + 31 * Math.sin(a - .07)).toFixed(1) + ' L' + (32 + 31 * Math.cos(a + .07)).toFixed(1) + ' ' + (32 + 31 * Math.sin(a + .07)).toFixed(1) + ' Z" fill="' + c + '"/>'; } return s + '</g>'; }
  function laurel(c) { var s = ''; for (var i = 0; i < 5; i++) [2.2 + i * .28, Math.PI - (2.2 + i * .28)].forEach(function (a) { var x = (32 + 25 * Math.cos(a)).toFixed(1), y = (32 + 25 * Math.sin(a)).toFixed(1); s += '<ellipse cx="' + x + '" cy="' + y + '" rx="2.2" ry="4.5" transform="rotate(' + (a * 57.3 + 90).toFixed(0) + ' ' + x + ' ' + y + ')" fill="' + c + '"/>'; }); return s; }
  function svg(inner, size, defs) { return '<svg viewBox="0 0 64 64" width="' + size + '" height="' + size + '" aria-hidden="true"><defs>' + (defs || '') + '</defs>' + inner + '</svg>'; }

  function lvTier(l) { var L = C.level; for (var i = 0; i < L.length; i++) if (l <= L[i].to) return L[i]; return L[L.length - 1]; }
  // 🖼 (366) a picture made by CamFeed for this range (Admin › 🎖 Badges): the number is written on its right part
  function esc(u) { return String(u).replace(/[^A-Za-z0-9/._-]/g, ''); }
  function lvImg(l, h) { var t = lvTier(l); return '<span class="cfb-li" style="width:' + Math.round(h * 2.5) + 'px;height:' + h + 'px;background-image:url(\'' + esc(t.img) + '\')"><b style="font-size:' + Math.round(h * (l >= 100 ? 0.4 : 0.46)) + 'px;color:' + (t.ink || '#fff') + '">' + l + '</b></span>'; }
  function level(l, size, still) {
    if (lvTier(l).img) return lvImg(l, Math.round(size * 0.62));
    var t = lvTier(l), rim = grad(t.rim), core = grad(t.core), x = '', ty = 38, fs = l >= 100 ? 15 : 20, r = 'url(#' + rim.id + ')', c = 'url(#' + core.id + ')';
    if (t.shape === 'round') x = '<circle cx="32" cy="32" r="26" fill="' + r + '"/><circle cx="32" cy="32" r="20.5" fill="' + c + '"/>';
    else if (t.shape === 'shield') x = '<path d="' + SHIELD + '" fill="' + r + '"/><path d="' + INSH + '" fill="' + c + '"/>';
    else if (t.shape === 'hex') x = '<path d="' + HEX + '" fill="' + r + '"/><path d="M32 10 L50 20.5 V43.5 L32 54 L14 43.5 V20.5 Z" fill="' + c + '"/><path d="M32 10 L50 20.5 L32 31 L14 20.5 Z" fill="rgba(255,255,255,.18)"/>';
    else if (t.shape === 'wings') x = wings(r) + '<path d="' + SHIELD + '" fill="' + r + '"/><path d="' + INSH + '" fill="' + c + '"/>';
    else if (t.shape === 'crown') { x = wings(r) + '<path d="' + HEX + '" fill="' + r + '" transform="translate(0 3)"/><path d="' + INHEX + '" fill="' + c + '"/>' + crown(4, r, 11); ty = 42; }
    else { x = rays('#f5c542', t.anim === 'aura' && !still) + wings(r) + '<path d="' + HEX + '" fill="' + r + '" transform="translate(0 3)"/><path d="' + INHEX + '" fill="' + c + '"/>' + crown(3, r, 13) + '<circle cx="32" cy="7" r="1.8" fill="#ff4d6d"/>'; ty = 42; }
    x += '<text x="32" y="' + ty + '" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="' + fs + '" fill="' + (t.shape === 'legend' ? '#f7d774' : '#fff') + '" stroke="rgba(0,0,0,.35)" stroke-width=".6" paint-order="stroke">' + l + '</text>';
    return svg(x, size, rim.def + core.def);
  }
  function vip(tier, size, still) {
    var i = Math.min(C.vip.length, Math.max(1, tier || 1)) - 1, t = C.vip[i], body = grad(t.body), edge = grad(t.edge), e = 'url(#' + edge.id + ')', x = '';
    if (t.deco === 'legend') x += rays('#f5c542', !still);
    x += '<path d="' + CREST + '" fill="' + e + '"/><path d="M32 10 C39 13 46 13 50 12.5 V31 C50 42 42 50 32 54.5 C22 50 14 42 14 31 V12.5 C18 13 25 13 32 10 Z" fill="url(#' + body.id + ')"/>';
    if (t.deco === 'laurel') x += laurel(t.edge[1]);
    if (t.deco === 'facet') x += '<path d="M32 10 L50 12.5 L32 30 Z" fill="rgba(255,255,255,.35)"/><path d="M14 12.5 L32 10 L32 30 Z" fill="rgba(255,255,255,.15)"/>';
    if (t.deco === 'crown') x += crown(1, e, 9);
    if (t.deco === 'bigcrown' || t.deco === 'legend') x += crown(0, e, 13) + '<circle cx="32" cy="3.5" r="2" fill="' + (t.deco === 'legend' ? '#8b5cf6' : '#ff3b4f') + '"/>';
    x += '<text x="32" y="38" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="15" fill="' + t.text + '" stroke="rgba(0,0,0,.35)" stroke-width=".6" paint-order="stroke">VIP</text>';
    for (var k = 0; k <= i; k++) x += '<circle cx="' + (32 - i * 3 + k * 6) + '" cy="46" r="1.6" fill="' + t.text + '"/>';
    return svg(x, size, body.def + edge.def);
  }
  function starB(tier, size, still) {
    var i = Math.min(C.star.length, Math.max(1, tier || 1)) - 1, t = C.star[i], g = grad(t.c), rg = grad([t.ring, '#000000']), x = '';
    if (i === 4) x += rays('#f5c542', !still);
    x += '<circle cx="32" cy="32" r="' + (i >= 2 ? 23 : 21) + '" fill="url(#' + rg.id + ')" stroke="' + t.c[1] + '" stroke-width="2"/>';
    if (i >= 2) x += laurel(t.c[1]);
    x += '<polygon points="' + star(32, 33, 15, 6.5) + '" fill="url(#' + g.id + ')" stroke="rgba(0,0,0,.3)" stroke-width=".7"/>';
    if (i === 0) x += '<path d="M27 56 L32 51 L37 56" fill="none" stroke="' + t.c[0] + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>';
    if (i === 1) x += '<path d="M32 58 C27 54 25 52 25 50 A2.6 2.6 0 0 1 32 49 A2.6 2.6 0 0 1 39 50 C39 52 37 54 32 58 Z" fill="' + t.c[1] + '"/>';
    if (i >= 3) x += crown(5, 'url(#' + g.id + ')', 8);
    return svg(x, size, g.def + rg.def);
  }
  function lvChip(l) { var t = lvTier(l); if (t.img) return lvImg(l, 20); return '<span class="cfb-c" style="background:linear-gradient(90deg,' + t.chip[0] + ',' + t.chip[1] + ')' + (t.shape === 'legend' ? ';color:#f7d774;box-shadow:0 0 0 1px #c9a227 inset' : '') + '">' + level(l, 13, true).replace(/>\d+<\/text>/, '></text>') + 'Lv.' + l + '</span>'; }
  function vipChip(tier) { var i = Math.min(C.vip.length, Math.max(1, tier || 1)) - 1, t = C.vip[i], b = t.body; return '<span class="cfb-c" style="background:linear-gradient(90deg,' + b[0] + ',' + b[b.length - 1] + ');color:' + t.text + ';box-shadow:0 0 0 1px ' + t.edge[1] + ' inset">' + vip(tier, 13, true) + 'VIP' + (i + 1) + '</span>'; }
  function starChip(tier) { var i = Math.min(C.star.length, Math.max(1, tier || 1)) - 1, t = C.star[i]; return '<span class="cfb-c cfb-s" style="background:' + t.ring + ';box-shadow:0 0 0 1px ' + t.c[1] + ' inset" title="' + t.km + '">' + starB(tier, 13, true) + '</span>'; }
  var vipT = function (p) { return p && p.vip ? (p.vip_tier || p.vipTier || 1) : 0; }, starT = function (p) { return p && p.star ? (p.star_tier || p.starTier || 1) : 0; };
  window.CfBadges = {
    set: function (cfg) { if (cfg && cfg.level && cfg.vip && cfg.star) C = cfg; },
    level: level, vip: vip, star: starB, lvChip: lvChip, vipChip: vipChip, starChip: starChip, vipTier: vipT, starTier: starT,
    // Level → VIP → Star (only what the person has)
    chips: function (p) {
      if (!p) return '';
      var s = (p.level ? lvChip(p.level) : '') + (vipT(p) ? vipChip(vipT(p)) : '') + (starT(p) ? starChip(starT(p)) : '');
      return s ? '<span class="cfb">' + s + '</span>' : '';
    },
    nameStyle: function (p) { var v = vipT(p); if (!v) return ''; var t = C.vip[v - 1]; return t.deco === 'legend' ? 'background:linear-gradient(90deg,#f7d774,#ff8fb1,#b794ff);-webkit-background-clip:text;background-clip:text;color:transparent' : 'color:' + t.name; },
    frame: function (p) { var v = vipT(p); if (!v) return ''; var f = C.vip[v - 1].frame; return 'conic-gradient(' + f.concat([f[0]]).join(',') + ')'; },
    tierName: function (kind, n, en) { var L = C[kind] || []; var t = kind === 'level' ? lvTier(n) : L[Math.min(L.length, Math.max(1, n)) - 1]; return t ? (en ? t.en : t.km) : ''; },
  };
})();
