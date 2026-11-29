// 📱 Shop management (stock + money) for shop owners — e.g. a phone shop. Bought separately from the menu (shops.js).
//   💰 2 wallets — 💵 cash and 🏦 bank — each with ៛ and $ kept apart. Every sale / purchase / income / expense moves them by itself.
//   📦 stock: the owner's own groups and brands, models, IMEI per phone (optional), cost price → profit.
//   👥 helpers sign in with their own CamFeed account and can only do what the owner turned on for them.
//   🧾 nothing is ever deleted: a mistake is cancelled with a reason (who, when, why stays in the history).
//   Its own database when BIZ_DATABASE_URL is set (a separate Render database, backed up on its own), else the main one.
module.exports = function installBiz({ app, pool: mainPool, sendNotice, Pool }) {
  const pool = process.env.BIZ_DATABASE_URL && Pool ? new Pool({ connectionString: process.env.BIZ_DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 5 }) : mainPool;
  const norm = (e) => String(e || '').trim().toLowerCase();
  const clip = (s, n) => Array.from(String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, n).join('');
  const PERMS = ['sell', 'buy', 'income', 'expense', 'transfer', 'stock', 'money', 'void'];
  const WALLETS = ['cash', 'bank'], CURS = ['khr', 'usd'];
  const FREE_STAFF = 1, MAX_PRODUCTS = 3000;
  const DEF = { cats: ['ទូរសព្ទ', 'ដុំសាក', 'ខ្សែសាក', 'កាស', 'គ្រឿងបន្លាស់'], brands: ['Apple', 'Samsung', 'OPPO', 'vivo', 'Xiaomi', 'realme', 'Huawei'],
    exp: ['ទិញម្ហូប', 'ទឹក', 'ភ្លើង', 'ថ្លៃឈ្នួល', 'ប្រាក់ខែបុគ្គលិក', 'អ៊ីនធឺណិត', 'ផ្សេងៗ'], inc: ['ជួសជុល', 'សេវាផ្សេងៗ', 'ផ្សេងៗ'] };

  let ready = null;
  function ensure() {
    if (!ready) {
      ready = (async () => {
        await pool.query(`CREATE TABLE IF NOT EXISTS biz (id SERIAL PRIMARY KEY, owner_email VARCHAR(255) NOT NULL UNIQUE, name VARCHAR(80) NOT NULL,
          rate INTEGER NOT NULL DEFAULT 4100, cats JSONB NOT NULL DEFAULT '[]', brands JSONB NOT NULL DEFAULT '[]', exp_cats JSONB NOT NULL DEFAULT '[]', inc_cats JSONB NOT NULL DEFAULT '[]',
          staff_limit INTEGER NOT NULL DEFAULT ${FREE_STAFF}, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query(`CREATE TABLE IF NOT EXISTS biz_members (id SERIAL PRIMARY KEY, biz_id INTEGER NOT NULL, email VARCHAR(255) NOT NULL, name VARCHAR(120) DEFAULT '',
          perms JSONB NOT NULL DEFAULT '[]', added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE (biz_id, email))`);
        await pool.query('CREATE INDEX IF NOT EXISTS biz_members_email_idx ON biz_members (email)');
        await pool.query(`CREATE TABLE IF NOT EXISTS biz_products (id SERIAL PRIMARY KEY, biz_id INTEGER NOT NULL, cat VARCHAR(40) DEFAULT '', brand VARCHAR(40) DEFAULT '',
          model VARCHAR(100) NOT NULL, track_imei BOOLEAN NOT NULL DEFAULT FALSE, qty INTEGER NOT NULL DEFAULT 0, cost NUMERIC(14,2) NOT NULL DEFAULT 0, price NUMERIC(14,2) NOT NULL DEFAULT 0,
          cur VARCHAR(3) NOT NULL DEFAULT 'usd', low INTEGER NOT NULL DEFAULT 0, active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query('CREATE INDEX IF NOT EXISTS biz_products_idx ON biz_products (biz_id, active)');
        await pool.query(`CREATE TABLE IF NOT EXISTS biz_units (id SERIAL PRIMARY KEY, biz_id INTEGER NOT NULL, product_id INTEGER NOT NULL, imei VARCHAR(40) NOT NULL,
          cost NUMERIC(14,2) NOT NULL DEFAULT 0, status VARCHAR(6) NOT NULL DEFAULT 'in', buy_tx INTEGER, sell_tx INTEGER, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query('CREATE INDEX IF NOT EXISTS biz_units_idx ON biz_units (biz_id, imei)');
        await pool.query(`CREATE TABLE IF NOT EXISTS biz_tx (id SERIAL PRIMARY KEY, biz_id INTEGER NOT NULL, kind VARCHAR(10) NOT NULL, wallet VARCHAR(5) NOT NULL, cur VARCHAR(3) NOT NULL,
          amount NUMERIC(14,2) NOT NULL DEFAULT 0, product_id INTEGER, qty INTEGER NOT NULL DEFAULT 0, imeis JSONB NOT NULL DEFAULT '[]', cost_usd NUMERIC(14,2) NOT NULL DEFAULT 0,
          rate INTEGER NOT NULL DEFAULT 4100, cat VARCHAR(40) DEFAULT '', note VARCHAR(300) DEFAULT '', ref INTEGER, actor_email VARCHAR(255) NOT NULL,
          void BOOLEAN NOT NULL DEFAULT FALSE, void_by VARCHAR(255), void_reason VARCHAR(300), void_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query('CREATE INDEX IF NOT EXISTS biz_tx_idx ON biz_tx (biz_id, id DESC)');
        await pool.query(`CREATE TABLE IF NOT EXISTS biz_logs (id BIGSERIAL PRIMARY KEY, biz_id INTEGER NOT NULL, actor_email VARCHAR(255) NOT NULL, action VARCHAR(30) NOT NULL,
          detail VARCHAR(400) DEFAULT '', at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query('CREATE INDEX IF NOT EXISTS biz_logs_idx ON biz_logs (biz_id, id DESC)');
      })().catch((e) => { ready = null; throw e; });
    }
    return ready;
  }
  setTimeout(() => ensure().catch((e) => console.error('[biz] setup:', e.message)), 6000);

  const money = (v) => { const n = Number(String(v == null ? '' : v).replace(/[,\s$៛]/g, '')); return Number.isFinite(n) && n >= 0 && n < 1e12 ? Math.round(n * 100) / 100 : NaN; };
  const list = (v, max, len) => { const out = []; (Array.isArray(v) ? v : []).forEach((x) => { const n = clip(x, len || 40); if (n && !out.includes(n) && out.length < (max || 60)) out.push(n); }); return out; };
  const usdOf = (amount, cur, rate) => (cur === 'usd' ? Number(amount) : Number(amount) / (rate || 4100));
  const fmt = (n, cur) => (cur === 'usd' ? '$' + Number(n).toFixed(2).replace(/\.00$/, '') : Math.round(Number(n)).toLocaleString('en-US') + '៛');
  const log = (bizId, who, action, detail) => pool.query('INSERT INTO biz_logs (biz_id, actor_email, action, detail) VALUES ($1, $2, $3, $4)', [bizId, norm(who), action, clip(detail, 400)]).catch(() => {});

  // who am I here: the owner (everything) or a helper (only what was turned on)
  async function who(me, bizId) {
    const own = (await pool.query('SELECT * FROM biz WHERE owner_email = $1', [norm(me)])).rows[0];
    const n = parseInt(bizId, 10);
    if (own && (!(n > 0) || own.id === n)) return { biz: own, role: 'owner', perms: PERMS.slice() };
    const m = (await pool.query(`SELECT b.*, m.perms AS my_perms FROM biz_members m JOIN biz b ON b.id = m.biz_id WHERE m.email = $1 ${n > 0 ? 'AND b.id = ' + n : ''} ORDER BY m.id LIMIT 1`, [norm(me)])).rows[0];
    if (!m) return { biz: null, role: '', perms: [] };
    const perms = (Array.isArray(m.my_perms) ? m.my_perms : []).filter((p) => PERMS.includes(p));
    delete m.my_perms;
    return { biz: m, role: 'staff', perms };
  }
  const can = (w, p) => w.role === 'owner' || w.perms.includes(p);
  // one guard for every route: signed in, has a shop, has the right
  function route(method, path, perm, fn) {
    app[method](path, async (req, res) => {
      const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
      try {
        await ensure();
        const w = await who(me, (req.body && req.body.bizId) || req.query.bizId);
        if (!w.biz) return res.status(404).json({ success: false, error: 'no_biz' });
        if (perm === 'owner' ? w.role !== 'owner' : perm && !can(w, perm)) return res.status(403).json({ success: false, error: 'perm', msg: 'អ្នកមិនមានសិទ្ធិធ្វើការនេះទេ។ សូមសួរម្ចាស់ហាង។' });
        await fn(req, res, w, me, req.body || {});
      } catch (e) { console.error('[biz]', path, e.message); if (!res.headersSent) res.status(500).json({ success: false, msg: 'មានបញ្ហា សូមព្យាយាមម្ដងទៀត' }); }
    });
  }
  async function balances(bizId) {
    const r = (await pool.query('SELECT wallet, cur, COALESCE(SUM(amount), 0) AS s FROM biz_tx WHERE biz_id = $1 AND NOT void GROUP BY wallet, cur', [bizId])).rows;
    const out = { cash: { khr: 0, usd: 0 }, bank: { khr: 0, usd: 0 } };
    r.forEach((x) => { if (out[x.wallet] && x.cur in out[x.wallet]) out[x.wallet][x.cur] = Number(x.s); });
    return out;
  }
  const wc = (b) => ({ wallet: WALLETS.includes(b.wallet) ? b.wallet : 'cash', cur: CURS.includes(b.cur) ? b.cur : 'khr' });
  async function addTx(w, me, t) {
    return (await pool.query(`INSERT INTO biz_tx (biz_id, kind, wallet, cur, amount, product_id, qty, imeis, cost_usd, rate, cat, note, ref, actor_email)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, $14) RETURNING *`,
      [w.biz.id, t.kind, t.wallet, t.cur, t.amount || 0, t.product_id || null, t.qty || 0, JSON.stringify(t.imeis || []), t.cost_usd || 0, w.biz.rate, clip(t.cat, 40), clip(t.note, 300), t.ref || null, norm(me)])).rows[0];
  }
  async function tellOwner(w, me, text) { if (w.role === 'staff') sendNotice(norm(me), w.biz.owner_email, text).catch(() => {}); }

  // ---------------- start / see ----------------
  app.get('/api/biz/me', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    try {
      await ensure();
      const w = await who(me, req.query.bizId);
      if (!w.biz) return res.json({ success: true, biz: null });
      const b = w.biz;
      const products = (await pool.query('SELECT * FROM biz_products WHERE biz_id = $1 AND active ORDER BY cat, brand, model', [b.id])).rows
        .map((p) => (can(w, 'money') || can(w, 'buy') || can(w, 'stock') ? p : Object.assign({}, p, { cost: null })));   // a seller does not see cost prices
      const today = can(w, 'money') ? await report(b, 'day') : null;
      res.json({ success: true, biz: { id: b.id, name: b.name, rate: b.rate, cats: b.cats, brands: b.brands, exp_cats: b.exp_cats, inc_cats: b.inc_cats, staff_limit: b.staff_limit },
        role: w.role, perms: w.perms, balances: can(w, 'money') ? await balances(b.id) : null, products, today });
    } catch (e) { console.error('[biz] me:', e.message); res.status(500).json({ success: false }); }
  });
  app.post('/api/biz/setup', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const name = clip((req.body || {}).name, 80); if (!name) return res.status(400).json({ success: false, msg: 'សូមដាក់ឈ្មោះហាង' });
    try {
      await ensure();
      const r = (await pool.query(`INSERT INTO biz (owner_email, name, cats, brands, exp_cats, inc_cats) VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb)
        ON CONFLICT (owner_email) DO NOTHING RETURNING id`, [norm(me), name, JSON.stringify(DEF.cats), JSON.stringify(DEF.brands), JSON.stringify(DEF.exp), JSON.stringify(DEF.inc)])).rows[0];
      if (r) log(r.id, me, 'setup', name);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ success: false }); }
  });
  route('post', '/api/biz/settings', 'owner', async (req, res, w, me, b) => {
    const name = clip(b.name, 80) || w.biz.name, rate = Math.min(10000, Math.max(1000, parseInt(b.rate, 10) || w.biz.rate));
    const v = [name, rate, list(b.cats), list(b.brands), list(b.exp_cats), list(b.inc_cats)];
    await pool.query('UPDATE biz SET name = $1, rate = $2, cats = $3::jsonb, brands = $4::jsonb, exp_cats = $5::jsonb, inc_cats = $6::jsonb WHERE id = $7',
      [v[0], v[1], JSON.stringify(v[2]), JSON.stringify(v[3]), JSON.stringify(v[4]), JSON.stringify(v[5]), w.biz.id]);
    if (rate !== w.biz.rate) log(w.biz.id, me, 'rate', w.biz.rate + ' → ' + rate);
    log(w.biz.id, me, 'settings', name);
    res.json({ success: true });
  });

  // ---------------- 📦 products ----------------
  route('post', '/api/biz/product', 'stock', async (req, res, w, me, b) => {
    const model = clip(b.model, 100); if (!model) return res.status(400).json({ success: false, msg: 'សូមដាក់ឈ្មោះ/ម៉ូដែល' });
    const cost = money(b.cost || 0), price = money(b.price || 0); if (isNaN(cost) || isNaN(price)) return res.status(400).json({ success: false, msg: 'តម្លៃមិនត្រឹមត្រូវ' });
    const cur = b.cur === 'khr' ? 'khr' : 'usd', low = Math.max(0, parseInt(b.low, 10) || 0);
    const id = parseInt(b.productId, 10);
    let p;
    if (id > 0) {
      const old = (await pool.query('SELECT * FROM biz_products WHERE id = $1 AND biz_id = $2', [id, w.biz.id])).rows[0]; if (!old) return res.status(404).json({ success: false });
      p = (await pool.query('UPDATE biz_products SET cat = $1, brand = $2, model = $3, cost = $4, price = $5, cur = $6, low = $7, updated_at = NOW() WHERE id = $8 RETURNING *',
        [clip(b.cat, 40), clip(b.brand, 40), model, cost, price, cur, low, id])).rows[0];
      const ch = [];
      if (old.model !== p.model) ch.push(old.model + ' → ' + p.model);
      if (Number(old.price) !== Number(p.price) || old.cur !== p.cur) ch.push('តម្លៃលក់ ' + fmt(old.price, old.cur) + ' → ' + fmt(p.price, p.cur));
      if (Number(old.cost) !== Number(p.cost)) ch.push('តម្លៃដើម ' + fmt(old.cost, old.cur) + ' → ' + fmt(p.cost, p.cur));
      if (ch.length) log(w.biz.id, me, 'product_edit', p.model + ' — ' + ch.join(' · '));
    } else {
      const n = (await pool.query('SELECT COUNT(*)::int AS n FROM biz_products WHERE biz_id = $1 AND active', [w.biz.id])).rows[0].n;
      if (n >= MAX_PRODUCTS) return res.status(400).json({ success: false, msg: 'ទំនិញច្រើនពេក' });
      p = (await pool.query('INSERT INTO biz_products (biz_id, cat, brand, model, track_imei, cost, price, cur, low) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *',
        [w.biz.id, clip(b.cat, 40), clip(b.brand, 40), model, b.track_imei === true, cost, price, cur, low])).rows[0];
      log(w.biz.id, me, 'product_new', [p.cat, p.brand, p.model].filter(Boolean).join(' · ') + ' · ' + fmt(p.price, p.cur));
    }
    res.json({ success: true, product: p });
  });
  route('post', '/api/biz/product-hide', 'stock', async (req, res, w, me, b) => {
    const p = (await pool.query('UPDATE biz_products SET active = FALSE WHERE id = $1 AND biz_id = $2 AND qty = 0 RETURNING model', [parseInt(b.productId, 10), w.biz.id])).rows[0];
    if (!p) return res.status(400).json({ success: false, msg: 'លុបបានតែទំនិញដែលអស់ពីស្តុក (0)' });
    log(w.biz.id, me, 'product_hide', p.model);
    res.json({ success: true });
  });
  route('get', '/api/biz/units', '', async (req, res, w) => {
    const r = (await pool.query("SELECT imei FROM biz_units WHERE biz_id = $1 AND product_id = $2 AND status = 'in' ORDER BY id", [w.biz.id, parseInt(req.query.productId, 10)])).rows;
    res.json({ success: true, imeis: r.map((x) => x.imei) });
  });
  route('get', '/api/biz/find-imei', '', async (req, res, w) => {     // 🔍 where is this phone? (in stock / sold, when, by whom)
    const q = String(req.query.imei || '').replace(/\D/g, '').slice(0, 20);
    if (q.length < 4) return res.json({ success: true, units: [] });
    const r = (await pool.query(`SELECT u.imei, u.status, u.created_at, p.model, p.brand, t.created_at AS sold_at, t.actor_email AS sold_by, t.amount, t.cur
      FROM biz_units u JOIN biz_products p ON p.id = u.product_id LEFT JOIN biz_tx t ON t.id = u.sell_tx WHERE u.biz_id = $1 AND u.imei LIKE $2 ORDER BY u.id DESC LIMIT 20`, [w.biz.id, '%' + q + '%'])).rows;
    res.json({ success: true, units: r });
  });

  // ---------------- 📥 buy into stock ----------------
  route('post', '/api/biz/buy', 'buy', async (req, res, w, me, b) => {
    const p = (await pool.query('SELECT * FROM biz_products WHERE id = $1 AND biz_id = $2 AND active', [parseInt(b.productId, 10), w.biz.id])).rows[0];
    if (!p) return res.status(404).json({ success: false, msg: 'រកទំនិញមិនឃើញ' });
    const cost = money(b.cost); if (isNaN(cost)) return res.status(400).json({ success: false, msg: 'តម្លៃដើមមិនត្រឹមត្រូវ' });
    let imeis = [], qty = parseInt(b.qty, 10) || 0;
    if (p.track_imei) {
      imeis = [...new Set((Array.isArray(b.imeis) ? b.imeis : []).map((x) => String(x).replace(/\D/g, '')).filter((x) => x.length >= 8 && x.length <= 20))].slice(0, 200);
      if (!imeis.length) return res.status(400).json({ success: false, msg: 'សូមដាក់ IMEI (8 ដល់ 20 ខ្ទង់)' });
      const dup = (await pool.query("SELECT imei FROM biz_units WHERE biz_id = $1 AND status = 'in' AND imei = ANY($2::text[])", [w.biz.id, imeis])).rows;
      if (dup.length) return res.status(400).json({ success: false, msg: 'IMEI នេះមាននៅក្នុងស្តុករួចហើយ៖ ' + dup.map((x) => x.imei).join(', ') });
      qty = imeis.length;
    }
    if (!(qty > 0 && qty <= 10000)) return res.status(400).json({ success: false, msg: 'ចំនួនមិនត្រឹមត្រូវ' });
    const { wallet, cur } = wc(b), paid = b.paid !== false;
    const total = paid ? money(b.total != null && b.total !== '' ? b.total : (cur === p.cur ? cost * qty : usdOf(cost * qty, p.cur, w.biz.rate) * (cur === 'usd' ? 1 : w.biz.rate))) : 0;
    if (isNaN(total)) return res.status(400).json({ success: false, msg: 'ចំនួនលុយមិនត្រឹមត្រូវ' });
    const t = await addTx(w, me, { kind: 'buy', wallet, cur, amount: -total, product_id: p.id, qty, imeis, cost_usd: usdOf(cost * qty, p.cur, w.biz.rate), note: (paid ? '' : 'មិនទាន់បង់ · ') + clip(b.note, 250) });
    await pool.query('UPDATE biz_products SET qty = qty + $1, cost = $2, updated_at = NOW() WHERE id = $3', [qty, cost, p.id]);
    for (const im of imeis) await pool.query('INSERT INTO biz_units (biz_id, product_id, imei, cost, buy_tx) VALUES ($1, $2, $3, $4, $5)', [w.biz.id, p.id, im, cost, t.id]);
    tellOwner(w, me, '📥 ទិញចូល ' + qty + ' × ' + p.model + (paid ? ' · ' + fmt(total, cur) : ''));
    res.json({ success: true, tx: t });
  });

  // ---------------- 🛒 sell ----------------
  route('post', '/api/biz/sell', 'sell', async (req, res, w, me, b) => {
    const p = (await pool.query('SELECT * FROM biz_products WHERE id = $1 AND biz_id = $2 AND active', [parseInt(b.productId, 10), w.biz.id])).rows[0];
    if (!p) return res.status(404).json({ success: false, msg: 'រកទំនិញមិនឃើញ' });
    const amount = money(b.amount); if (isNaN(amount) || amount <= 0) return res.status(400).json({ success: false, msg: 'សូមដាក់ចំនួនលុយដែលទទួលបាន' });
    let imeis = [], qty = parseInt(b.qty, 10) || 0, costUsd = 0;
    if (p.track_imei) {
      imeis = [...new Set((Array.isArray(b.imeis) ? b.imeis : []).map((x) => String(x).replace(/\D/g, '')).filter(Boolean))].slice(0, 50);
      if (!imeis.length) return res.status(400).json({ success: false, msg: 'សូមជ្រើស IMEI របស់គ្រឿងដែលលក់' });
      const u = (await pool.query("UPDATE biz_units SET status = 'sold' WHERE biz_id = $1 AND product_id = $2 AND status = 'in' AND imei = ANY($3::text[]) RETURNING id, cost", [w.biz.id, p.id, imeis])).rows;
      if (u.length !== imeis.length) {                                   // somebody sold one of them a second ago: give them back
        if (u.length) await pool.query("UPDATE biz_units SET status = 'in' WHERE id = ANY($1::int[])", [u.map((x) => x.id)]);
        return res.status(400).json({ success: false, msg: 'IMEI ខ្លះមិនមាននៅក្នុងស្តុកទេ (អាចលក់រួចហើយ)' });
      }
      qty = u.length; costUsd = u.reduce((s, x) => s + usdOf(x.cost, p.cur, w.biz.rate), 0);
      const t = await addTx(w, me, { kind: 'sale', ...wc(b), amount, product_id: p.id, qty, imeis, cost_usd: costUsd, note: b.note });
      await pool.query('UPDATE biz_units SET sell_tx = $1 WHERE id = ANY($2::int[])', [t.id, u.map((x) => x.id)]);
      await pool.query('UPDATE biz_products SET qty = qty - $1, updated_at = NOW() WHERE id = $2', [qty, p.id]);
      tellOwner(w, me, '🛒 លក់ ' + p.model + ' · ' + fmt(amount, t.cur));
      return res.json({ success: true, tx: t });
    }
    if (!(qty > 0)) return res.status(400).json({ success: false, msg: 'ចំនួនមិនត្រឹមត្រូវ' });
    const ok = (await pool.query('UPDATE biz_products SET qty = qty - $1, updated_at = NOW() WHERE id = $2 AND qty >= $1 RETURNING qty', [qty, p.id])).rows[0];
    if (!ok) return res.status(400).json({ success: false, msg: 'ស្តុកមិនគ្រប់ទេ (នៅសល់ ' + p.qty + ')' });
    costUsd = usdOf(Number(p.cost) * qty, p.cur, w.biz.rate);
    const t = await addTx(w, me, { kind: 'sale', ...wc(b), amount, product_id: p.id, qty, cost_usd: costUsd, note: b.note });
    tellOwner(w, me, '🛒 លក់ ' + qty + ' × ' + p.model + ' · ' + fmt(amount, t.cur));
    res.json({ success: true, tx: t, left: ok.qty });
  });

  // ---------------- ➕➖ income / expense · 🔁 transfer · ✏️ owner sets the money ----------------
  route('post', '/api/biz/money', '', async (req, res, w, me, b) => {
    const kind = b.kind === 'income' ? 'income' : 'expense';
    if (!can(w, kind)) return res.status(403).json({ success: false, error: 'perm', msg: 'អ្នកមិនមានសិទ្ធិធ្វើការនេះទេ។ សូមសួរម្ចាស់ហាង។' });
    const amount = money(b.amount); if (isNaN(amount) || amount <= 0) return res.status(400).json({ success: false, msg: 'សូមដាក់ចំនួនលុយ' });
    const cat = clip(b.cat, 40); if (!cat) return res.status(400).json({ success: false, msg: 'សូមជ្រើសប្រភេទ' });
    const t = await addTx(w, me, { kind, ...wc(b), amount: kind === 'income' ? amount : -amount, cat, note: b.note });
    tellOwner(w, me, (kind === 'income' ? '➕ ចំណូល ' : '➖ ចំណាយ ') + cat + ' · ' + fmt(amount, t.cur));
    res.json({ success: true, tx: t });
  });
  route('post', '/api/biz/transfer', 'transfer', async (req, res, w, me, b) => {
    const from = WALLETS.includes(b.from) ? b.from : 'cash', to = WALLETS.includes(b.to) ? b.to : 'bank', cur = CURS.includes(b.cur) ? b.cur : 'khr';
    const amount = money(b.amount); if (isNaN(amount) || amount <= 0 || from === to) return res.status(400).json({ success: false, msg: 'ចំនួនលុយមិនត្រឹមត្រូវ' });
    const a = await addTx(w, me, { kind: 'transfer', wallet: from, cur, amount: -amount, note: b.note });
    await addTx(w, me, { kind: 'transfer', wallet: to, cur, amount, note: b.note, ref: a.id });
    await pool.query('UPDATE biz_tx SET ref = id WHERE id = $1', [a.id]);
    res.json({ success: true });
  });
  route('post', '/api/biz/adjust', 'owner', async (req, res, w, me, b) => {     // the owner sets what is really in a wallet (counted by hand); the difference is recorded with the reason
    const { wallet, cur } = wc(b), to = Number(String(b.to).replace(/[,\s$៛]/g, '')), reason = clip(b.reason, 200);
    if (!Number.isFinite(to) || Math.abs(to) > 1e12) return res.status(400).json({ success: false, msg: 'ចំនួនមិនត្រឹមត្រូវ' });
    if (!reason) return res.status(400).json({ success: false, msg: 'សូមដាក់មូលហេតុ' });
    const now = (await balances(w.biz.id))[wallet][cur], diff = Math.round((to - now) * 100) / 100;
    if (!diff) return res.json({ success: true, same: true });
    const t = await addTx(w, me, { kind: 'adjust', wallet, cur, amount: diff, note: reason });
    res.json({ success: true, tx: t });
  });
  // ✖ cancel a record (never deleted): money and stock go back; who, when and why are kept
  route('post', '/api/biz/void', 'void', async (req, res, w, me, b) => {
    const reason = clip(b.reason, 200); if (!reason) return res.status(400).json({ success: false, msg: 'សូមដាក់មូលហេតុ' });
    const t = (await pool.query('SELECT * FROM biz_tx WHERE id = $1 AND biz_id = $2 AND NOT void', [parseInt(b.txId, 10), w.biz.id])).rows[0];
    if (!t) return res.status(400).json({ success: false, msg: 'បានលុបចោលរួចហើយ' });
    if (t.kind === 'buy' && t.product_id) {                                    // stock bought in goes out again (only if it is still there)
      if ((t.imeis || []).length) {
        const n = (await pool.query("SELECT COUNT(*)::int AS n FROM biz_units WHERE buy_tx = $1 AND status = 'in'", [t.id])).rows[0].n;
        if (n !== t.imeis.length) return res.status(400).json({ success: false, msg: 'គ្រឿងខ្លះពីការទិញនេះ លក់ចេញហើយ។ សូមលុបចោលការលក់នោះមុន។' });
        await pool.query("DELETE FROM biz_units WHERE buy_tx = $1 AND status = 'in'", [t.id]);
      }
      const ok = (await pool.query('UPDATE biz_products SET qty = qty - $1 WHERE id = $2 AND qty >= $1 RETURNING id', [t.qty, t.product_id])).rows[0];
      if (!ok) return res.status(400).json({ success: false, msg: 'ស្តុកមិនគ្រប់ ដើម្បីលុបចោលការទិញនេះទេ' });
    }
    if (t.kind === 'sale' && t.product_id) {                                   // what was sold comes back into stock
      await pool.query('UPDATE biz_products SET qty = qty + $1 WHERE id = $2', [t.qty, t.product_id]);
      await pool.query("UPDATE biz_units SET status = 'in', sell_tx = NULL WHERE sell_tx = $1", [t.id]);
    }
    await pool.query('UPDATE biz_tx SET void = TRUE, void_by = $1, void_reason = $2, void_at = NOW() WHERE biz_id = $3 AND (id = $4 OR (ref IS NOT NULL AND ref = $5))', [norm(me), reason, w.biz.id, t.id, t.ref || -1]);
    tellOwner(w, me, '✖ បានលុបចោលកំណត់ត្រា #' + t.id + ' · ' + fmt(Math.abs(t.amount), t.cur) + ' · ' + reason);
    res.json({ success: true });
  });

  // ---------------- 🧾 history · 📊 report ----------------
  route('get', '/api/biz/tx', '', async (req, res, w, me) => {
    const before = parseInt(req.query.before, 10), mineOnly = !can(w, 'money');           // a helper without "money" sees only their own records
    const r = (await pool.query(`SELECT t.*, p.model, p.brand FROM biz_tx t LEFT JOIN biz_products p ON p.id = t.product_id
      WHERE t.biz_id = $1 ${before > 0 ? 'AND t.id < ' + before : ''} ${mineOnly ? 'AND t.actor_email = $2' : 'AND $2::text IS NOT NULL'} ORDER BY t.id DESC LIMIT 50`, [w.biz.id, norm(me)])).rows;
    res.json({ success: true, tx: r, names: await names(r.map((x) => x.actor_email).concat(r.map((x) => x.void_by)).filter(Boolean)) });
  });
  route('get', '/api/biz/logs', 'owner', async (req, res, w) => {
    const r = (await pool.query('SELECT * FROM biz_logs WHERE biz_id = $1 ORDER BY id DESC LIMIT 100', [w.biz.id])).rows;
    res.json({ success: true, logs: r, names: await names(r.map((x) => x.actor_email)) });
  });
  async function names(emails) {                                       // e-mail → the person's name (from the main database)
    const u = [...new Set(emails.map(norm))]; if (!u.length) return {};
    const r = (await mainPool.query('SELECT LOWER(email) AS e, first_name, last_name FROM users WHERE LOWER(email) = ANY($1::text[])', [u]).catch(() => ({ rows: [] }))).rows;
    const o = {}; r.forEach((x) => { o[x.e] = ((x.first_name || '') + ' ' + (x.last_name || '')).trim(); }); return o;
  }
  async function report(b, span, from, to) {
    const where = span === 'day' ? "created_at >= date_trunc('day', NOW() AT TIME ZONE 'Asia/Phnom_Penh') AT TIME ZONE 'Asia/Phnom_Penh'"
      : span === 'month' ? "created_at >= date_trunc('month', NOW() AT TIME ZONE 'Asia/Phnom_Penh') AT TIME ZONE 'Asia/Phnom_Penh'"
      : "created_at >= $2::date AND created_at < ($3::date + 1)";
    const params = span === 'range' ? [b.id, from, to] : [b.id];
    const r = (await pool.query(`SELECT kind, cur, COALESCE(SUM(amount), 0) AS s, COALESCE(SUM(amount / CASE WHEN cur = 'usd' THEN 1 ELSE rate END), 0) AS s_usd,
      COALESCE(SUM(cost_usd), 0) AS cost_usd, COALESCE(SUM(qty), 0) AS qty, COUNT(*) AS n FROM biz_tx WHERE biz_id = $1 AND NOT void AND ${where} GROUP BY kind, cur`, params)).rows;
    const out = { sale: { khr: 0, usd: 0, n: 0, qty: 0 }, income: { khr: 0, usd: 0 }, expense: { khr: 0, usd: 0 }, buy: { khr: 0, usd: 0 }, profit_usd: 0, sales_usd: 0, cost_usd: 0, inc_usd: 0, exp_usd: 0 };
    r.forEach((x) => {
      const k = x.kind; if (!out[k] || !(x.cur in out[k])) return;
      out[k][x.cur] = Math.abs(Number(x.s));
      if (k === 'sale') { out.sale.n += Number(x.n); out.sale.qty += Number(x.qty); out.sales_usd += Number(x.s_usd); out.cost_usd += Number(x.cost_usd); }
      if (k === 'income') out.inc_usd += Number(x.s_usd);
      if (k === 'expense') out.exp_usd += Math.abs(Number(x.s_usd));
    });
    out.gross_usd = Math.round((out.sales_usd - out.cost_usd) * 100) / 100;                  // profit from goods sold
    out.profit_usd = Math.round((out.gross_usd + out.inc_usd - out.exp_usd) * 100) / 100;     // after other income and expenses
    if (span !== 'day') {
      out.top = (await pool.query(`SELECT p.model, SUM(t.qty)::int AS qty FROM biz_tx t JOIN biz_products p ON p.id = t.product_id WHERE t.biz_id = $1 AND t.kind = 'sale' AND NOT t.void AND ${where.replace(/created_at/g, 't.created_at')}
        GROUP BY p.model ORDER BY qty DESC LIMIT 10`, params)).rows;
      out.exp_by = (await pool.query(`SELECT cat, cur, SUM(-amount) AS s FROM biz_tx WHERE biz_id = $1 AND kind = 'expense' AND NOT void AND ${where} GROUP BY cat, cur ORDER BY s DESC`, params)).rows;
    }
    return out;
  }
  route('get', '/api/biz/report', 'money', async (req, res, w) => {
    const span = ['day', 'month', 'range'].includes(req.query.span) ? req.query.span : 'month';
    const d = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) ? x : null);
    if (span === 'range' && !(d(req.query.from) && d(req.query.to))) return res.status(400).json({ success: false });
    const low = (await pool.query('SELECT model, qty, low FROM biz_products WHERE biz_id = $1 AND active AND low > 0 AND qty <= low ORDER BY qty LIMIT 30', [w.biz.id])).rows;
    res.json({ success: true, report: await report(w.biz, span, d(req.query.from), d(req.query.to)), low, balances: await balances(w.biz.id) });
  });

  // ---------------- 👥 helpers and what each may do (owner) ----------------
  route('get', '/api/biz/members', 'owner', async (req, res, w) => {
    const r = (await pool.query('SELECT id, email, name, perms, added_at FROM biz_members WHERE biz_id = $1 ORDER BY id', [w.biz.id])).rows;
    const pub = (await mainPool.query('SELECT LOWER(email) AS e, public_id FROM users WHERE LOWER(email) = ANY($1::text[])', [r.map((x) => x.email)]).catch(() => ({ rows: [] }))).rows;
    r.forEach((x) => { const p = pub.find((y) => y.e === x.email); x.public_id = p ? p.public_id : ''; delete x.email; });
    res.json({ success: true, members: r, limit: w.biz.staff_limit, perms: PERMS });
  });
  route('post', '/api/biz/member-add', 'owner', async (req, res, w, me, b) => {
    const whoIs = String(b.who || '').trim();
    const u = /^\d{15}$/.test(whoIs) ? (await mainPool.query('SELECT email, first_name, last_name FROM users WHERE public_id = $1', [whoIs])).rows[0]
      : /@/.test(whoIs) ? (await mainPool.query('SELECT email, first_name, last_name FROM users WHERE LOWER(email) = LOWER($1)', [whoIs])).rows[0] : null;
    if (!u) return res.status(404).json({ success: false, msg: 'រកគណនីនេះមិនឃើញ។ សូមដាក់លេខ ID CamFeed 15 ខ្ទង់។' });
    if (norm(u.email) === norm(me)) return res.status(400).json({ success: false, msg: 'នេះជាគណនីរបស់អ្នកផ្ទាល់' });
    const n = (await pool.query('SELECT COUNT(*)::int AS n FROM biz_members WHERE biz_id = $1', [w.biz.id])).rows[0].n;
    if (n >= w.biz.staff_limit) return res.status(402).json({ success: false, error: 'plan', msg: 'អ្នកបន្ថែមបុគ្គលិកបាន ' + w.biz.staff_limit + ' នាក់។ បើចង់បានច្រើនជាងនេះ សូមទាក់ទង CamFeed។' });
    const perms = (Array.isArray(b.perms) ? b.perms : ['sell']).filter((p) => PERMS.includes(p));
    const nm = ((u.first_name || '') + ' ' + (u.last_name || '')).trim();
    await pool.query('INSERT INTO biz_members (biz_id, email, name, perms) VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT (biz_id, email) DO UPDATE SET perms = EXCLUDED.perms', [w.biz.id, norm(u.email), nm, JSON.stringify(perms)]);
    log(w.biz.id, me, 'member_add', nm + ' · ' + perms.join(', '));
    sendNotice(norm(me), u.email, '📱 អ្នកត្រូវបានបន្ថែមជាបុគ្គលិកក្នុងប្រព័ន្ធគ្រប់គ្រងហាង «' + w.biz.name + '»។ បើកនៅ Menu › ប្រព័ន្ធគ្រប់គ្រង។').catch(() => {});
    res.json({ success: true });
  });
  route('post', '/api/biz/member-perms', 'owner', async (req, res, w, me, b) => {
    const perms = (Array.isArray(b.perms) ? b.perms : []).filter((p) => PERMS.includes(p));
    const m = (await pool.query('UPDATE biz_members SET perms = $1::jsonb WHERE id = $2 AND biz_id = $3 RETURNING name', [JSON.stringify(perms), parseInt(b.memberId, 10), w.biz.id])).rows[0];
    if (m) log(w.biz.id, me, 'member_perms', m.name + ' · ' + (perms.join(', ') || '—'));
    res.json({ success: true });
  });
  route('post', '/api/biz/member-remove', 'owner', async (req, res, w, me, b) => {
    const m = (await pool.query('DELETE FROM biz_members WHERE id = $1 AND biz_id = $2 RETURNING name', [parseInt(b.memberId, 10), w.biz.id])).rows[0];
    if (m) log(w.biz.id, me, 'member_remove', m.name);
    res.json({ success: true });
  });

  return { ensure };
};
