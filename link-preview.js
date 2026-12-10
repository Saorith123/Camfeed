// 🔗 (416) Link cards: a link in a post shows as a small card (picture + title + site), like Facebook.
// GET /api/link-preview?url=…  → { success, card: { url, site, title, text, image } }
// Only public web addresses are read (never the server's own network), at most 400 KB, 5 s, 4 redirects.
// Each link is read once and kept (7 days; Facebook / Instagram pictures expire sooner: 1 day).
// Admin › App features › 'linkCards' turns it off (the app then shows the plain blue link, as before).
const dns = require('dns').promises;
const net = require('net');

const UA = 'Mozilla/5.0 (compatible; CamFeedBot/1.0; +https://camfeedkh.com)';
const MAX = 400 * 1024;
const mem = new Map();            // url → { card, at }
const busy = new Map();           // url → promise (one read at a time per link)
const per = new Map();            // user → { n, at } (at most 40 new links a minute)

function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const s = ip.toLowerCase();
  if (s.startsWith('::ffff:')) return privateIp(s.slice(7));
  return s === '::1' || s === '::' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe8') || s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb');
}

async function safeUrl(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  if (u.port && !['80', '443'].includes(u.port)) return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.internal')) return null;
  if (net.isIP(host)) { if (privateIp(host)) return null; return u; }
  try {
    const list = await dns.lookup(host, { all: true });
    if (!list.length || list.some((x) => privateIp(x.address))) return null;
  } catch (e) { return null; }
  return u;
}

function decode(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0*39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return ''; } })
    .replace(/&#(\d+);/g, (m, d) => { try { return String.fromCodePoint(Number(d)); } catch (e) { return ''; } })
    .replace(/\s+/g, ' ').trim();
}

function meta(html, names) {
  for (const n of names) {
    const re1 = new RegExp('<meta[^>]+(?:property|name)\\s*=\\s*["\']' + n.replace(/[:.]/g, '\\$&') + '["\'][^>]*content\\s*=\\s*["\']([^"\']*)["\']', 'i');
    const re2 = new RegExp('<meta[^>]+content\\s*=\\s*["\']([^"\']*)["\'][^>]*(?:property|name)\\s*=\\s*["\']' + n.replace(/[:.]/g, '\\$&') + '["\']', 'i');
    const m = re1.exec(html) || re2.exec(html);
    if (m && m[1].trim()) return decode(m[1]);
  }
  return '';
}

function siteName(host) {
  const h = host.replace(/^(www|m|mobile|web)\./, '');
  if (/(^|\.)facebook\.com$|^fb\.watch$|^fb\.com$/.test(h)) return 'Facebook';
  if (/(^|\.)youtube\.com$|^youtu\.be$/.test(h)) return 'YouTube';
  if (/(^|\.)tiktok\.com$/.test(h)) return 'TikTok';
  if (/(^|\.)instagram\.com$/.test(h)) return 'Instagram';
  if (/^t\.me$|(^|\.)telegram\.org$/.test(h)) return 'Telegram';
  return h;
}

async function read(raw) {
  let u = await safeUrl(raw);
  if (!u) return null;
  let res = null;
  for (let hop = 0; hop < 5; hop++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 5000);
    try {
      res = await fetch(u.href, { redirect: 'manual', signal: ctl.signal, headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'km,en;q=0.8' } });
    } catch (e) { clearTimeout(t); return { url: u.href, final: u }; }
    clearTimeout(t);
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      const next = await safeUrl(new URL(res.headers.get('location'), u).href);
      try { res.body && res.body.cancel(); } catch (e) {}
      if (!next) return { url: u.href, final: u };
      u = next; res = null; continue;
    }
    break;
  }
  if (!res || !res.ok || !/html/i.test(res.headers.get('content-type') || '')) { try { res && res.body && res.body.cancel(); } catch (e) {} return { url: u.href, final: u }; }
  let html = '';
  try {
    const rd = res.body.getReader(); let got = 0; const dec = new TextDecoder('utf-8');
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      got += value.length; html += dec.decode(value, { stream: true });
      if (got > MAX || /<\/head>/i.test(html)) { try { rd.cancel(); } catch (e) {} break; }
    }
  } catch (e) {}
  return { url: u.href, final: u, html };
}

