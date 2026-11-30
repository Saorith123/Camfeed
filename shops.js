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
  const MAX_ITEMS = 300, MAX_CATS = 40, MAX_PICS = 3;
  const catList = (v) => { const out = []; (Array.isArray(v) ? v : []).forEach((c) => { const n = line(c, 40); if (n && !out.includes(n) && out.length < MAX_CATS) out.push(n); }); return out; };
  const picList = (v, one) => { const out = []; (Array.isArray(v) ? v : []).concat(one ? [one] : []).forEach((u) => { const x = pic(u); if (x && !out.includes(x) && out.length < MAX_PICS) out.push(x); }); return out; };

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
        await pool.query('DROP INDEX IF EXISTS shops_owner_idx');                                 // 🏬 branches: one person, several shops
        await pool.query('CREATE INDEX IF NOT EXISTS shops_owner2_idx ON shops (LOWER(owner_email), id)');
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
        await pool.query("ALTER TABLE shops ADD COLUMN IF NOT EXISTS cats JSONB NOT NULL DEFAULT '[]'");
        // 🔘 up to 2 buttons under each product picture, chosen by the shop ([] = no buttons: a menu only to look at)
        await pool.query(`ALTER TABLE shops ADD COLUMN IF NOT EXISTS btns JSONB NOT NULL DEFAULT '["order"]'`);
        await pool.query("ALTER TABLE shops ADD COLUMN IF NOT EXISTS fb VARCHAR(60) DEFAULT ''");          // Messenger page / name (m.me/…)        // 📂 the shop's own groups, in order (ម្ហូប, ស្រាបៀរ, គ្រឿងក្លែម…)
        await pool.query("ALTER TABLE shop_items ADD COLUMN IF NOT EXISTS pics JSONB NOT NULL DEFAULT '[]'");   // 🖼 1 to 3 pictures (pic = the first)
        // 💳 branch plans: the first shop is free; more branches = a plan (how many shops, until when), paid by ABA and checked by CamFeed
        await pool.query(`CREATE TABLE IF NOT EXISTS shop_plans (owner_email VARCHAR(255) PRIMARY KEY, branches INTEGER NOT NULL DEFAULT 1, ends_at TIMESTAMPTZ, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query(`CREATE TABLE IF NOT EXISTS shop_plan_requests (id SERIAL PRIMARY KEY, owner_email VARCHAR(255) NOT NULL, branches INTEGER NOT NULL, period VARCHAR(6) NOT NULL,
          usd NUMERIC(10,2) NOT NULL, ref VARCHAR(80) DEFAULT '', receipt TEXT, status VARCHAR(10) NOT NULL DEFAULT 'pending', note TEXT DEFAULT '',
          decided_by VARCHAR(255), decided_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query(`CREATE TABLE IF NOT EXISTS shop_settings (k VARCHAR(40) PRIMARY KEY, v JSONB NOT NULL)`);
        // 👥 helpers: people the owner lets manage products (1 free, more with a plan); 🧾 history: who changed what
        await pool.query(`CREATE TABLE IF NOT EXISTS shop_staff (id SERIAL PRIMARY KEY, owner_email VARCHAR(255) NOT NULL, staff_email VARCHAR(255) NOT NULL,
          shop_ids JSONB NOT NULL DEFAULT '[]', added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE (owner_email, staff_email))`);
        await pool.query('CREATE INDEX IF NOT EXISTS shop_staff_who_idx ON shop_staff (staff_email)');
        await pool.query(`CREATE TABLE IF NOT EXISTS shop_logs (id BIGSERIAL PRIMARY KEY, shop_id INTEGER NOT NULL, actor_email VARCHAR(255) NOT NULL, action VARCHAR(30) NOT NULL,
          detail TEXT DEFAULT '', at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query('CREATE INDEX IF NOT EXISTS shop_logs_shop_idx ON shop_logs (shop_id, id DESC)');
        await pool.query('ALTER TABLE shop_plans ADD COLUMN IF NOT EXISTS staff INTEGER NOT NULL DEFAULT 1');
        await pool.query('ALTER TABLE shop_plan_requests ADD COLUMN IF NOT EXISTS staff INTEGER NOT NULL DEFAULT 1');
      })().catch((e) => { ready = null; throw e; });
    }
    return ready;
  }
  setTimeout(() => ensure().catch((e) => console.error('[shops] setup:', e.message)), 5000);

  // the person's shop: the one asked for (shopId), else the first one (the free one)
  const mine = async (me, id) => {
    const n = parseInt(id, 10);
    if (n > 0) return (await pool.query('SELECT * FROM shops WHERE id = $1 AND LOWER(owner_email) = $2', [n, norm(me)])).rows[0] || null;
    return (await pool.query('SELECT * FROM shops WHERE LOWER(owner_email) = $1 ORDER BY id LIMIT 1', [norm(me)])).rows[0] || null;
  };
  const myShops = async (me) => (await pool.query(`SELECT s.id, s.name, s.slug, s.status, s.views, s.logo, (SELECT COUNT(*) FROM shop_items i WHERE i.shop_id = s.id)::int AS n_items
    FROM shops s WHERE LOWER(s.owner_email) = $1 ORDER BY s.id`, [norm(me)])).rows;
  // 💳 plans
  const DEF_TIERS = [{ from: 2, to: 5, staff: 3, month: 0, year: 0 }, { from: 6, to: 10, staff: 5, month: 0, year: 0 }, { from: 11, to: 50, staff: 10, month: 0, year: 0 }];
  const tierClean = (x) => ({ from: Math.max(2, parseInt(x.from, 10) || 2), to: Math.min(500, parseInt(x.to, 10) || 2), staff: Math.min(200, Math.max(1, parseInt(x.staff, 10) || 1)),
    month: Math.round(Math.max(0, Number(x.month) || 0) * 100) / 100, year: Math.round(Math.max(0, Number(x.year) || 0) * 100) / 100 });
  async function tiers() {
    const r = (await pool.query("SELECT v FROM shop_settings WHERE k = 'tiers'")).rows[0];
    const t = r && Array.isArray(r.v) ? r.v : DEF_TIERS;
    return t.map(tierClean).filter((x) => x.to >= x.from);
  }
  async function planOf(me) {
    const p = (await pool.query('SELECT * FROM shop_plans WHERE owner_email = $1', [norm(me)])).rows[0];
    const active = !!(p && p.ends_at && new Date(p.ends_at) > new Date());
    return { branches: active ? Math.max(1, p.branches) : 1, staff: active ? Math.max(1, p.staff || 1) : 1, ends_at: p ? p.ends_at : null, active, had: p ? p.branches : 1 };
  }
  // 👥 the shops a helper may manage (all the owner's shops, or the ones chosen)
  async function helpShops(me) {
    const r = (await pool.query(`SELECT s.id, s.name, s.slug, s.status, s.views, s.logo, s.owner_email, (SELECT COUNT(*) FROM shop_items i WHERE i.shop_id = s.id)::int AS n_items,
        u.first_name, u.last_name
      FROM shop_staff f JOIN shops s ON LOWER(s.owner_email) = f.owner_email LEFT JOIN users u ON LOWER(u.email) = f.owner_email
      WHERE f.staff_email = $1 AND (jsonb_array_length(f.shop_ids) = 0 OR f.shop_ids @> to_jsonb(s.id)) AND s.status <> 'blocked' ORDER BY s.owner_email, s.id`, [norm(me)])).rows;
    return r.map((x) => ({ id: x.id, name: x.name, slug: x.slug, status: x.status, views: x.views, logo: x.logo, n_items: x.n_items, owner: ((x.first_name || '') + ' ' + (x.last_name || '')).trim() }));
  }
  // the shop I may work on: mine (owner) or one I help with (staff: products and groups only)
  async function access(me, id) {
    const own = await mine(me, id);
    if (own) return { shop: own, role: 'owner' };
    const n = parseInt(id, 10), list = await helpShops(me);
    const h = n > 0 ? list.find((x) => x.id === n) : list[0];
    if (!h) return { shop: null, role: '' };
    return { shop: (await pool.query('SELECT * FROM shops WHERE id = $1', [h.id])).rows[0] || null, role: 'staff' };
  }
  const log = (shopId, who, action, detail) => pool.query('INSERT INTO shop_logs (shop_id, actor_email, action, detail) VALUES ($1, $2, $3, $4)', [shopId, norm(who), action, clip(detail, 300)]).catch(() => {});
  const priceTxt = (it) => [it.price_usd != null ? '$' + Number(it.price_usd) : '', it.price_khr != null ? Number(it.price_khr) + '៛' : ''].filter(Boolean).join(' / ');
  const items = async (shopId) => (await pool.query('SELECT * FROM shop_items WHERE shop_id = $1 ORDER BY pos, id', [shopId])).rows;
  const usd = (v) => { if (v === '' || v == null) return null; const n = Number(String(v).replace(/[,\s$]/g, '')); return Number.isFinite(n) && n >= 0 && n < 1e9 ? Math.round(n * 100) / 100 : undefined; };
  const khr = (v) => { if (v === '' || v == null) return null; const n = Number(String(v).replace(/[,\s៛]/g, '')); return Number.isFinite(n) && n >= 0 && n < 1e12 ? Math.round(n) : undefined; };
  const tgName = (v) => { const s = String(v || '').trim().replace(/^https?:\/\/(www\.)?(t\.me|telegram\.me)\//i, '').replace(/^@/, '').split(/[/?#\s]/)[0]; return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(s) ? s : ''; };
  const BTN_KINDS = ['order', 'call', 'tg', 'chat', 'fb', 'wa', 'map'];
  const fbName = (v) => { const s = String(v || '').trim().replace(/^https?:\/\/(www\.|m\.)?(facebook\.com|fb\.com|m\.me|messenger\.com\/t)\//i, '').replace(/^@/, '').split(/[/?#\s]/)[0]; return /^[A-Za-z0-9.]{3,50}$/.test(s) ? s : ''; };
  const phoneOk = (v) => { const s = String(v || '').replace(/[\s\-()]/g, ''); return /^\+?\d{6,15}$/.test(s) ? s : ''; };
  const mapOk = (v) => { const s = String(v || '').trim(); return /^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|(www\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+)\/?[^\s<>"']{0,400}$/i.test(s) ? s : ''; };

  // ---------------- the owner ----------------
  app.get('/api/shop/mine', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    try {
      await ensure();
      const list = await myShops(me), helping = await helpShops(me);
      const a = list.length || !helping.length ? { shop: await mine(me, req.query.shopId), role: 'owner' } : await access(me, req.query.shopId);
      if (!a.shop && req.query.shopId) { const h = await access(me, req.query.shopId); if (h.shop) Object.assign(a, h); }
      const owner = a.role === 'staff' ? a.shop.owner_email : me;
      const plan = await planOf(owner);
      res.json({ success: true, shop: a.shop, role: a.shop ? a.role : '', items: a.shop ? await items(a.shop.id) : [], shops: a.role === 'staff' ? helping : list, helping, plan, first: list[0] ? list[0].id : null });
    }
    catch (e) { console.error('[shops] mine:', e.message); res.status(500).json({ success: false, error: 'Could not load.' }); }
  });

  app.get('/api/shop/slug-free', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const s = String(req.query.s || '').trim().toLowerCase();
    try {
      await ensure();
      if (!SLUG_RE.test(s) || RESERVED.has(s)) return res.json({ success: true, free: false, bad: true });
      const r = (await pool.query('SELECT id, owner_email FROM shops WHERE slug = $1', [s])).rows[0];
      res.json({ success: true, free: !r || (norm(r.owner_email) === norm(me) && r.id === parseInt(req.query.shopId, 10)) });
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
      const list = await myShops(me);
      const old = b.newBranch ? null : await mine(me, b.shopId);
      const taken = (await pool.query('SELECT id FROM shops WHERE slug = $1', [slug])).rows[0];
      if (taken && (!old || taken.id !== old.id)) return res.status(400).json({ success: false, error: 'slug_taken', msg: 'ឈ្មោះលីងនេះមានគេប្រើហើយ សូមជ្រើសឈ្មោះផ្សេង' });
      let s;
      if (!old) {
        if (list.length) {                                                           // 🏬 another branch: only within the plan
          const plan = await planOf(me);
          if (list.length >= plan.branches) return res.status(402).json({ success: false, error: 'plan', msg: 'គម្រោងឥតគិតថ្លៃ មានបានតែ 1 សាខា។ សូមជ្រើសគម្រោងសាខា ដើម្បីបន្ថែមសាខា។' });
        }
        const st0 = 'pending';                                                       // ✅ every shop and every branch is checked by CamFeed first
        s = (await pool.query(`INSERT INTO shops (owner_email, name, slug, about, logo, cover, phone, tg, address, map_url, hours, currency, status)
          VALUES ($12, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $13) RETURNING *`, [...vals, norm(me), st0])).rows[0];
      } else {
        if (old.status === 'blocked') return res.status(403).json({ success: false, error: 'blocked', msg: 'ហាងនេះត្រូវបានបិទ។ សូមទាក់ទង CamFeed។' });
        s = (await pool.query(`UPDATE shops SET name = $1, slug = $2, about = $3, logo = $4, cover = $5, phone = $6, tg = $7, address = $8, map_url = $9, hours = $10, currency = $11,
          status = CASE WHEN status = 'rejected' THEN 'pending' ELSE status END, updated_at = NOW() WHERE id = $12 RETURNING *`, [...vals, old.id])).rows[0];
      }
      if (b.btns !== undefined || b.fb !== undefined) {   // 🔘 the buttons under the products + Messenger
        const btns = [...new Set((Array.isArray(b.btns) ? b.btns : []).map(String).filter((x) => BTN_KINDS.includes(x)))].slice(0, 2);
        s = (await pool.query('UPDATE shops SET btns = $1, fb = $2 WHERE id = $3 RETURNING *', [JSON.stringify(btns), fbName(b.fb), s.id])).rows[0];
      }
      log(s.id, me, old ? 'shop_edit' : 'shop_new', s.name);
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
      const s = (await access(me, b.shopId)).shop; if (!s) return res.status(400).json({ success: false, error: 'no_shop' });
      if (s.status === 'blocked') return res.status(403).json({ success: false, error: 'blocked' });
      const pics = picList(b.pics, Array.isArray(b.pics) ? null : b.pic);
      let cat = line(b.cat, 40);
      const have = catList(s.cats);
      if (cat && !have.includes(cat)) {                                              // a new group typed while adding a product: it joins the list
        if (have.length >= MAX_CATS) cat = '';
        else { have.push(cat); await pool.query('UPDATE shops SET cats = $1::jsonb WHERE id = $2', [JSON.stringify(have), s.id]); }
      }
      const vals = [cat, name, clip(b.about, 400), pu, pk, pics[0] || null, b.available !== false, JSON.stringify(pics)];
      const id = parseInt(b.itemId, 10);
      let it;
      if (Number.isInteger(id) && id > 0) {
        const before = (await pool.query('SELECT * FROM shop_items WHERE id = $1 AND shop_id = $2', [id, s.id])).rows[0];
        it = (await pool.query('UPDATE shop_items SET cat = $1, name = $2, about = $3, price_usd = $4, price_khr = $5, pic = $6, available = $7, pics = $8::jsonb, updated_at = NOW() WHERE id = $9 AND shop_id = $10 RETURNING *', [...vals, id, s.id])).rows[0];
        if (!it) return res.status(404).json({ success: false });
        if (before) {                                                   // 🧾 only what really changed
          const ch = [];
          if (before.name !== it.name) ch.push('ឈ្មោះ: ' + before.name + ' → ' + it.name);
          if (priceTxt(before) !== priceTxt(it)) ch.push('តម្លៃ: ' + (priceTxt(before) || '—') + ' → ' + (priceTxt(it) || '—'));
          if ((before.cat || '') !== (it.cat || '')) ch.push('ប្រភេទ: ' + (before.cat || '—') + ' → ' + (it.cat || '—'));
          if (before.available !== it.available) ch.push(it.available ? 'មានលក់វិញ' : 'អស់ហើយ');
          if ((before.about || '') !== (it.about || '')) ch.push('ពណ៌នា');
          if (JSON.stringify(before.pics || []) !== JSON.stringify(it.pics || [])) ch.push('រូបភាព');
          if (ch.length) log(s.id, me, 'item_edit', it.name + ' — ' + ch.join(' · '));
        }
      } else {
        const n = (await pool.query('SELECT COUNT(*)::int AS n, COALESCE(MAX(pos), 0)::int AS p FROM shop_items WHERE shop_id = $1', [s.id])).rows[0];
        if (n.n >= MAX_ITEMS) return res.status(400).json({ success: false, error: 'too_many', msg: 'ហាងមួយដាក់ផលិតផលបានច្រើនបំផុត ' + MAX_ITEMS });
        it = (await pool.query('INSERT INTO shop_items (cat, name, about, price_usd, price_khr, pic, available, pics, shop_id, pos) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10) RETURNING *', [...vals, s.id, n.p + 1])).rows[0];
        log(s.id, me, 'item_new', it.name + (priceTxt(it) ? ' · ' + priceTxt(it) : ''));
      }
      await pool.query('UPDATE shops SET updated_at = NOW() WHERE id = $1', [s.id]);
      res.json({ success: true, item: it, cats: have });
    } catch (e) { console.error('[shops] item:', e.message); res.status(500).json({ success: false, error: 'Could not save.' }); }
  });

  app.post('/api/shop/item-delete', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const id = parseInt((req.body || {}).itemId, 10);
    try {
      await ensure(); const s = (await access(me, (req.body || {}).shopId)).shop; if (!s || !(id > 0)) return res.status(400).json({ success: false });
      const gone = (await pool.query('DELETE FROM shop_items WHERE id = $1 AND shop_id = $2 RETURNING name, price_usd, price_khr', [id, s.id])).rows[0];
      if (gone) log(s.id, me, 'item_delete', gone.name + (priceTxt(gone) ? ' · ' + priceTxt(gone) : ''));
      res.json({ success: true });
    } catch (e) { res.status(500).json({ success: false }); }
  });

  app.post('/api/shop/item-order', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const ids = Array.isArray((req.body || {}).ids) ? req.body.ids.slice(0, MAX_ITEMS).map((x) => parseInt(x, 10)).filter((x) => x > 0) : [];
    try {
      await ensure(); const s = (await access(me, (req.body || {}).shopId)).shop; if (!s) return res.status(400).json({ success: false });
      await pool.query('UPDATE shop_items i SET pos = o.n FROM UNNEST($1::int[]) WITH ORDINALITY AS o(id, n) WHERE i.id = o.id AND i.shop_id = $2', [ids, s.id]);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ success: false }); }
  });

  // 📂 the shop's groups: the whole list in order; { from: new } renames move the products too; products of a removed group become "other"
  app.post('/api/shop/cats', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const b = req.body || {}, cats = catList(b.cats);
    try {
      await ensure(); const s = (await access(me, b.shopId)).shop; if (!s) return res.status(400).json({ success: false, error: 'no_shop' });
      const ren = b.renames && typeof b.renames === 'object' ? b.renames : {};
      for (const [from, to] of Object.entries(ren).slice(0, MAX_CATS)) {
        const f = line(from, 60), t = line(to, 40);
        if (f && t && f !== t) await pool.query('UPDATE shop_items SET cat = $1 WHERE shop_id = $2 AND cat = $3', [t, s.id, f]);
      }
      await pool.query("UPDATE shop_items SET cat = '' WHERE shop_id = $1 AND cat <> '' AND NOT (cat = ANY($2::text[]))", [s.id, cats]);
      const r = (await pool.query('UPDATE shops SET cats = $1::jsonb, updated_at = NOW() WHERE id = $2 RETURNING *', [JSON.stringify(cats), s.id])).rows[0];
      {
        const old = catList(s.cats), ch = [];
        Object.entries(ren).forEach(([f, t]) => { if (f !== t) ch.push(f + ' → ' + t); });
        cats.filter((c) => !old.includes(c) && !Object.values(ren).includes(c)).forEach((c) => ch.push('+ ' + c));
        old.filter((c) => !cats.includes(c) && !ren[c]).forEach((c) => ch.push('− ' + c));
        log(s.id, me, 'cats', ch.length ? ch.join(' · ') : 'រៀបលំដាប់');
      }
      res.json({ success: true, shop: r, items: await items(s.id) });
    } catch (e) { console.error('[shops] cats:', e.message); res.status(500).json({ success: false, error: 'Could not save.' }); }
  });

  // 📋 copy products (and their groups) from one of my shops into another (a new branch starts with the same menu)
  app.post('/api/shop/copy', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const b = req.body || {};
    try {
      await ensure();
      const from = await mine(me, b.from), to = await mine(me, b.to);
      if (!from || !to || from.id === to.id) return res.status(400).json({ success: false });
      const ids = Array.isArray(b.itemIds) ? b.itemIds.map((x) => parseInt(x, 10)).filter((x) => x > 0).slice(0, MAX_ITEMS) : null;
      const have = (await pool.query('SELECT COUNT(*)::int AS n, COALESCE(MAX(pos), 0)::int AS p FROM shop_items WHERE shop_id = $1', [to.id])).rows[0];
      const src = (await items(from.id)).filter((it) => !ids || ids.includes(it.id)).slice(0, Math.max(0, MAX_ITEMS - have.n));
      let pos = have.p;
      for (const it of src) {
        pos += 1;
        await pool.query('INSERT INTO shop_items (shop_id, cat, name, about, price_usd, price_khr, pic, pics, available, pos) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)',
          [to.id, it.cat || '', it.name, it.about || '', it.price_usd, it.price_khr, it.pic, JSON.stringify(Array.isArray(it.pics) ? it.pics : []), it.available, pos]);
      }
      const cats = catList([].concat(Array.isArray(to.cats) ? to.cats : [], (Array.isArray(from.cats) ? from.cats : []).filter((c) => src.some((it) => it.cat === c))));
      await pool.query('UPDATE shops SET cats = $1::jsonb, updated_at = NOW() WHERE id = $2', [JSON.stringify(cats), to.id]);
      log(to.id, me, 'copy', src.length + ' ពី «' + from.name + '»');
      res.json({ success: true, copied: src.length });
    } catch (e) { console.error('[shops] copy:', e.message); res.status(500).json({ success: false, error: 'Could not copy.' }); }
  });

  // 🗑 remove a branch (never the first shop)
  app.post('/api/shop/delete', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    try {
      await ensure();
      const list = await myShops(me), s = await mine(me, (req.body || {}).shopId);
      if (!s || !list.length || s.id === list[0].id) return res.status(400).json({ success: false, msg: 'សាខាទី 1 លុបមិនបានទេ' });
      if (s.status === 'blocked') return res.status(403).json({ success: false });
      await pool.query('DELETE FROM shop_items WHERE shop_id = $1', [s.id]);
      await pool.query('DELETE FROM shops WHERE id = $1', [s.id]);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ success: false }); }
  });

  // 👥 helpers (owner only): list, add by CamFeed ID (15 digits) or e-mail, remove. 1 is free; more need a plan
  app.get('/api/shop/staff', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    try {
      await ensure();
      const r = (await pool.query(`SELECT f.id, f.shop_ids, f.added_at, u.first_name, u.last_name, u.public_id, u.profile_pic FROM shop_staff f
        LEFT JOIN users u ON LOWER(u.email) = f.staff_email WHERE f.owner_email = $1 ORDER BY f.id`, [norm(me)])).rows;
      res.json({ success: true, staff: r, limit: (await planOf(me)).staff });
    } catch (e) { res.status(500).json({ success: false }); }
  });
  app.post('/api/shop/staff-add', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const b = req.body || {}, who = String(b.who || '').trim();
    try {
      await ensure();
      const list = await myShops(me); if (!list.length) return res.status(400).json({ success: false });
      const u = /^\d{15}$/.test(who) ? (await pool.query('SELECT email, first_name, last_name FROM users WHERE public_id = $1', [who])).rows[0]
        : /@/.test(who) ? (await pool.query('SELECT email, first_name, last_name FROM users WHERE LOWER(email) = LOWER($1)', [who])).rows[0] : null;
      if (!u) return res.status(404).json({ success: false, msg: 'រកគណនីនេះមិនឃើញ។ សូមដាក់លេខ ID CamFeed 15 ខ្ទង់ (មើលនៅប្រវត្តិរូប ឬ QR របស់គាត់)។' });
      if (norm(u.email) === norm(me)) return res.status(400).json({ success: false, msg: 'នេះជាគណនីរបស់អ្នកផ្ទាល់' });
      const have = (await pool.query('SELECT COUNT(*)::int AS n FROM shop_staff WHERE owner_email = $1', [norm(me)])).rows[0].n;
      const lim = (await planOf(me)).staff;
      if (have >= lim) return res.status(402).json({ success: false, error: 'plan', msg: 'គម្រោងបច្ចុប្បន្នបន្ថែមអ្នកជួយគ្រប់គ្រងបាន ' + lim + ' នាក់។ សូមជ្រើសគម្រោង ដើម្បីបន្ថែមទៀត។' });
      const ids = (Array.isArray(b.shopIds) ? b.shopIds : []).map((x) => parseInt(x, 10)).filter((x) => list.some((s) => s.id === x));
      const r = await pool.query(`INSERT INTO shop_staff (owner_email, staff_email, shop_ids) VALUES ($1, $2, $3::jsonb) ON CONFLICT (owner_email, staff_email) DO UPDATE SET shop_ids = EXCLUDED.shop_ids RETURNING id`,
        [norm(me), norm(u.email), JSON.stringify(ids.length === list.length ? [] : ids)]);
      const nm = ((u.first_name || '') + ' ' + (u.last_name || '')).trim();
      (ids.length ? ids : list.map((s) => s.id)).forEach((sid) => log(sid, me, 'staff_add', nm));
      sendNotice(me, u.email, '🛍 អ្នកត្រូវបានបន្ថែមជាអ្នកជួយគ្រប់គ្រងហាង «' + list[0].name + '»។ បើកនៅ Menu › ប្រព័ន្ធគ្រប់គ្រង។').catch(() => {});
      res.json({ success: true, id: r.rows[0].id });
    } catch (e) { console.error('[shops] staff add:', e.message); res.status(500).json({ success: false, msg: 'បន្ថែមមិនបាន' }); }
  });
  app.post('/api/shop/staff-remove', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const id = parseInt((req.body || {}).staffId, 10);
    try {
      await ensure();
      const r = (await pool.query('DELETE FROM shop_staff WHERE id = $1 AND owner_email = $2 RETURNING staff_email', [id, norm(me)])).rows[0];
      if (r) {
        const u = (await pool.query('SELECT first_name, last_name FROM users WHERE LOWER(email) = $1', [r.staff_email])).rows[0] || {};
        (await myShops(me)).forEach((s) => log(s.id, me, 'staff_remove', ((u.first_name || '') + ' ' + (u.last_name || '')).trim()));
      }
      res.json({ success: true });
    } catch (e) { res.status(500).json({ success: false }); }
  });
  // 🧾 history of one shop (owner only): who added / changed / deleted what, newest first
  app.get('/api/shop/logs', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    try {
      await ensure();
      const s = await mine(me, req.query.shopId); if (!s) return res.status(403).json({ success: false });
      const before = parseInt(req.query.before, 10);
      const r = (await pool.query(`SELECT l.id, l.action, l.detail, l.at, (LOWER(l.actor_email) = LOWER($2)) AS me, u.first_name, u.last_name FROM shop_logs l
        LEFT JOIN users u ON LOWER(u.email) = l.actor_email WHERE l.shop_id = $1 ${before > 0 ? 'AND l.id < ' + before : ''} ORDER BY l.id DESC LIMIT 60`, [s.id, me])).rows;
      res.json({ success: true, logs: r });
    } catch (e) { res.status(500).json({ success: false }); }
  });

  // 💳 branch plans: prices (set by CamFeed), my plan, my requests; ask for a plan with an ABA receipt
  app.get('/api/shop/plans', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    try {
      await ensure();
      const reqs = (await pool.query('SELECT id, branches, period, usd, status, note, created_at FROM shop_plan_requests WHERE owner_email = $1 ORDER BY id DESC LIMIT 10', [norm(me)])).rows;
      res.json({ success: true, tiers: await tiers(), plan: await planOf(me), shops: (await myShops(me)).length, requests: reqs });
    } catch (e) { res.status(500).json({ success: false }); }
  });
  app.post('/api/shop/plan-request', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const b = req.body || {};
    try {
      await ensure();
      const t = (await tiers())[parseInt(b.tier, 10)], period = b.period === 'year' ? 'year' : 'month';
      if (!t) return res.status(400).json({ success: false, msg: 'សូមជ្រើសគម្រោង' });
      const usd = period === 'year' ? t.year : t.month;
      if (!(usd > 0)) return res.status(400).json({ success: false, msg: 'គម្រោងនេះមិនទាន់មានតម្លៃនៅឡើយទេ' });
      const receipt = pic(b.receipt), ref = line(b.ref, 80);
      if (!receipt && !ref) return res.status(400).json({ success: false, msg: 'សូមដាក់រូបវិក្កយបត្រ ឬលេខប្រតិបត្តិការ' });
      const open = (await pool.query("SELECT COUNT(*)::int AS n FROM shop_plan_requests WHERE owner_email = $1 AND status = 'pending'", [norm(me)])).rows[0].n;
      if (open >= 3) return res.status(400).json({ success: false, msg: 'អ្នកមានសំណើកំពុងរង់ចាំហើយ សូមរង់ចាំ CamFeed ពិនិត្យ' });
      const r = (await pool.query('INSERT INTO shop_plan_requests (owner_email, branches, period, usd, ref, receipt, staff) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
        [norm(me), t.to, period, usd, ref, receipt, t.staff])).rows[0];
      res.json({ success: true, id: r.id });
    } catch (e) { console.error('[shops] plan request:', e.message); res.status(500).json({ success: false, msg: 'ផ្ញើមិនបាន' }); }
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
      if (act === 'plans') {                                     // 💳 prices + requests
        const st = ['pending', 'approved', 'rejected'].includes(b.status) ? b.status : 'pending';
        const r = await pool.query(`SELECT q.*, u.first_name, u.last_name, u.public_id, p.branches AS now_branches, p.ends_at AS now_ends FROM shop_plan_requests q
          LEFT JOIN users u ON LOWER(u.email) = q.owner_email LEFT JOIN shop_plans p ON p.owner_email = q.owner_email WHERE q.status = $1 ORDER BY q.id DESC LIMIT 100`, [st]);
        return res.json({ success: true, tiers: await tiers(), requests: r.rows });
      }
      if (act === 'tiers') {
        if (!a.isSuperAdmin) return res.status(403).json({ success: false, error: 'Only a Super Admin can change prices.' });
        const t = (Array.isArray(b.tiers) ? b.tiers : []).slice(0, 10).map(tierClean).filter((x) => x.to >= x.from);
        await pool.query("INSERT INTO shop_settings (k, v) VALUES ('tiers', $1::jsonb) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v", [JSON.stringify(t)]);
        audit(a.adminEmail, 'shop_tiers', '', JSON.stringify(t).slice(0, 400));
        return res.json({ success: true, tiers: t });
      }
      if (act === 'plan_decide') {
        const id = parseInt(b.id, 10), ok = b.ok === true, note = clip(b.note, 300);
        const q = (await pool.query("UPDATE shop_plan_requests SET status = $1, note = $2, decided_by = $3, decided_at = NOW() WHERE id = $4 AND status = 'pending' RETURNING *",
          [ok ? 'approved' : 'rejected', note, a.adminEmail, id])).rows[0];
        if (!q) return res.status(400).json({ success: false, error: 'Already decided.' });
        if (ok) {                                                   // the time is added after what is left (paying early loses nothing)
          await pool.query(`INSERT INTO shop_plans (owner_email, branches, ends_at, staff) VALUES ($1, $2, NOW() + $3::interval, $4)
            ON CONFLICT (owner_email) DO UPDATE SET branches = EXCLUDED.branches, staff = EXCLUDED.staff, updated_at = NOW(),
              ends_at = GREATEST(COALESCE(shop_plans.ends_at, NOW()), NOW()) + $3::interval`, [q.owner_email, q.branches, q.period === 'year' ? '1 year' : '1 month', q.staff || 1]);
        }
        audit(a.adminEmail, ok ? 'shop_plan_ok' : 'shop_plan_no', q.owner_email, q.branches + ' branches / ' + q.period + ' $' + q.usd + (note ? ' · ' + note : ''));
        sendNotice(a.adminEmail, q.owner_email, ok ? '🏬 គម្រោងរបស់អ្នក (រហូតដល់ ' + q.branches + ' សាខា · ' + (q.staff || 1) + ' អ្នកជួយគ្រប់គ្រង · ' + (q.period === 'year' ? '1 ឆ្នាំ' : '1 ខែ') + ') ចាប់ផ្ដើមហើយ។ អរគុណ!'
          : '🏬 CamFeed មិនទាន់អាចបើកគម្រោងសាខាបានទេ' + (note ? '៖ ' + note : '។') + ' សូមទាក់ទង CamFeed។').catch(() => {});
        return res.json({ success: true });
      }
      res.status(400).json({ success: false, error: 'Unknown action.' });
    } catch (e) { console.error('[shops] admin:', e.message); res.status(500).json({ success: false, error: 'Failed.' }); }
  });
  const pendingCount = async () => { try { await ensure(); return Number((await pool.query("SELECT (SELECT COUNT(*) FROM shops WHERE status = 'pending') + (SELECT COUNT(*) FROM shop_plan_requests WHERE status = 'pending') AS n")).rows[0].n) || 0; } catch (e) { return 0; } };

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
.wrap{max-width:720px;margin:0 auto;padding-bottom:24px}.cv{height:170px;background:#cfd9e6 center/cover no-repeat}.cv.none{height:60px;background:linear-gradient(135deg,#1877f2,#42a5f5)}
.hd{background:#fff;padding:0 16px 14px;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.lg{width:96px;height:96px;border-radius:50%;border:4px solid #fff;margin:-48px auto 0;display:block;object-fit:cover;background:#e4e6eb}
.lg.t{display:flex;align-items:center;justify-content:center;font-size:40px;font-weight:900;color:#1877f2}
h1{font-size:22px;margin:8px 0 4px}.ab{white-space:pre-wrap;color:#444;font-size:14.5px;line-height:1.6;margin:6px 0}.mt{color:#65676b;font-size:13.5px;margin:3px 0}
.cb{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:10px}.cb a{text-decoration:none;font-weight:700;font-size:14px;padding:9px 14px;border-radius:20px;background:#e7f3ff;color:#1877f2}
.cb a.p{background:#1877f2;color:#fff}
.bar{position:sticky;top:0;z-index:5;background:#fff;padding:8px 10px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.q{width:100%;border:1px solid #dadde1;border-radius:20px;padding:9px 14px;font-size:15px;font-family:inherit;background:#f0f2f5}
.cats{display:flex;gap:6px;overflow-x:auto;margin-top:8px;scrollbar-width:none;padding-bottom:2px}.cats::-webkit-scrollbar{display:none}.cats button{flex:0 0 auto;border:0;font-family:inherit;color:#050505;background:#f0f2f5;border-radius:18px;padding:7px 14px;font-size:14px;font-weight:700;cursor:pointer}.cats button.on{background:#1877f2;color:#fff}.it{cursor:pointer}.np{position:absolute;right:8px;bottom:8px;background:#050505aa;color:#fff;font-size:11.5px;font-weight:700;padding:2px 7px;border-radius:9px}.ov{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:20;display:none;align-items:flex-end;justify-content:center}.ov.on{display:flex}.sh{position:relative;background:#fff;width:100%;max-width:560px;max-height:92vh;overflow-y:auto;border-radius:18px 18px 0 0;padding-bottom:16px}.gal{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;background:#000}.gal img{flex:0 0 100%;width:100%;aspect-ratio:1;object-fit:contain;scroll-snap-align:center}.dots{text-align:center;color:#65676b;font-size:12px;padding:4px}.sh .in{padding:6px 16px}.sh h3{margin:4px 0;font-size:19px}.sh .pr{color:#e41e3f;font-weight:900;font-size:18px}.sh .ds{white-space:pre-wrap;color:#444;font-size:14.5px;line-height:1.6;margin-top:6px}.sh .x{position:absolute;top:8px;right:8px;border:0;background:#fffd;border-radius:50%;width:36px;height:36px;font-size:16px;z-index:2;cursor:pointer}.sh a.ask{display:block;text-align:center;text-decoration:none;font-weight:800;color:#fff;background:#1877f2;border-radius:12px;padding:12px;margin:12px 16px 0}
.sec{padding:14px 10px 0}.sec h2{font-size:17px;margin:0 4px 8px}.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
@media(min-width:560px){.grid{grid-template-columns:repeat(3,1fr)}}
.it{background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.08);display:flex;flex-direction:column}
.it .im{aspect-ratio:1;background:#e4e6eb center/cover no-repeat;position:relative}.it .im.n{display:flex;align-items:center;justify-content:center;font-size:36px}
.it .b{padding:8px 10px 10px;flex:1;display:flex;flex-direction:column;gap:3px}.it .nm{font-weight:700;font-size:14.5px;line-height:1.35}
.it .ds{color:#65676b;font-size:12.5px;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.it .pr{color:#e41e3f;font-weight:900;font-size:15px;margin-top:auto}.it.off{opacity:.55}.so{position:absolute;left:8px;top:8px;background:#050505cc;color:#fff;font-size:12px;font-weight:700;padding:3px 8px;border-radius:10px}
.it a.ask{display:block;flex:1;min-width:0;text-align:center;text-decoration:none;font-size:13px;font-weight:700;color:#1877f2;background:#e7f3ff;border-radius:8px;padding:6px 2px;margin-top:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bb{display:flex;gap:6px}.sh .bb{margin:12px 16px 0;gap:8px}.sh .bb a.ask{flex:1;margin:0}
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
      {                                                                             // 🏬 a branch past the plan (it ended): paused, nothing is deleted
        const rank = Number((await pool.query('SELECT COUNT(*) AS n FROM shops WHERE LOWER(owner_email) = LOWER($1) AND id < $2', [s.owner_email, s.id])).rows[0].n) + 1;
        if (rank > 1 && rank > (await planOf(s.owner_email)).branches) return notFound('សាខានេះផ្អាកបណ្ដោះអាសន្ន');
      }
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
      // 🔘 the shop's own buttons under each product (at most 2; none = just a menu to look at)
      const wa = s.phone ? 'https://wa.me/' + s.phone.replace(/^\+/, '').replace(/^0/, '855') : '';
      const fbm = s.fb ? 'https://m.me/' + s.fb : '';
      const kinds = Array.isArray(s.btns) ? s.btns : ['order'];
      const BTN = {
        order: (it) => [ask(it), '💬 កម្មង់'], call: () => [tel, '📞 ហៅ'], tg: () => [tg, '✈️ Telegram'], fb: () => [fbm, '💬 Messenger'],
        chat: (it) => [chat ? chat + '&text=' + encodeURIComponent('សួរអំពី៖ ' + it.name) : '', '💬 ឆាត'],
        wa: (it) => [wa ? wa + '?text=' + encodeURIComponent('សួរអំពី៖ ' + it.name) : '', '🟢 WhatsApp'], map: () => [s.map_url || '', '📍 ផែនទី'] };
      const btnsOf = (it) => kinds.map((k) => (BTN[k] ? BTN[k](it) : ['', ''])).filter((x) => x[0]);
      // 📂 groups in the shop's own order (then the ones without a group: "ផ្សេងៗ")
      const order = Array.isArray(s.cats) ? s.cats.map(String) : [];
      const byCat = new Map();
      list.forEach((it) => { const c = order.includes(it.cat) ? it.cat : ''; if (!byCat.has(c)) byCat.set(c, []); byCat.get(c).push(it); });
      const groups = order.filter((c) => byCat.has(c)).concat(byCat.has('') ? [''] : []);
      const picsOf = (it) => { const a = (Array.isArray(it.pics) ? it.pics : []).map((u) => security.safeUrl(String(u || ''))).filter(Boolean); if (!a.length && security.safeUrl(it.pic || '')) a.push(security.safeUrl(it.pic)); return a.slice(0, 3); };
      const data = [];                                   // for the product sheet (pictures, words, the ask link)
      const card = (it) => {
        const ps = picsOf(it), p = ps[0], pr = money(s, it), bs = it.available ? btnsOf(it) : [];
        const i = data.push({ n: it.name, d: it.about || '', p: pr, ps, b: bs, off: !it.available }) - 1;
        return `<div class="it${it.available ? '' : ' off'}" data-i="${i}" data-n="${pubEsc((it.name + ' ' + (it.about || '') + ' ' + (it.cat || '')).toLowerCase())}">
          <div class="im${p ? '' : ' n'}"${p ? ` style="background-image:url('${pubEsc(p)}')"` : ''}>${p ? '' : '🛍'}${it.available ? '' : '<span class="so">អស់ហើយ</span>'}${ps.length > 1 ? `<span class="np">🖼 ${ps.length}</span>` : ''}</div>
          <div class="b"><div class="nm notranslate" translate="no">${pubEsc(it.name)}</div>${it.about ? `<div class="ds">${pubEsc(it.about)}</div>` : ''}
          ${pr ? `<div class="pr">${pubEsc(pr)}</div>` : ''}${bs.length ? `<div class="bb">${bs.map((x) => `<a class="ask" href="${pubEsc(x[0])}">${pubEsc(x[1])}</a>`).join('')}</div>` : ''}</div></div>`;
      };
      const named = groups.filter(Boolean).length;
      const secs = groups.map((c, i) => `<div class="sec" id="c${i}" data-c="${i}">${named ? `<h2>${pubEsc(c || 'ផ្សេងៗ')}</h2>` : ''}<div class="grid">${byCat.get(c).map(card).join('')}</div></div>`).join('');
      const cats = named ? `<div class="cats"><button class="on" data-c="all">ចម្រុះ</button>${groups.map((c, i) => `<button data-c="${i}">${pubEsc(c || 'ផ្សេងៗ')}</button>`).join('')}</div>` : '';
      const btns = [tel ? `<a href="${pubEsc(tel)}">📞 ${pubEsc(s.phone)}</a>` : '', tg ? `<a href="${pubEsc(tg)}">✈️ Telegram</a>` : '', chat ? `<a href="${pubEsc(chat)}">💬 ឆាត CamFeed</a>` : '', s.map_url ? `<a href="${pubEsc(s.map_url)}">📍 ផែនទី</a>` : ''].filter(Boolean).join('');
      const fixed = '';   // no bar at the bottom: a guest's tap there took them away from the menu (call / chat stay at the top and on each product)
      const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, '');
      const body = `<div class="cv${cover ? '' : ' none'}"${cover ? ` style="background-image:url('${pubEsc(cover)}')"` : ''}></div>
        <div class="hd">${logo ? `<img class="lg" src="${pubEsc(logo)}" alt="">` : `<div class="lg t">${pubEsc(Array.from(s.name)[0] || '🛍')}</div>`}
        <h1 class="notranslate" translate="no">${pubEsc(s.name)}</h1>${s.about ? `<div class="ab">${pubEsc(s.about)}</div>` : ''}
        ${s.hours ? `<div class="mt">🕒 ${pubEsc(s.hours)}</div>` : ''}${s.address ? `<div class="mt">📍 ${pubEsc(s.address)}</div>` : ''}
        ${btns ? `<div class="cb">${btns}</div>` : ''}</div>
        ${list.length ? `<div class="bar"><input class="q" id="q" placeholder="🔍 ស្វែងរកក្នុងហាងនេះ…">${cats}</div>${secs}<div class="empty" id="none" style="display:none">រកមិនឃើញទេ</div>` : '<div class="empty">ហាងនេះមិនទាន់មានផលិតផលនៅឡើយទេ</div>'}
        <div class="cta">បង្កើតហាងរបស់អ្នកដោយឥតគិតថ្លៃនៅ <a href="/">CamFeed</a></div>${fixed}
        <div class="ov" id="ov"><div class="sh" id="sh"></div></div>
        <script>(function(){var D=${json},cur='all',q=document.getElementById('q');
        function E(t){return String(t).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
        function show(){var v=q?q.value.trim().toLowerCase():'',n=0;
          document.querySelectorAll('.sec').forEach(function(s){var inC=cur==='all'||s.getAttribute('data-c')===cur,any=0;
            s.querySelectorAll('.it').forEach(function(e){var ok=inC&&(!v||e.getAttribute('data-n').indexOf(v)>=0);e.style.display=ok?'':'none';if(ok)any++;});
            s.style.display=any?'':'none';n+=any;});
          var no=document.getElementById('none');if(no)no.style.display=n?'none':'';}
        if(q)q.addEventListener('input',show);
        document.querySelectorAll('.cats button').forEach(function(b){b.addEventListener('click',function(){cur=b.getAttribute('data-c');
          document.querySelectorAll('.cats button').forEach(function(x){x.classList.toggle('on',x===b)});show();
          var bar=document.querySelector('.bar');if(bar)window.scrollTo({top:bar.offsetTop,behavior:'smooth'});});});
        var ov=document.getElementById('ov'),sh=document.getElementById('sh');
        function close(){ov.classList.remove('on');}
        ov.addEventListener('click',function(e){if(e.target===ov)close();});
        document.querySelectorAll('.it').forEach(function(e){e.addEventListener('click',function(ev){if(ev.target.closest('a'))return;var d=D[+e.getAttribute('data-i')];if(!d)return;
          sh.innerHTML='<button class="x" id="x">✕</button>'+(d.ps.length?'<div class="gal" id="gal">'+d.ps.map(function(u){return '<img src="'+E(u)+'" alt="">'}).join('')+'</div>'+(d.ps.length>1?'<div class="dots" id="dots">1 / '+d.ps.length+'</div>':''):'')+
            '<div class="in"><h3>'+E(d.n)+'</h3>'+(d.p?'<div class="pr">'+E(d.p)+'</div>':'')+(d.off?'<div style="color:#b91c1c;font-weight:700">អស់ហើយ</div>':'')+(d.d?'<div class="ds">'+E(d.d)+'</div>':'')+'</div>'+(d.b&&d.b.length?'<div class="bb">'+d.b.map(function(x){return '<a class="ask" href="'+E(x[0])+'">'+E(x[1])+'</a>'}).join('')+'</div>':'');
          ov.classList.add('on');sh.scrollTop=0;document.getElementById('x').onclick=close;
          var g=document.getElementById('gal'),dt=document.getElementById('dots');if(g&&dt)g.addEventListener('scroll',function(){dt.textContent=(Math.round(g.scrollLeft/g.clientWidth)+1)+' / '+d.ps.length;});});});})();</script>`;
      const meta = `<link rel="canonical" href="${pubEsc(url)}"><meta property="og:url" content="${pubEsc(url)}">`;
      page(200, s.name + ' · CamFeed', desc, cover || logo || firstPic || `${base}/icons/icon-512.png`, body, meta);
    } catch (e) {
      console.error('[shops] page:', e.message);
      page(500, 'CamFeed', 'Error', null, '<div class="empty"><h2>មានបញ្ហា សូមព្យាយាមម្ដងទៀត</h2></div>', '<meta name="robots" content="noindex">');
    }
  });

  return { ensure, pendingCount };
};
