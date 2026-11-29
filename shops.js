// 🛍 Shops: a seller makes a menu / product list (pictures, prices, groups) and gets one link to send to customers:
//   camfeedkh.com/s/<name>. Customers do not need an account to look. CamFeed checks a new shop before it is shown.
//   Contact buttons (phone / Telegram / chat in CamFeed / map); "📢 Promote" opens the CamFeed ads page with the link filled in.
//   Stock, income-expense and orders come later: the tables are made so they can grow (one shop per person for now).
module.exports = function installShops({ app, pool, security, adminGate, audit, sendNotice, pubEsc, pubCut, pubLimited }) {
  const norm = (e) => String(e || '').trim().toLowerCase();
  const clip = (s, n) => Array.from(String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim()).slice(0, n).join('');
  const line = (s, n) => clip(String(s == null ? '' : s).replace(/\s+/g, ' '), n);
  const pic = (u) => (security.safeUrl(String(u || '')) || null);
  const RESERVED = new Set(['admin', 'api', 'camfeed', 'shop', 'shops', 'new', 'edit', 'help', 'support', 'login', 'www', 'app', 'official', 'test']);
  const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;
  const MAX_ITEMS = 300;

  let ready = null;
  function ensure() {
    if (!ready) {
      ready = (async () => {
        await pool.query(`CREATE TABLE IF NOT EXISTS shops (
          id SERIAL PRIMARY KEY,
          owner_email VARCHAR(255) NOT NULL,
          slug VARCHAR(40) NOT NULL,
          name VARCHAR(80) NOT NULL,
          about TEXT DEFAULT '',
          logo TEXT, cover TEXT,
          phone VARCHAR(30) DEFAULT '', tg VARCHAR(40) DEFAULT '', address VARCHAR(200) DEFAULT '', map_url TEXT DEFAULT '', hours VARCHAR(120) DEFAULT '',
          currency VARCHAR(4) NOT NULL DEFAULT 'usd',
          status VARCHAR(12) NOT NULL DEFAULT 'pending',
          note TEXT DEFAULT '',
          views INTEGER NOT NULL DEFAULT 0,
          decided_by VARCHAR(255), decided_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS shops_slug_idx ON shops (slug)');
        await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS shops_owner_idx ON shops (LOWER(owner_email))');
        await pool.query(`CREATE TABLE IF NOT EXISTS shop_items (
          id SERIAL PRIMARY KEY,
          shop_id INTEGER NOT NULL,
          cat VARCHAR(60) DEFAULT '',
          name VARCHAR(100) NOT NULL,
          about VARCHAR(400) DEFAULT '',
          price_usd NUMERIC(12,2), price_khr BIGINT,
          pic TEXT,
          available BOOLEAN NOT NULL DEFAULT TRUE,
          pos INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query('CREATE INDEX IF NOT EXISTS shop_items_shop_idx ON shop_items (shop_id, pos)');
      })().catch((e) => { ready = null; throw e; });
    }
    return ready;
  }
  setTimeout(() => ensure().catch((e) => console.error('[shops] setup:', e.message)), 5000);

  const mine = async (me) => (await pool.query('SELECT * FROM shops WHERE LOWER(owner_email) = $1', [norm(me)])).rows[0] || null;
  const items = async (shopId) => (await pool.query('SELECT * FROM shop_items WHERE shop_id = $1 ORDER BY pos, id', [shopId])).rows;
  const usd = (v) => { if (v === '' || v == null) return null; const n = Number(String(v).replace(/[,\s$]/g, '')); return Number.isFinite(n) && n >= 0 && n < 1e9 ? Math.round(n * 100) / 100 : undefined; };
  const khr = (v) => { if (v === '' || v == null) return null; const n = Number(String(v).replace(/[,\s៛]/g, '')); return Number.isFinite(n) && n >= 0 && n < 1e12 ? Math.round(n) : undefined; };
  const tgName = (v) => { const s = String(v || '').trim().replace(/^https?:\/\/(www\.)?(t\.me|telegram\.me)\//i, '').replace(/^@/, '').split(/[/?#\s]/)[0]; return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(s) ? s : ''; };
  const phoneOk = (v) => { const s = String(v || '').replace(/[\s\-()]/g, ''); return /^\+?\d{6,15}$/.test(s) ? s : ''; };
  const mapOk = (v) => { const s = String(v || '').trim(); return /^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|(www\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+)\/?[^\s<>"']{0,400}$/i.test(s) ? s : ''; };

  // ---------------- the owner ----------------
  app.get('/api/shop/mine', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    try { await ensure(); const s = await mine(me); res.json({ success: true, shop: s, items: s ? await items(s.id) : [] }); }
    catch (e) { console.error('[shops] mine:', e.message); res.status(500).json({ success: false, error: 'Could not load.' }); }
  });

  app.get('/api/shop/slug-free', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const s = String(req.query.s || '').trim().toLowerCase();
    try {
      await ensure();
      if (!SLUG_RE.test(s) || RESERVED.has(s)) return res.json({ success: true, free: false, bad: true });
      const r = (await pool.query('SELECT owner_email FROM shops WHERE slug = $1', [s])).rows[0];
      res.json({ success: true, free: !r || norm(r.owner_email) === norm(me) });
    } catch (e) { res.status(500).json({ success: false }); }
  });

  app.post('/api/shop/mine', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const b = req.body || {};
    const name = line(b.name, 80), slug = String(b.slug || '').trim().toLowerCase();
    if (!name) return res.status(400).json({ success: false, error: 'name', msg: 'សូមដាក់ឈ្មោះហាង' });
    if (!SLUG_RE.test(slug) || RESERVED.has(slug)) return res.status(400).json({ success: false, error: 'slug', msg: 'ឈ្មោះលីងប្រើបានតែអក្សរ a-z លេខ 0-9 និង - (3 ដល់ 30 តួ)' });
    const cur = ['usd', 'khr', 'both'].includes(b.currency) ? b.currency : 'usd';
    const vals = [name, slug, clip(b.about, 1000), pic(b.logo), pic(b.cover), phoneOk(b.phone), tgName(b.tg), line(b.address, 200), mapOk(b.map), line(b.hours, 120), cur];
    try {
      await ensure();
      const taken = (await pool.query('SELECT owner_email FROM shops WHERE slug = $1', [slug])).rows[0];
      if (taken && norm(taken.owner_email) !== norm(me)) return res.status(400).json({ success: false, error: 'slug_taken', msg: 'ឈ្មោះលីងនេះមានគេប្រើហើយ សូមជ្រើសឈ្មោះផ្សេង' });
      const old = await mine(me);
      let s;
      if (!old) {
        s = (await pool.query(`INSERT INTO shops (owner_email, name, slug, about, logo, cover, phone, tg, address, map_url, hours, currency, status)
          VALUES ($12, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'pending') RETURNING *`, [...vals, norm(me)])).rows[0];
      } else {
        if (old.status === 'blocked') return res.status(403).json({ success: false, error: 'blocked', msg: 'ហាងនេះត្រូវបានបិទ។ សូមទាក់ទង CamFeed។' });
        s = (await pool.query(`UPDATE shops SET name = $1, slug = $2, about = $3, logo = $4, cover = $5, phone = $6, tg = $7, address = $8, map_url = $9, hours = $10, currency = $11,
          status = CASE WHEN status = 'rejected' THEN 'pending' ELSE status END, updated_at = NOW() WHERE id = $12 RETURNING *`, [...vals, old.id])).rows[0];
      }
      res.json({ success: true, shop: s });
    } catch (e) { console.error('[shops] save:', e.message); res.status(500).json({ success: false, error: 'Could not save.' }); }
  });

  app.post('/api/shop/item', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const b = req.body || {};
    const name = line(b.name, 100);
    if (!name) return res.status(400).json({ success: false, error: 'name', msg: 'សូមដាក់ឈ្មោះផលិតផល' });
    const pu = usd(b.price_usd), pk = khr(b.price_khr);
    if (pu === undefined || pk === undefined) return res.status(400).json({ success: false, error: 'price', msg: 'តម្លៃមិនត្រឹមត្រូវ' });
    try {
      await ensure();
      const s = await mine(me); if (!s) return res.status(400).json({ success: false, error: 'no_shop' });
      if (s.status === 'blocked') return res.status(403).json({ success: false, error: 'blocked' });
      const vals = [line(b.cat, 60), name, clip(b.about, 400), pu, pk, pic(b.pic), b.available !== false];
      const id = parseInt(b.itemId, 10);
      let it;
      if (Number.isInteger(id) && id > 0) {
        it = (await pool.query('UPDATE shop_items SET cat = $1, name = $2, about = $3, price_usd = $4, price_khr = $5, pic = $6, available = $7, updated_at = NOW() WHERE id = $8 AND shop_id = $9 RETURNING *', [...vals, id, s.id])).rows[0];
        if (!it) return res.status(404).json({ success: false });
      } else {
        const n = (await pool.query('SELECT COUNT(*)::int AS n, COALESCE(MAX(pos), 0)::int AS p FROM shop_items WHERE shop_id = $1', [s.id])).rows[0];
        if (n.n >= MAX_ITEMS) return res.status(400).json({ success: false, error: 'too_many', msg: 'ហាងមួយដាក់ផលិតផលបានច្រើនបំផុត ' + MAX_ITEMS });
        it = (await pool.query('INSERT INTO shop_items (cat, name, about, price_usd, price_khr, pic, available, shop_id, pos) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *', [...vals, s.id, n.p + 1])).rows[0];
      }
      await pool.query('UPDATE shops SET updated_at = NOW() WHERE id = $1', [s.id]);
      res.json({ success: true, item: it });
    } catch (e) { console.error('[shops] item:', e.message); res.status(500).json({ success: false, error: 'Could not save.' }); }
  });

  app.post('/api/shop/item-delete', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const id = parseInt((req.body || {}).itemId, 10);
    try {
      await ensure(); const s = await mine(me); if (!s || !(id > 0)) return res.status(400).json({ success: false });
      await pool.query('DELETE FROM shop_items WHERE id = $1 AND shop_id = $2', [id, s.id]);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ success: false }); }
  });

  app.post('/api/shop/item-order', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const ids = Array.isArray((req.body || {}).ids) ? req.body.ids.slice(0, MAX_ITEMS).map((x) => parseInt(x, 10)).filter((x) => x > 0) : [];
    try {
      await ensure(); const s = await mine(me); if (!s) return res.status(400).json({ success: false });
      await pool.query('UPDATE shop_items i SET pos = o.n FROM UNNEST($1::int[]) WITH ORDINALITY AS o(id, n) WHERE i.id = o.id AND i.shop_id = $2', [ids, s.id]);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ success: false }); }
  });

  // ---------------- CamFeed checks shops ----------------
  app.post('/api/admin/shops', async (req, res) => {
    const b = req.body || {};
    try {
      const a = await adminGate(req, res); if (!a) return;
      await ensure();
      const act = String(b.action || 'list');
      if (act === 'list') {
        const st = ['pending', 'approved', 'rejected', 'blocked'].includes(b.status) ? b.status : 'pending';
        const r = await pool.query(`SELECT s.*, u.first_name, u.last_name, u.public_id, (SELECT COUNT(*) FROM shop_items i WHERE i.shop_id = s.id)::int AS n_items
          FROM shops s LEFT JOIN users u ON LOWER(u.email) = LOWER(s.owner_email) WHERE s.status = $1 ORDER BY s.updated_at DESC LIMIT 100`, [st]);
        const counts = (await pool.query('SELECT status, COUNT(*)::int AS n FROM shops GROUP BY status')).rows.reduce((o, x) => { o[x.status] = x.n; return o; }, {});
        return res.json({ success: true, shops: r.rows, counts });
      }
      if (act === 'detail') {
        const id = parseInt(b.id, 10);
        const s = (await pool.query('SELECT * FROM shops WHERE id = $1', [id])).rows[0]; if (!s) return res.status(404).json({ success: false });
        return res.json({ success: true, shop: s, items: await items(id) });
      }
      if (act === 'decide') {
        const id = parseInt(b.id, 10), to = ['approved', 'rejected', 'blocked'].includes(b.to) ? b.to : null;
        if (!to) return res.status(400).json({ success: false, error: 'Bad choice.' });
        const note = clip(b.note, 400);
        const s = (await pool.query('UPDATE shops SET status = $1, note = $2, decided_by = $3, decided_at = NOW() WHERE id = $4 RETURNING *', [to, note, a.adminEmail, id])).rows[0];
        if (!s) return res.status(404).json({ success: false });
        audit(a.adminEmail, 'shop_' + to, s.owner_email, 'shop #' + s.id + ' /s/' + s.slug + (note ? ' · ' + note : ''));
        const text = to === 'approved' ? '🛍 ហាង «' + s.name + '» របស់អ្នកបើកហើយ! ផ្ញើលីងនេះឲ្យអតិថិជន៖ camfeedkh.com/s/' + s.slug
          : to === 'rejected' ? '🛍 ហាង «' + s.name + '» មិនទាន់បើកបានទេ' + (note ? '៖ ' + note : '។') + ' សូមកែ ហើយរក្សាទុកម្ដងទៀត។'
          : '🛍 ហាង «' + s.name + '» ត្រូវបានបិទ' + (note ? '៖ ' + note : '។') + ' សូមទាក់ទង CamFeed។';
        sendNotice(a.adminEmail, s.owner_email, text).catch(() => {});
        return res.json({ success: true, shop: s });
      }
      res.status(400).json({ success: false, error: 'Unknown action.' });
    } catch (e) { console.error('[shops] admin:', e.message); res.status(500).json({ success: false, error: 'Failed.' }); }
  });
  const pendingCount = async () => { try { await ensure(); return Number((await pool.query("SELECT COUNT(*) AS n FROM shops WHERE status = 'pending'")).rows[0].n) || 0; } catch (e) { return 0; } };

  // ---------------- the public shop page ----------------
  const ROBOT = /bot|crawl|spider|facebookexternalhit|preview|slurp/i;
  const money = (s, it) => {
    const u = it.price_usd != null ? '$' + Number(it.price_usd).toFixed(2).replace(/\.00$/, '') : '';
    const k = it.price_khr != null ? Number(it.price_khr).toLocaleString('en-US') + '៛' : '';
    if (s.currency === 'usd') return u || k;
    if (s.currency === 'khr') return k || u;
    return [u, k].filter(Boolean).join(' · ');
  };
  app.get('/s/:slug', async (req, res) => {
    const base = (process.env.PUBLIC_BASE_URL || (req.protocol + '://' + req.get('host'))).replace(/\/+$/, '');
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const page = (status, title, desc, image, body, extra) => {
      res.status(status).set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': status === 200 ? 'public, max-age=60' : 'no-store' });
      res.send(`<!DOCTYPE html><html lang="km"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${pubEsc(title)}</title><meta name="description" content="${pubEsc(desc)}">${extra || ''}
<meta property="og:site_name" content="CamFeed"><meta property="og:type" content="website"><meta property="og:title" content="${pubEsc(title)}"><meta property="og:description" content="${pubEsc(desc)}">
${image ? `<meta property="og:image" content="${pubEsc(image)}"><meta name="twitter:image" content="${pubEsc(image)}">` : ''}<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/png" href="/icons/favicon-48.png"><link href="https://fonts.googleapis.com/css2?family=Battambang:wght@400;700;900&display=swap" rel="stylesheet">
<style>*{box-sizing:border-box}body{margin:0;background:#f0f2f5;color:#050505;font-family:'Battambang',system-ui,sans-serif}
.wrap{max-width:720px;margin:0 auto;padding-bottom:84px}.cv{height:170px;background:#cfd9e6 center/cover no-repeat}
.hd{background:#fff;padding:0 16px 14px;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.lg{width:96px;height:96px;border-radius:50%;border:4px solid #fff;margin:-48px auto 0;display:block;object-fit:cover;background:#e4e6eb}
.lg.t{display:flex;align-items:center;justify-content:center;font-size:40px;font-weight:900;color:#1877f2}
h1{font-size:22px;margin:8px 0 4px}.ab{white-space:pre-wrap;color:#444;font-size:14.5px;line-height:1.6;margin:6px 0}.mt{color:#65676b;font-size:13.5px;margin:3px 0}
.cb{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:10px}.cb a{text-decoration:none;font-weight:700;font-size:14px;padding:9px 14px;border-radius:20px;background:#e7f3ff;color:#1877f2}
.cb a.p{background:#1877f2;color:#fff}
.bar{position:sticky;top:0;z-index:5;background:#fff;padding:8px 10px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.q{width:100%;border:1px solid #dadde1;border-radius:20px;padding:9px 14px;font-size:15px;font-family:inherit;background:#f0f2f5}
.cats{display:flex;gap:6px;overflow-x:auto;margin-top:8px;scrollbar-width:none}.cats a{flex:0 0 auto;text-decoration:none;color:#050505;background:#f0f2f5;border-radius:16px;padding:6px 12px;font-size:13.5px;font-weight:700}
.sec{padding:14px 10px 0}.sec h2{font-size:17px;margin:0 4px 8px}.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
@media(min-width:560px){.grid{grid-template-columns:repeat(3,1fr)}}
.it{background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.08);display:flex;flex-direction:column}
.it .im{aspect-ratio:1;background:#e4e6eb center/cover no-repeat;position:relative}.it .im.n{display:flex;align-items:center;justify-content:center;font-size:36px}
.it .b{padding:8px 10px 10px;flex:1;display:flex;flex-direction:column;gap:3px}.it .nm{font-weight:700;font-size:14.5px;line-height:1.35}
.it .ds{color:#65676b;font-size:12.5px;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.it .pr{color:#e41e3f;font-weight:900;font-size:15px;margin-top:auto}.it.off{opacity:.55}.so{position:absolute;left:8px;top:8px;background:#050505cc;color:#fff;font-size:12px;font-weight:700;padding:3px 8px;border-radius:10px}
.it a.ask{display:block;text-align:center;text-decoration:none;font-size:13px;font-weight:700;color:#1877f2;background:#e7f3ff;border-radius:8px;padding:6px;margin-top:6px}
.cta{text-align:center;padding:26px 16px;color:#65676b;font-size:13px}.cta a{color:#1877f2;font-weight:700}
.empty{background:#fff;margin:14px 10px;border-radius:12px;padding:28px 16px;text-align:center}
.fb{position:fixed;left:0;right:0;bottom:0;background:#fff;box-shadow:0 -1px 6px rgba(0,0,0,.12);padding:10px;display:flex;gap:8px;justify-content:center;z-index:6}
.fb a{flex:1;max-width:240px;text-align:center;text-decoration:none;font-weight:800;font-size:15px;padding:11px;border-radius:12px;background:#1877f2;color:#fff}.fb a.g{background:#e7f3ff;color:#1877f2}
</style></head><body><div class="wrap">${body}</div></body></html>`);
    };
    try {
      if (pubLimited(req.ip || 'x')) return page(429, 'CamFeed', 'Too many requests', null, '<div class="empty"><h2>សូមរង់ចាំបន្តិច</h2></div>', '<meta name="robots" content="noindex">');
      await ensure();
      const notFound = (why) => page(404, 'CamFeed', why, `${base}/icons/icon-512.png`, `<div class="empty"><h2>${pubEsc(why)}</h2><p><a href="/">CamFeed</a></p></div>`, '<meta name="robots" content="noindex">');
      if (!SLUG_RE.test(slug)) return notFound('រកហាងនេះមិនឃើញ');
      const s = (await pool.query(`SELECT s.*, u.public_id, COALESCE(u.is_banned, FALSE) AS banned FROM shops s LEFT JOIN users u ON LOWER(u.email) = LOWER(s.owner_email) WHERE s.slug = $1`, [slug])).rows[0];
      if (!s || s.banned || s.status === 'blocked' || s.status === 'rejected') return notFound('រកហាងនេះមិនឃើញ');
      if (s.status !== 'approved') return notFound('ហាងនេះកំពុងរៀបចំ សូមត្រឡប់មកវិញឆាប់ៗ');
      if (!ROBOT.test(String(req.get('user-agent') || ''))) pool.query('UPDATE shops SET views = views + 1 WHERE id = $1', [s.id]).catch(() => {});
      const list = (await items(s.id));
      const logo = security.safeUrl(s.logo || ''), cover = security.safeUrl(s.cover || '');
      const url = `${base}/s/${s.slug}`;
      const firstPic = list.map((x) => security.safeUrl(x.pic || '')).find(Boolean);
      const desc = pubCut(s.about, 160) || (list.length + ' មុខ · ' + list.slice(0, 4).map((x) => x.name).join(', '));
      const tel = s.phone ? 'tel:' + s.phone.replace(/^0/, '+855') : '';
      const tg = s.tg ? 'https://t.me/' + s.tg : '';
      const chat = s.public_id ? '/messages.html?chat=' + encodeURIComponent(s.public_id) : '';
      const ask = (it) => tg ? tg : chat ? chat + '&text=' + encodeURIComponent('សួរអំពី៖ ' + it.name) : tel;
      // groups in the order of their first item
      const groups = []; const byCat = new Map();
      list.forEach((it) => { const c = it.cat || ''; if (!byCat.has(c)) { byCat.set(c, []); groups.push(c); } byCat.get(c).push(it); });
      const card = (it) => {
        const p = security.safeUrl(it.pic || ''), pr = money(s, it), link = ask(it);
        return `<div class="it${it.available ? '' : ' off'}" data-n="${pubEsc((it.name + ' ' + (it.about || '') + ' ' + (it.cat || '')).toLowerCase())}">
          <div class="im${p ? '' : ' n'}"${p ? ` style="background-image:url('${pubEsc(p)}')"` : ''}>${p ? '' : '🛍'}${it.available ? '' : '<span class="so">អស់ហើយ</span>'}</div>
          <div class="b"><div class="nm notranslate" translate="no">${pubEsc(it.name)}</div>${it.about ? `<div class="ds">${pubEsc(it.about)}</div>` : ''}
          ${pr ? `<div class="pr">${pubEsc(pr)}</div>` : ''}${it.available && link ? `<a class="ask" href="${pubEsc(link)}">💬 សួរ / កម្មង់</a>` : ''}</div></div>`;
      };
      const secs = groups.map((c, i) => `<div class="sec" id="c${i}">${c ? `<h2>${pubEsc(c)}</h2>` : ''}<div class="grid">${byCat.get(c).map(card).join('')}</div></div>`).join('');
      const cats = groups.filter(Boolean).length > 1 ? `<div class="cats">${groups.map((c, i) => c ? `<a href="#c${i}">${pubEsc(c)}</a>` : '').join('')}</div>` : '';
      const btns = [tel ? `<a href="${pubEsc(tel)}">📞 ${pubEsc(s.phone)}</a>` : '', tg ? `<a href="${pubEsc(tg)}">✈️ Telegram</a>` : '', chat ? `<a href="${pubEsc(chat)}">💬 ឆាត CamFeed</a>` : '', s.map_url ? `<a href="${pubEsc(s.map_url)}">📍 ផែនទី</a>` : ''].filter(Boolean).join('');
      const fixed = (tel || tg || chat) ? `<div class="fb">${tel ? `<a class="g" href="${pubEsc(tel)}">📞 ហៅ</a>` : ''}${tg || chat ? `<a href="${pubEsc(tg || chat)}">💬 កម្មង់</a>` : ''}</div>` : '';
      const body = `<div class="cv"${cover ? ` style="background-image:url('${pubEsc(cover)}')"` : ''}></div>
        <div class="hd">${logo ? `<img class="lg" src="${pubEsc(logo)}" alt="">` : `<div class="lg t">${pubEsc(Array.from(s.name)[0] || '🛍')}</div>`}
        <h1 class="notranslate" translate="no">${pubEsc(s.name)}</h1>${s.about ? `<div class="ab">${pubEsc(s.about)}</div>` : ''}
        ${s.hours ? `<div class="mt">🕒 ${pubEsc(s.hours)}</div>` : ''}${s.address ? `<div class="mt">📍 ${pubEsc(s.address)}</div>` : ''}
        ${btns ? `<div class="cb">${btns}</div>` : ''}</div>
        ${list.length ? `<div class="bar"><input class="q" id="q" placeholder="🔍 ស្វែងរកក្នុងហាងនេះ…">${cats}</div>${secs}` : '<div class="empty">ហាងនេះមិនទាន់មានផលិតផលនៅឡើយទេ</div>'}
        <div class="cta">បង្កើតហាងរបស់អ្នកដោយឥតគិតថ្លៃនៅ <a href="/">CamFeed</a></div>${fixed}
        <script>(function(){var q=document.getElementById('q');if(!q)return;q.addEventListener('input',function(){var v=q.value.trim().toLowerCase();
        document.querySelectorAll('.it').forEach(function(e){e.style.display=!v||e.getAttribute('data-n').indexOf(v)>=0?'':'none'});
        document.querySelectorAll('.sec').forEach(function(s){var any=[].some.call(s.querySelectorAll('.it'),function(e){return e.style.display!=='none'});s.style.display=any?'':'none'});});})();</script>`;
      const meta = `<link rel="canonical" href="${pubEsc(url)}"><meta property="og:url" content="${pubEsc(url)}">`;
      page(200, s.name + ' · CamFeed', desc, cover || logo || firstPic || `${base}/icons/icon-512.png`, body, meta);
    } catch (e) {
      console.error('[shops] page:', e.message);
      page(500, 'CamFeed', 'Error', null, '<div class="empty"><h2>មានបញ្ហា សូមព្យាយាមម្ដងទៀត</h2></div>', '<meta name="robots" content="noindex">');
    }
  });

  return { ensure, pendingCount };
};