function cardFrom(orig, r) {
  const host = (r && r.final ? r.final.hostname : (() => { try { return new URL(orig).hostname; } catch (e) { return ''; } })()).toLowerCase();
  const html = (r && r.html) || '';
  let title = meta(html, ['og:title', 'twitter:title']);
  if (!title) { const m = /<title[^>]*>([^<]{1,300})<\/title>/i.exec(html); if (m) title = decode(m[1]); }
  const text = meta(html, ['og:description', 'twitter:description', 'description']);
  let image = meta(html, ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src']);
  try { if (image) image = new URL(image, r && r.final ? r.final.href : orig).href; } catch (e) { image = ''; }
  if (!/^https:\/\//i.test(image)) image = '';
  // a login wall is not a title
  if (/^(log in|login|facebook|instagram|sign in)\b/i.test(title) && !image) title = '';
  return {
    url: orig,
    site: siteName(host),
    title: title.slice(0, 200),
    text: text.slice(0, 300),
    image: image.slice(0, 1500),
  };
}

module.exports = function install({ app, pool, appConfig }) {
  let ready = false;
  async function schema() {
    if (ready) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS link_previews (url TEXT PRIMARY KEY, card JSONB NOT NULL, fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    ready = true;
  }

  function keepFor(card) { return /^(Facebook|Instagram)$/.test(card.site) ? 24 * 3600e3 : 7 * 24 * 3600e3; }

  async function get(url) {
    const m = mem.get(url);
    if (m && Date.now() - m.at < keepFor(m.card)) return m.card;
    try {
      await schema();
      const r = await pool.query('SELECT card, fetched_at FROM link_previews WHERE url = $1', [url]);
      if (r.rows[0] && Date.now() - new Date(r.rows[0].fetched_at).getTime() < keepFor(r.rows[0].card)) {
        mem.set(url, { card: r.rows[0].card, at: new Date(r.rows[0].fetched_at).getTime() });
        return r.rows[0].card;
      }
    } catch (e) {}
    return null;
  }

  async function fresh(url) {
    if (busy.has(url)) return busy.get(url);
    const p = (async () => {
      const r = await read(url).catch(() => null);
      if (r === null) return null;                       // not a public address: no card
      const card = cardFrom(url, r);
      mem.set(url, { card, at: Date.now() });
      if (mem.size > 3000) mem.delete(mem.keys().next().value);
      try {
        await schema();
        await pool.query(`INSERT INTO link_previews (url, card, fetched_at) VALUES ($1, $2, NOW())
          ON CONFLICT (url) DO UPDATE SET card = $2, fetched_at = NOW()`, [url, JSON.stringify(card)]);
      } catch (e) {}
      return card;
    })().finally(() => busy.delete(url));
    busy.set(url, p);
    return p;
  }

  app.get('/api/link-preview', async (req, res) => {
    try {
      const c = appConfig.cfg();
      if (c.features && c.features.linkCards === false) return res.json({ success: false, off: true });
      let url = String(req.query.url || '').trim().slice(0, 1000);
      if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
      let host = '';
      try { host = new URL(url).hostname.toLowerCase(); } catch (e) { return res.json({ success: false }); }
      if (host === 'camfeedkh.com' || host.endsWith('.camfeedkh.com')) return res.json({ success: false });   // our own links open inside the app
      res.set('Cache-Control', 'private, max-age=3600');
      const have = await get(url);
      if (have) return res.json({ success: true, card: have });
      const who = String((req.user && (req.user.email || req.user.sub)) || req.ip || '');
      const q = per.get(who) || { n: 0, at: Date.now() };
      if (Date.now() - q.at > 60000) { q.n = 0; q.at = Date.now(); }
      if (++q.n > 40) { per.set(who, q); return res.json({ success: false, busy: true }); }
      per.set(who, q);
      if (per.size > 5000) per.delete(per.keys().next().value);
      const card = await fresh(url);
      if (!card) return res.json({ success: false });
      res.json({ success: true, card });
    } catch (e) { res.json({ success: false }); }
  });
};
