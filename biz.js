// 📱 Shop management (stock + money) for shop owners — e.g. a phone shop. Bought separately from the menu (shops.js).
//   💰 2 wallets — 💵 cash and 🏦 bank — each with ៛ and $ kept apart. Every sale / purchase / income / expense moves them by itself.
//   📦 stock: the owner's own groups and brands, models, IMEI per phone (optional), cost price → profit.
//   👥 helpers sign in with their own CamFeed account and can only do what the owner turned on for them.
//   🧾 nothing is ever deleted: a mistake is cancelled with a reason (who, when, why stays in the history).
//   Its own database when BIZ_DATABASE_URL is set (a separate Render database, backed up on its own), else the main one.
module.exports = function installBiz({ app, pool: mainPool, sendNotice, Pool, adminGate, audit }) {
  const pool = process.env.BIZ_DATABASE_URL && Pool ? new Pool({ connectionString: process.env.BIZ_DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 5 }) : mainPool;
  const norm = (e) => String(e || '').trim().toLowerCase();
  const clip = (s, n) => Array.from(String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, n).join('');
  const PERMS = ['sell', 'buy', 'income', 'expense', 'transfer', 'stock', 'money', 'void', 'pawn', 'repair', 'tech', 'cost'];   // 👁 cost: may see the cost prices (off for new staff)
  const WALLETS = ['cash', 'bank'], CURS = ['khr', 'usd'];
  const FREE_STAFF = 1, MAX_PRODUCTS = 3000;
  const DEF = { cats: ['ទូរសព្ទ', 'ដុំសាក', 'ខ្សែសាក', 'កាស', 'គ្រឿងបន្លាស់'], brands: ['Apple', 'Samsung', 'OPPO', 'vivo', 'Xiaomi', 'realme', 'Huawei'],
    exp: ['ទិញម្ហូប', 'ទឹក', 'ភ្លើង', 'ថ្លៃឈ្នួល', 'ប្រាក់ខែបុគ្គលិក', 'អ៊ីនធឺណិត', 'ផ្សេងៗ'], inc: ['ជួសជុល', 'សេវាផ្សេងៗ', 'ផ្សេងៗ'] };

  const KIND_DEF = {
    general: { cats: ['ទំនិញទូទៅ', 'ភេសជ្ជៈ', 'អាហារ', 'គ្រឿងប្រើប្រាស់', 'ផ្សេងៗ'], brands: [], features: { imei: false, repair: false, pawn: false } },
    phone: { cats: DEF.cats, brands: DEF.brands, features: { imei: true, repair: true, pawn: false } } };
  const feats = (b) => Object.assign({ imei: true, repair: true, pawn: !!(b.pawn && b.pawn.on) }, b.features || {});   // shops made before 🧩 parts keep what they had
  // 💳 the plan: trial days, price a month / a year, staff included. Everything 0 = free (nothing is checked)
  const PLAN_DEF = { trial: 30, month: 0, year: 0, staff: 3 };
  async function planCfg() { const r = (await pool.query("SELECT v FROM biz_cfg WHERE k = 'plan'")).rows[0]; return Object.assign({}, PLAN_DEF, r ? r.v : {}); }
  async function planOf(b0) {
    const b = b0.main || b0;                                   // 🏬 a branch follows the main shop's plan
    const c = await planCfg(), free = !(c.month > 0 || c.year > 0);
    const trialEnds = new Date(new Date(b.created_at).getTime() + c.trial * 864e5);
    const ends = b.plan_ends && new Date(b.plan_ends) > trialEnds ? new Date(b.plan_ends) : trialEnds;
    return { free, active: free || ends > new Date(), ends: free ? null : ends, paid: !!b.plan_ends && new Date(b.plan_ends) > new Date(), trial: !b.plan_ends || new Date(b.plan_ends) <= trialEnds, cfg: c };
  }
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
        await pool.query("ALTER TABLE biz_products ADD COLUMN IF NOT EXISTS barcode VARCHAR(40) NOT NULL DEFAULT ''");   // 🏷 optional (goods with a barcode)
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
        // 💸 pawn (the owner turns it on and sets the rules) · 🛠 repairs (customers' phones, and our own before they go on sale)
        await pool.query("ALTER TABLE biz ADD COLUMN IF NOT EXISTS pawn JSONB NOT NULL DEFAULT '{}'");
        await pool.query("ALTER TABLE biz ADD COLUMN IF NOT EXISTS repair_types JSONB NOT NULL DEFAULT '[]'");
        await pool.query(`CREATE TABLE IF NOT EXISTS biz_pawns (id SERIAL PRIMARY KEY, biz_id INTEGER NOT NULL, cust_name VARCHAR(80) DEFAULT '', cust_phone VARCHAR(30) DEFAULT '',
          model VARCHAR(100) NOT NULL, color VARCHAR(40) DEFAULT '', imei VARCHAR(40) DEFAULT '', note VARCHAR(300) DEFAULT '', principal NUMERIC(14,2) NOT NULL, cur VARCHAR(3) NOT NULL,
          rate NUMERIC(14,2) NOT NULL, min_days INTEGER NOT NULL DEFAULT 3, start_day DATE NOT NULL, due_day DATE NOT NULL, interest_paid NUMERIC(14,2) NOT NULL DEFAULT 0,
          status VARCHAR(8) NOT NULL DEFAULT 'open', out_tx INTEGER, created_by VARCHAR(255) NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          closed_by VARCHAR(255), closed_at TIMESTAMPTZ)`);
        await pool.query('CREATE INDEX IF NOT EXISTS biz_pawns_idx ON biz_pawns (biz_id, status, due_day)');
        await pool.query(`CREATE TABLE IF NOT EXISTS biz_pawn_pay (id SERIAL PRIMARY KEY, pawn_id INTEGER NOT NULL, biz_id INTEGER NOT NULL, kind VARCHAR(8) NOT NULL, amount NUMERIC(14,2) NOT NULL,
          days_added INTEGER NOT NULL DEFAULT 0, due_after DATE, tx_id INTEGER, actor_email VARCHAR(255) NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query('CREATE INDEX IF NOT EXISTS biz_pawn_pay_idx ON biz_pawn_pay (pawn_id)');
        await pool.query(`CREATE TABLE IF NOT EXISTS biz_repairs (id SERIAL PRIMARY KEY, biz_id INTEGER NOT NULL, kind VARCHAR(8) NOT NULL DEFAULT 'customer', cust_name VARCHAR(80) DEFAULT '',
          cust_phone VARCHAR(30) DEFAULT '', model VARCHAR(100) NOT NULL, imei VARCHAR(40) DEFAULT '', problem VARCHAR(300) DEFAULT '', price NUMERIC(14,2) NOT NULL DEFAULT 0, cur VARCHAR(3) NOT NULL DEFAULT 'khr',
          deposit NUMERIC(14,2) NOT NULL DEFAULT 0, paid NUMERIC(14,2) NOT NULL DEFAULT 0, status VARCHAR(10) NOT NULL DEFAULT 'waiting', tech_email VARCHAR(255), from_pawn INTEGER, cost NUMERIC(14,2) NOT NULL DEFAULT 0,
          note VARCHAR(300) DEFAULT '', created_by VARCHAR(255) NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), started_at TIMESTAMPTZ, done_at TIMESTAMPTZ, done_by VARCHAR(255),
          picked_at TIMESTAMPTZ, picked_by VARCHAR(255))`);
        // 🛠 what was repaired and what each repair cost ([{ what, amount, at, by, wallet }]); base_cost = the phone's cost before any repair
        await pool.query("ALTER TABLE biz_repairs ADD COLUMN IF NOT EXISTS works JSONB NOT NULL DEFAULT '[]'");
        await pool.query('ALTER TABLE biz_repairs ADD COLUMN IF NOT EXISTS base_cost NUMERIC(14,2)');
        // 👥 the technicians this phone is offered to ([] = any technician); the first who takes it becomes tech_email
        await pool.query("ALTER TABLE biz_repairs ADD COLUMN IF NOT EXISTS techs JSONB NOT NULL DEFAULT '[]'");
        await pool.query('ALTER TABLE biz_repairs ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ');   // ✖ when it was cancelled (it stays in the list, struck through, for 3 days)
        await pool.query('ALTER TABLE biz_repairs ADD COLUMN IF NOT EXISTS product_id INTEGER');
        // 👷 the technician's share of a customer repair (worked out when it is finished) and whether it was paid to them
        await pool.query('ALTER TABLE biz_repairs ADD COLUMN IF NOT EXISTS tech_fee NUMERIC(14,2) NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE biz_repairs ADD COLUMN IF NOT EXISTS tech_paid BOOLEAN NOT NULL DEFAULT FALSE');
        await pool.query("ALTER TABLE biz_members ADD COLUMN IF NOT EXISTS pay JSONB NOT NULL DEFAULT '{}'");
        // 💸 the discount given on a sale / a redeem / a repair (kept to be seen) · the most a helper may give (% , 0 = no limit)
        await pool.query('ALTER TABLE biz_tx ADD COLUMN IF NOT EXISTS discount NUMERIC(14,2) NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE biz ADD COLUMN IF NOT EXISTS disc_pct INTEGER NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE biz ADD COLUMN IF NOT EXISTS big_usd INTEGER NOT NULL DEFAULT 1000');   // 💵 ask "really dollars?" from this amount ($)
        // 💰 sales commission for the staff: the shop's switches { on, pawnSale, pawnRule, intPct, cats: { group: rule } } · a rule per goods { kind: fix|pct_price|pct_profit, v, cur }
        await pool.query("ALTER TABLE biz ADD COLUMN IF NOT EXISTS comm JSONB NOT NULL DEFAULT '{}'");
        await pool.query('ALTER TABLE biz_products ADD COLUMN IF NOT EXISTS comm JSONB');
        await pool.query('ALTER TABLE biz_units ADD COLUMN IF NOT EXISTS from_pawn INTEGER');          // a phone that came from a pawn nobody redeemed
        await pool.query(`CREATE TABLE IF NOT EXISTS biz_comm (id SERIAL PRIMARY KEY, biz_id INTEGER NOT NULL, email VARCHAR(255) NOT NULL, kind VARCHAR(12) NOT NULL,
          tx_id INTEGER, pawn_id INTEGER, amount NUMERIC(14,2) NOT NULL, cur VARCHAR(3) NOT NULL, note VARCHAR(200) DEFAULT '', void BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query('CREATE INDEX IF NOT EXISTS biz_comm_idx ON biz_comm (biz_id, email, created_at)');
        await pool.query('CREATE INDEX IF NOT EXISTS biz_comm_tx_idx ON biz_comm (tx_id)');
        // 🔐 a helper's "cancel this record": it waits for the owner (money and stock do not move until the owner says yes)
        await pool.query(`CREATE TABLE IF NOT EXISTS biz_void_requests (id SERIAL PRIMARY KEY, biz_id INTEGER NOT NULL, tx_id INTEGER NOT NULL, reason VARCHAR(200) NOT NULL,
          by_email VARCHAR(255) NOT NULL, status VARCHAR(10) NOT NULL DEFAULT 'pending', decided_by VARCHAR(255), decided_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query('CREATE INDEX IF NOT EXISTS biz_void_req_idx ON biz_void_requests (biz_id, status)');   // { pct, salary, cur } — both optional
        await pool.query('CREATE INDEX IF NOT EXISTS biz_repairs_idx ON biz_repairs (biz_id, status)');
        // 🧩 what kind of shop + which parts are on · 💳 one plan for the whole system (price set by CamFeed; 0 = free for now)
        await pool.query("ALTER TABLE biz ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'phone'");
        await pool.query(`ALTER TABLE biz ADD COLUMN IF NOT EXISTS features JSONB NOT NULL DEFAULT '{"imei": true, "repair": true}'`);
        await pool.query('ALTER TABLE biz ADD COLUMN IF NOT EXISTS plan_ends TIMESTAMPTZ');
        // ✅ every new shop is checked by CamFeed before it can be used (shops made before this stay open)
        await pool.query("ALTER TABLE biz ADD COLUMN IF NOT EXISTS status VARCHAR(10) NOT NULL DEFAULT 'approved'");
        await pool.query("ALTER TABLE biz ADD COLUMN IF NOT EXISTS status_note VARCHAR(300) DEFAULT ''");
        // 🏬 branches: one owner, several shops (each with its own stock, money, pawns, repairs, staff). The first one is the main shop.
        await pool.query('ALTER TABLE biz DROP CONSTRAINT IF EXISTS biz_owner_email_key');
        await pool.query('CREATE INDEX IF NOT EXISTS biz_owner_idx ON biz (owner_email)');
        await pool.query('ALTER TABLE biz ADD COLUMN IF NOT EXISTS parent_id INTEGER');                       // null = the main shop
        await pool.query('ALTER TABLE biz ADD COLUMN IF NOT EXISTS branches INTEGER NOT NULL DEFAULT 1');      // (main shop) shops allowed while branches_ends is ahead
        await pool.query('ALTER TABLE biz ADD COLUMN IF NOT EXISTS branches_ends TIMESTAMPTZ');
        await pool.query(`CREATE TABLE IF NOT EXISTS biz_cfg (k VARCHAR(40) PRIMARY KEY, v JSONB NOT NULL)`);
        await pool.query(`CREATE TABLE IF NOT EXISTS biz_plan_requests (id SERIAL PRIMARY KEY, biz_id INTEGER NOT NULL, owner_email VARCHAR(255) NOT NULL, period VARCHAR(6) NOT NULL, usd NUMERIC(10,2) NOT NULL,
          staff INTEGER NOT NULL DEFAULT 1, ref VARCHAR(80) DEFAULT '', receipt TEXT, status VARCHAR(10) NOT NULL DEFAULT 'pending', note VARCHAR(300) DEFAULT '',
          decided_by VARCHAR(255), decided_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query("ALTER TABLE biz_plan_requests ADD COLUMN IF NOT EXISTS kind VARCHAR(8) NOT NULL DEFAULT 'plan'");   // 'plan' / 'branch'
        await pool.query('ALTER TABLE biz_plan_requests ADD COLUMN IF NOT EXISTS branches INTEGER NOT NULL DEFAULT 0');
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

  // 🏬 branch prices (separate from the menu's): [{ from, to, month, year }] — "from 2 to 5 shops: $X a month"
  async function branchTiers() { const r = (await pool.query("SELECT v FROM biz_cfg WHERE k = 'branch_tiers'")).rows[0]; return r && Array.isArray(r.v) ? r.v : []; }
  // 👥 how many helpers a shop / branch may have now: the most of — its own number (🎁 by CamFeed), the free shop's number,
  //    and the staff of the branch package the owner has paid (every shop and branch of that owner gets it)
  async function staffLimit(b) {
    const main = b.main || b, c = await planCfg();
    let n = Math.max(Number(b.staff_limit) || 1, Number(c.staff) || 1);
    if (main.branches_ends && new Date(main.branches_ends) > new Date()) {
      const tiers = await branchTiers(), k = Number(main.branches) || 1;
      const t = tiers.find((x) => k >= Number(x.from) && k <= Number(x.to)) || tiers.filter((x) => Number(x.to) <= k).pop();
      if (t && Number(t.staff) > 0) n = Math.max(n, Number(t.staff));
    }
    return n;
  }
  const allowOf = (m) => (m.branches_ends && new Date(m.branches_ends) > new Date() ? Math.max(1, m.branches || 1) : 1);   // the main shop counts as 1
  const ownedSql = 'SELECT * FROM biz WHERE owner_email = $1 ORDER BY (parent_id IS NOT NULL), id';
  // the main shop of a branch, its real status, and "paused" (a branch beyond what the plan allows: it can be seen, not written)
  async function attach(b, owns) {
    if (!b.parent_id) b.main = b;
    else b.main = (owns || []).find((x) => x.id === b.parent_id) || (await pool.query('SELECT * FROM biz WHERE id = $1', [b.parent_id])).rows[0] || b;
    b.eff_status = (b.main !== b && (b.main.status || 'approved') !== 'approved') ? b.main.status : (b.status || 'approved');
    b.paused = false;
    if (b.parent_id) {
      const ids = (owns && owns.length ? owns : (await pool.query(ownedSql, [b.owner_email])).rows).map((x) => x.id);
      b.paused = ids.indexOf(b.id) >= allowOf(b.main);
    }
    return b;
  }
  // who am I here: the owner (everything) or a helper (only what was turned on) — in the shop / branch asked for (else the first one)
  async function who(me, bizId) {
    const n = parseInt(bizId, 10);
    const owns = (await pool.query(ownedSql, [norm(me)])).rows;
    const own = n > 0 ? owns.find((x) => x.id === n) : owns[0];
    if (own) return { biz: await attach(own, owns), role: 'owner', perms: PERMS.slice() };
    const m = (await pool.query(`SELECT b.*, m.perms AS my_perms, m.pay AS my_pay FROM biz_members m JOIN biz b ON b.id = m.biz_id WHERE m.email = $1 ${n > 0 ? 'AND b.id = ' + n : ''} ORDER BY m.id LIMIT 1`, [norm(me)])).rows[0];
    if (!m) return { biz: null, role: '', perms: [] };
    const perms = (Array.isArray(m.my_perms) ? m.my_perms : []).filter((p) => PERMS.includes(p));
    const ext = !!(m.my_pay && m.my_pay.ext);          // 🏍 an outside technician: their parts + labour are owed to them, never from our wallets
    delete m.my_perms; delete m.my_pay;
    return { biz: await attach(m), role: 'staff', perms, ext };
  }
  async function techShopsOf(me) {
    // only: a technician and nothing else there (their own 🔧 page) · else a full helper who also repairs (the normal shop view)
    return (await pool.query("SELECT b.id, b.name, m.perms FROM biz_members m JOIN biz b ON b.id = m.biz_id WHERE m.email = $1 AND m.perms ? 'tech' ORDER BY b.id", [norm(me)])).rows
      .map((x) => ({ id: x.id, name: x.name, only: (x.perms || []).every((p) => p === 'tech' || p === 'cost') }));
  }
  // 📱 the app asks: show "🔧 Technician work" in the menu? (a technician in some shop)
  app.get('/api/biz/am-tech', async (req, res) => {
    const me = req.authEmail; if (!me) return res.json({ success: true, tech: false });
    try { await ensure(); const t = await techShopsOf(me); res.json({ success: true, tech: t.length > 0, shops: t.length }); } catch (e) { res.json({ success: true, tech: false }); }
  });
  // 🔀 the person's OTHER side: a technician of our shop may own a shop too (and an owner may help in another) — one tap to switch
  async function otherShops(me, skip) {
    const own = (await pool.query('SELECT id, name FROM biz WHERE owner_email = $1 AND parent_id IS NULL ORDER BY id', [norm(me)])).rows.map((x) => ({ id: x.id, name: x.name, own: true }));
    const mem = (await pool.query('SELECT b.id, b.name FROM biz_members m JOIN biz b ON b.id = m.biz_id WHERE m.email = $1 ORDER BY b.id', [norm(me)])).rows.map((x) => ({ id: x.id, name: x.name, own: false }));
    return own.concat(mem).filter((x) => !skip.includes(x.id));
  }
  // the shops this person can open (owner: all own branches · staff: the ones they help in)
  async function myBranches(me, w) {
    if (w.role === 'owner') {
      const owns = (await pool.query(ownedSql, [norm(me)])).rows, allow = allowOf(owns[0] || {});
      return owns.map((x, i) => ({ id: x.id, name: x.name, main: !x.parent_id, paused: i >= allow }));
    }
    return (await pool.query('SELECT b.id, b.name, b.parent_id FROM biz_members m JOIN biz b ON b.id = m.biz_id WHERE m.email = $1 ORDER BY b.id', [norm(me)])).rows.map((x) => ({ id: x.id, name: x.name, main: !x.parent_id, paused: false }));
  }
  const can = (w, p) => w.role === 'owner' || w.perms.includes(p);
  // 👁 the cost prices (and so the profit) — only the owner and staff given "👁 see cost"
  const seeCost = (w) => can(w, 'cost');
  const noCostReport = (r) => { if (!r) return r; ['cost_usd', 'gross_usd', 'profit_usd', 'gift', 'part_cust', 'part_own', 'branches'].forEach((k) => { delete r[k]; }); return r; };
  // 🔒 a technician (no take-in right) never sees the shop's money of a repair: the customer's price, deposit, paid (that is between the shop and the customer)
  const noCostRepair = (w, r) => {
    if (!r) return r;
    let o = r.kind === 'internal' && !seeCost(w) ? Object.assign({}, r, { cost: null, base_cost: null }) : r;
    if (!can(w, 'repair')) o = Object.assign({}, o, { price: null, deposit: null, paid: null, works: (o.works || []).map((e) => { const x = Object.assign({}, e); delete x.sell; return x; }) });
    return o;
  };
  // one guard for every route: signed in, has a shop, has the right
  const OPEN_WHEN_ENDED = ['/api/biz/settings', '/api/biz/features', '/api/biz/plan-request', '/api/biz/member-remove', '/api/biz/branch-request', '/api/biz/branch-new'];
  function route(method, path, perm, fn) {
    app[method](path, async (req, res) => {
      const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
      try {
        await ensure();
        const w = await who(me, (req.body && req.body.bizId) || req.query.bizId);
        if (!w.biz) return res.status(404).json({ success: false, error: 'no_biz' });
        if (perm === 'owner' ? w.role !== 'owner' : perm && !can(w, perm)) return res.status(403).json({ success: false, error: 'perm', msg: 'អ្នកមិនមានសិទ្ធិធ្វើការនេះទេ។ សូមសួរម្ចាស់ហាង។' });
        if (w.biz.eff_status !== 'approved') {                                  // ⏳ not checked yet / ⛔ closed: nothing can be used
          return res.status(403).json({ success: false, error: 'status', msg: w.biz.eff_status === 'pending' ? 'CamFeed កំពុងពិនិត្យហាងនេះ។ សូមរង់ចាំបន្តិច។' : 'ហាងនេះត្រូវបានបិទ។ សូមទាក់ទង CamFeed។' });
        }
        if (method === 'post' && w.biz.paused && !OPEN_WHEN_ENDED.includes(path)) {   // 🏬 a branch beyond the plan: can be seen, nothing new is written
          return res.status(402).json({ success: false, error: 'branch', msg: w.role === 'owner' ? 'សាខានេះផ្អាក ព្រោះលើសចំនួនសាខាក្នុងគម្រោង។ សូមជ្រើសគម្រោងសាខានៅ ⚙️ ការកំណត់ › 🏬 សាខា។ ទិន្នន័យនៅដដែល។' : 'សាខានេះផ្អាកបណ្ដោះអាសន្ន។ សូមប្រាប់ម្ចាស់ហាង។' });
        }
        if (method === 'post' && !OPEN_WHEN_ENDED.includes(path) && !(await planOf(w.biz)).active) {      // 💳 ended: everything can still be seen, nothing new is written
          return res.status(402).json({ success: false, error: 'plan', msg: w.role === 'owner' ? 'គម្រោងផុតកំណត់។ សូមបង់ប្រាក់នៅ ⚙️ ការកំណត់ › 💳 គម្រោង ដើម្បីប្រើបន្ត។ ទិន្នន័យទាំងអស់នៅដដែល។' : 'គម្រោងរបស់ហាងផុតកំណត់។ សូមប្រាប់ម្ចាស់ហាង។' });
        }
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
  // 💵🏦 one payment in two wallets (part cash, part by bank): [{ wallet, amount }] — else the one wallet chosen
  function payParts(b, total) {
    const s = b.split;
    if (s && typeof s === 'object') { const c = money(s.cash || 0), k = money(s.bank || 0); if (!isNaN(c) && !isNaN(k) && c > 0 && k > 0) return [{ wallet: 'cash', amount: c }, { wallet: 'bank', amount: k }]; }
    return [{ wallet: WALLETS.includes(b.wallet) ? b.wallet : 'cash', amount: total }];
  }
  const partsSum = (ps) => Math.round(ps.reduce((s, x) => s + x.amount, 0) * 100) / 100;
  // the first part carries everything (goods, qty, cost…); the other part only its money, tied to the first (cancelled together)
  async function addSplit(w, me, t, ps, sign) {
    const first = await addTx(w, me, Object.assign({}, t, { wallet: ps[0].wallet, amount: sign * ps[0].amount }));
    if (ps.length > 1) {
      for (const x of ps.slice(1)) await addTx(w, me, { kind: t.kind, wallet: x.wallet, cur: t.cur, amount: sign * x.amount, cat: t.cat, note: (t.note ? t.note + ' · ' : '') + (x.wallet === 'bank' ? '🏦' : '💵'), ref: first.id });
      await pool.query('UPDATE biz_tx SET ref = id WHERE id = $1', [first.id]); first.ref = first.id;
    }
    if (t.discount > 0) await pool.query('UPDATE biz_tx SET discount = $1 WHERE id = $2', [t.discount, first.id]);
    return first;
  }
  const convCur = (v, from, to, rate) => (from === to ? v : (to === 'usd' ? v / (rate || 4100) : v * (rate || 4100)));
  // 💸 a helper may give at most the owner's % off (0 = no limit); the owner any
  const discOk = (w, discount, full) => w.role === 'owner' || !(Number(w.biz.disc_pct) > 0) || discount <= full * Number(w.biz.disc_pct) / 100 + 0.01;
  const discMsg = (w) => 'បញ្ចុះលើសដែនដែលម្ចាស់កំណត់ (' + w.biz.disc_pct + '%)។ សូមឲ្យម្ចាស់ហាងធ្វើ។';
  // ---------------- 💰 sales commission for the staff ----------------
  const COMM_CAT = 'កម្រៃលក់បុគ្គលិក';
  const EXT_CAT = 'ទូទាត់ជាងខាងក្រៅ';      // 🏍 paid to an outside technician (their cost came off the profit when the work was done)
  const commCfg = (b) => Object.assign({ on: false, pawnSale: false, pawnRule: null, intPct: 0, cats: {} }, b.comm || {});
  // 💰 the owner wrote what the staff gets on a goods: commission turns on by itself (no hunting for the switch)
  async function commAutoOn(w, me, r) {
    if (w.role !== 'owner' || !commRule(r)) return;
    const c = commCfg(w.biz); if (c.on) return;
    c.on = true; w.biz.comm = c;
    await pool.query('UPDATE biz SET comm = $1::jsonb WHERE id = $2', [JSON.stringify(c), w.biz.id]);
    log(w.biz.id, me, 'comm', '✅ · ' + (c.pawnSale ? '✅' : '⛔') + ' · ' + c.intPct + '%');
  }
  const commRule = (r) => {                                                 // a clean rule, or null
    if (!r || typeof r !== 'object') return null;
    const kind = ['fix', 'pct_price', 'pct_profit'].includes(r.kind) ? r.kind : '', v = Math.max(0, Number(String(r.v == null ? '' : r.v).replace(/[^\d.]/g, '')) || 0);
    if (!kind || !(v > 0)) return null;
    if (kind !== 'fix' && v > 100) return null;
    return { kind, v: Math.round(v * 100) / 100, cur: r.cur === 'usd' ? 'usd' : 'khr' };
  };
  // the person who really sold: the one recording it, or (the owner recording for somebody) the helper chosen
  async function sellerOf(w, me, pick) {
    if (w.role === 'owner' && /^\d+$/.test(String(pick || ''))) {               // a helper chosen by their number in the list
      const m = (await pool.query('SELECT email FROM biz_members WHERE biz_id = $1 AND id = $2', [w.biz.id, parseInt(pick, 10)])).rows[0];
      return m ? norm(m.email) : norm(me);
    }
    const e = norm(pick || ''); if (!e || w.role !== 'owner') return norm(me);
    if (e === norm(w.biz.owner_email)) return e;
    const m = (await pool.query('SELECT email FROM biz_members WHERE biz_id = $1 AND LOWER(email) = $2', [w.biz.id, e])).rows[0];
    return m ? norm(m.email) : norm(me);
  }
  // 💰 the commission of one sale (written once; it goes when the sale is cancelled)
  async function commForSale(w, sellerEmail, p, t, amount, costUsd, qty, fromPawn) {
    const c = commCfg(w.biz); if (!c.on) return null;
    if (norm(sellerEmail) === norm(w.biz.owner_email)) return null;      // the owner does not pay themself
    if (fromPawn && !c.pawnSale) return null;
    const rule = commRule(p.comm) || (fromPawn ? commRule(c.pawnRule) : null) || commRule((c.cats || {})[p.cat]);
    if (!rule) return null;
    const R = w.biz.rate || 4100;
    let val = 0, cur = t.cur;
    if (rule.kind === 'fix') { val = rule.v * qty; cur = rule.cur; }
    else if (rule.kind === 'pct_price') val = amount * rule.v / 100;
    else { const profitUsd = usdOf(amount, t.cur, R) - costUsd; if (!(profitUsd > 0)) return null; val = convCur(profitUsd * rule.v / 100, 'usd', t.cur, R); }
    val = cur === 'khr' ? Math.round(val / 100) * 100 : Math.round(val * 100) / 100;
    if (!(val > 0)) return null;
    return (await pool.query('INSERT INTO biz_comm (biz_id, email, kind, tx_id, amount, cur, note) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *',
      [w.biz.id, sellerEmail, fromPawn ? 'pawn_sale' : 'sale', t.id, val, cur, clip(qty + ' × ' + p.model, 200)])).rows[0];
  }
  // 💸 the commission from pawn interest: the % of the interest, to the one who took the pawn in
  async function commForInterest(w, pawn, txId, interest) {
    const c = commCfg(w.biz); if (!c.on || !(Number(c.intPct) > 0) || !(interest > 0)) return null;
    if (norm(pawn.created_by) === norm(w.biz.owner_email)) return null;
    let val = interest * Number(c.intPct) / 100;
    val = pawn.cur === 'khr' ? Math.round(val / 100) * 100 : Math.round(val * 100) / 100;
    if (!(val > 0)) return null;
    return (await pool.query('INSERT INTO biz_comm (biz_id, email, kind, tx_id, pawn_id, amount, cur, note) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *',
      [w.biz.id, norm(pawn.created_by), 'interest', txId, pawn.id, val, pawn.cur, clip('#' + pawn.id + ' ' + pawn.model, 200)])).rows[0];
  }
  async function addTx(w, me, t) {
    const row = (await pool.query(`INSERT INTO biz_tx (biz_id, kind, wallet, cur, amount, product_id, qty, imeis, cost_usd, rate, cat, note, ref, actor_email)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, $14) RETURNING *`,
      [w.biz.id, t.kind, t.wallet, t.cur, t.amount || 0, t.product_id || null, t.qty || 0, JSON.stringify(t.imeis || []), t.cost_usd || 0, w.biz.rate, clip(t.cat, 40), clip(t.note, 300), t.ref || null, norm(me)])).rows[0];;
    // (377) money that came in on an earlier day (written down late): it goes into THAT day's report
    if (t.at) { const r2 = (await pool.query('UPDATE biz_tx SET created_at = $2::timestamptz WHERE id = $1 RETURNING *', [row.id, t.at])).rows[0]; return r2 || row; }
    return row
  }
  // 🔔 a helper did something: the owner is told — (328b) with WHICH shop / branch and WHO, first line
  // 🏍 something about an outside technician's money was cancelled / changed: they are told at once (no silent loss)
  function tellExt(w, me, emails, text) {
    [...new Set(emails.filter(Boolean))].forEach((e) => { if (e !== norm(me)) sendNotice(norm(me), e, '🏪 ' + w.biz.name + '\n' + text).catch(() => {}); });
  }
  const extOf = (works) => (Array.isArray(works) ? works : []).filter((e) => e.owe).map((e) => e.by);
  async function tellOwner(w, me, text) {
    if (w.role !== 'staff') return;
    try {
      const b = w.biz, main = b.main && b.main !== b ? b.main : null;
      const shop = main ? main.name + ' · សាខា ' + b.name : b.name;
      let nm = '';
      try { nm = ((await pool.query('SELECT name FROM biz_members WHERE biz_id = $1 AND email = $2 LIMIT 1', [b.id, norm(me)])).rows[0] || {}).name || ''; } catch (e) {}
      if (!nm) {
        try { const u = (await mainPool.query('SELECT first_name, last_name FROM users WHERE LOWER(email) = $1 LIMIT 1', [norm(me)])).rows[0]; if (u) nm = ((u.first_name || '') + ' ' + (u.last_name || '')).trim(); } catch (e) {}
      }
      sendNotice(norm(me), b.owner_email, '🏪 ' + shop + ' · 👤 ' + (nm || norm(me)) + '\n' + text).catch(() => {});
    } catch (e) {
      sendNotice(norm(me), w.biz.owner_email, text).catch(() => {});
    }
  }

  // ---------------- start / see ----------------
  app.get('/api/biz/me', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    try {
      await ensure();
      const w = await who(me, req.query.bizId);
      if (!w.biz) return res.json({ success: true, biz: null });
      const b = w.biz, branches = await myBranches(me, w), others = await otherShops(me, branches.map((x) => x.id).concat([b.id]));
      const techShops = await techShopsOf(me);                                      // 🔧 the shops where this person is a technician
      const techOnly = w.role === 'staff' && w.perms.includes('tech') && w.perms.every((p) => p === 'tech' || p === 'cost');
      const products = (await pool.query('SELECT * FROM biz_products WHERE biz_id = $1 AND active ORDER BY cat, brand, model', [b.id])).rows
        .map((p) => (seeCost(w) ? p : Object.assign({}, p, { cost: null, comm: p.comm && p.comm.kind === 'pct_profit' ? { kind: 'pct_profit' } : p.comm })));   // 👁 staff without "see cost" get no cost prices (nor a % of profit)
      const today = can(w, 'money') ? (seeCost(w) ? await report(b, 'day') : noCostReport(await report(b, 'day'))) : null;
      if (b.eff_status !== 'approved') return res.json({ success: true, biz: { id: b.id, name: b.name, status: b.eff_status, note: (b.main && b.main.status_note) || b.status_note || '', kind: b.kind }, role: w.role, perms: [], branches, others, techShops: await techShopsOf(me) });
      if (w.ext) products.length = 0;   // 🏍 an outside technician never sees our stock
      res.json({ success: true, voidPending: w.role === 'owner' ? (await pool.query("SELECT COUNT(*)::int AS n FROM biz_void_requests WHERE biz_id = $1 AND status = 'pending'", [b.id])).rows[0].n : 0,
        biz: { id: b.id, name: b.name, status: 'approved', rate: b.rate, disc_pct: b.disc_pct || 0, big_usd: b.big_usd == null ? 1000 : b.big_usd, comm: commCfg(b), cats: b.cats, brands: b.brands, exp_cats: b.exp_cats && b.exp_cats.length ? b.exp_cats : DEF.exp, inc_cats: b.inc_cats && b.inc_cats.length ? b.inc_cats : (b.kind === 'general' ? ['សេវា', 'ផ្សេងៗ'] : DEF.inc), staff_limit: await staffLimit(b),
          pawn: Object.assign({}, PAWN_DEF, b.pawn || {}, { on: feats(b).pawn }), kind: b.kind, features: feats(b), repair_types: b.repair_types && b.repair_types.length ? b.repair_types : ['ប្ដូរអេក្រង់', 'ប្ដូរថ្ម', 'ប្ដូររន្ធសាក', 'ប្ដូរសំបក', 'អ៊ុតកញ្ចក់', 'ដំឡើងកម្មវិធី', 'ផ្សេងៗ'] },
        role: w.role, perms: w.perms, ext: !!w.ext, branches, others, techShops, techOnly, branch: { paused: b.paused, main: !b.parent_id, allow: allowOf(b.main || b) },
        plan: await planOf(b).then((p) => ({ active: p.active, free: p.free, ends: p.ends, trial: p.trial })), balances: can(w, 'money') ? await balances(b.id) : null, products, today });
    } catch (e) { console.error('[biz] me:', e.message); res.status(500).json({ success: false }); }
  });
  app.post('/api/biz/setup', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    const b = req.body || {}, name = clip(b.name, 80); if (!name) return res.status(400).json({ success: false, msg: 'សូមដាក់ឈ្មោះហាង' });
    const kind = b.kind === 'general' ? 'general' : 'phone', d = KIND_DEF[kind];
    const f = kind === 'phone' ? { imei: b.imei !== false, repair: b.repair !== false, pawn: b.pawn === true } : Object.assign({}, d.features);
    try {
      await ensure();
      const staff = (await planCfg()).staff;
      // the main shop once (more shops are made as 🏬 branches); a "not approved" shop can ask again
      const ex = (await pool.query('SELECT id, status FROM biz WHERE owner_email = $1 AND parent_id IS NULL ORDER BY id LIMIT 1', [norm(me)])).rows[0];
      const r = ex ? (ex.status === 'rejected' ? (await pool.query("UPDATE biz SET status = 'pending', name = $1, status_note = '' WHERE id = $2 RETURNING id", [name, ex.id])).rows[0] : null)
        : (await pool.query(`INSERT INTO biz (owner_email, name, cats, brands, exp_cats, inc_cats, kind, features, pawn, staff_limit, status) VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7, $8::jsonb, $9::jsonb, $10, 'pending')
        RETURNING id`, [norm(me), name, JSON.stringify(d.cats), JSON.stringify(d.brands), JSON.stringify(DEF.exp), JSON.stringify(kind === 'phone' ? DEF.inc : ['សេវា', 'ផ្សេងៗ']), kind, JSON.stringify(f), JSON.stringify({ on: f.pawn }), Math.max(1, staff)])).rows[0];
      if (r) log(r.id, me, 'setup', name);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ success: false }); }
  });
  route('post', '/api/biz/settings', 'owner', async (req, res, w, me, b) => {
    const name = clip(b.name, 80) || w.biz.name, rate = Math.min(10000, Math.max(1000, parseInt(b.rate, 10) || w.biz.rate));
    const v = [name, rate, list(b.cats), list(b.brands), list(b.exp_cats), list(b.inc_cats)];
    await pool.query('UPDATE biz SET name = $1, rate = $2, cats = $3::jsonb, brands = $4::jsonb, exp_cats = $5::jsonb, inc_cats = $6::jsonb WHERE id = $7',
      [v[0], v[1], JSON.stringify(v[2]), JSON.stringify(v[3]), JSON.stringify(v[4]), JSON.stringify(v[5]), w.biz.id]);
    if (b.comm !== undefined && b.comm && typeof b.comm === 'object') {   // 💰 commission switches
      const cats = {}; Object.keys(b.comm.cats || {}).slice(0, 60).forEach((k) => { const r = commRule(b.comm.cats[k]); if (r) cats[clip(k, 40)] = r; });
      const c = { on: b.comm.on === true, pawnSale: b.comm.pawnSale === true, pawnRule: commRule(b.comm.pawnRule), intPct: Math.min(100, Math.max(0, Number(b.comm.intPct) || 0)), cats };
      await pool.query('UPDATE biz SET comm = $1::jsonb WHERE id = $2', [JSON.stringify(c), w.biz.id]);
      log(w.biz.id, me, 'comm', (c.on ? '✅' : '⛔') + ' · 💸 ' + (c.pawnSale ? '✅' : '⛔') + ' · ' + c.intPct + '%');
    }
    if (b.big_usd !== undefined) {                                          // 💵 from how many dollars the app asks "really dollars, not riel?" (0 = never ask)
      const bu = Math.min(1000000, Math.max(0, parseInt(String(b.big_usd).replace(/[^\d]/g, ''), 10) || 0));
      if (bu !== Number(w.biz.big_usd == null ? 1000 : w.biz.big_usd)) await pool.query('UPDATE biz SET big_usd = $1 WHERE id = $2', [bu, w.biz.id]);
    }
    if (b.disc_pct !== undefined) {                                         // 💸 the most a helper may take off (%), 0 = no limit
      const dp = Math.min(100, Math.max(0, parseInt(b.disc_pct, 10) || 0));
      if (dp !== Number(w.biz.disc_pct || 0)) { await pool.query('UPDATE biz SET disc_pct = $1 WHERE id = $2', [dp, w.biz.id]); log(w.biz.id, me, 'disc_pct', (w.biz.disc_pct || 0) + '% → ' + dp + '%'); }
    }
    if (rate !== w.biz.rate) log(w.biz.id, me, 'rate', w.biz.rate + ' → ' + rate);
    log(w.biz.id, me, 'settings', name);
    res.json({ success: true });
  });

  // 🧩 which parts are on (the owner can change it any time; nothing is deleted when a part is turned off)
  route('post', '/api/biz/features', 'owner', async (req, res, w, me, b) => {
    // the kind of shop is chosen once, at the start (it can not be changed); a general shop has none of the phone parts
    const phone = (w.biz.kind || 'phone') === 'phone';
    const f = phone ? { imei: b.imei === true, repair: b.repair === true, pawn: b.pawn === true } : { imei: false, repair: false, pawn: false };
    const pawn = Object.assign({}, w.biz.pawn || {}, { on: f.pawn });
    await pool.query('UPDATE biz SET features = $1::jsonb, pawn = $2::jsonb WHERE id = $3', [JSON.stringify(f), JSON.stringify(pawn), w.biz.id]);
    log(w.biz.id, me, 'features', ['imei', 'repair', 'pawn'].map((k) => (f[k] ? '✅' : '⛔') + k).join(' '));
    res.json({ success: true });
  });
  // 💳 my plan · ask for a plan with an ABA receipt (CamFeed checks it)
  route('get', '/api/biz/plan', 'owner', async (req, res, w, me) => {
    const reqs = (await pool.query('SELECT id, period, usd, status, note, created_at FROM biz_plan_requests WHERE biz_id = $1 ORDER BY id DESC LIMIT 10', [w.biz.id])).rows;
    res.json({ success: true, plan: await planOf(w.biz), requests: reqs });
  });
  route('post', '/api/biz/plan-request', 'owner', async (req, res, w, me, b) => {
    const c = await planCfg(), period = b.period === 'year' ? 'year' : 'month', usd = period === 'year' ? c.year : c.month;
    if (!(usd > 0)) return res.status(400).json({ success: false, msg: 'គម្រោងនេះមិនទាន់មានតម្លៃទេ' });
    const receipt = /^https:\/\//.test(String(b.receipt || '')) ? String(b.receipt).slice(0, 600) : null, ref = clip(b.ref, 80);
    if (!receipt && !ref) return res.status(400).json({ success: false, msg: 'សូមដាក់រូបវិក្កយបត្រ ឬលេខប្រតិបត្តិការ' });
    const open = (await pool.query("SELECT COUNT(*)::int AS n FROM biz_plan_requests WHERE biz_id = $1 AND status = 'pending'", [w.biz.id])).rows[0].n;
    if (open >= 2) return res.status(400).json({ success: false, msg: 'អ្នកមានសំណើកំពុងរង់ចាំហើយ' });
    await pool.query('INSERT INTO biz_plan_requests (biz_id, owner_email, period, usd, staff, ref, receipt) VALUES ($1, $2, $3, $4, $5, $6, $7)', [w.biz.id, norm(me), period, usd, c.staff, ref, receipt]);
    res.json({ success: true });
  });

  // ---------------- 🏬 branches (the owner) ----------------
  route('get', '/api/biz/branches', 'owner', async (req, res, w, me) => {
    const owns = (await pool.query(ownedSql, [norm(me)])).rows, main = owns[0];
    const goods = (await pool.query('SELECT biz_id, COUNT(*)::int AS n FROM biz_products WHERE biz_id = ANY($1::int[]) AND active GROUP BY biz_id', [owns.map((x) => x.id)])).rows;
    const allow = allowOf(main);
    const reqs = (await pool.query("SELECT id, period, usd, branches, status, note, created_at FROM biz_plan_requests WHERE biz_id = $1 AND kind = 'branch' ORDER BY id DESC LIMIT 10", [main.id])).rows;
    res.json({ success: true, allow, ends: main.branches_ends && new Date(main.branches_ends) > new Date() ? main.branches_ends : null, tiers: await branchTiers(), requests: reqs,
      branches: owns.map((x, i) => ({ id: x.id, name: x.name, main: !x.parent_id, paused: i >= allow, goods: (goods.find((g) => g.biz_id === x.id) || {}).n || 0, created_at: x.created_at })) });
  });
  route('post', '/api/biz/branch-new', 'owner', async (req, res, w, me, b) => {
    const name = clip(b.name, 80); if (!name) return res.status(400).json({ success: false, msg: 'សូមដាក់ឈ្មោះសាខា' });
    const owns = (await pool.query(ownedSql, [norm(me)])).rows, main = owns[0];
    if (owns.length >= allowOf(main)) return res.status(402).json({ success: false, error: 'plan', msg: allowOf(main) <= 1 ? 'ឥតគិតថ្លៃបានតែ 1 ហាង។ សូមជ្រើសគម្រោងសាខា ដើម្បីបន្ថែមសាខា។' : 'គម្រោងរបស់អ្នកមានបាន ' + allowOf(main) + ' សាខា។ សូមជ្រើសគម្រោងធំជាងនេះ។' });
    if (owns.length >= 60) return res.status(400).json({ success: false, msg: 'សាខាច្រើនពេក' });
    // the new branch takes the main shop's kind, parts, lists and rate (its stock and money start empty)
    const nb = (await pool.query(`INSERT INTO biz (owner_email, name, rate, cats, brands, exp_cats, inc_cats, pawn, repair_types, staff_limit, kind, features, status, parent_id)
      SELECT owner_email, $2, rate, cats, brands, exp_cats, inc_cats, pawn, repair_types, staff_limit, kind, features, 'pending', id FROM biz WHERE id = $1 RETURNING *`, [main.id, name])).rows[0];   // ✅ CamFeed checks every branch too
    const from = owns.find((x) => x.id === parseInt(b.copyFrom, 10));
    let copied = 0;
    if (from) {                                                       // 📋 the list of goods (names, prices, groups) — the number in stock starts at 0
      copied = (await pool.query(`INSERT INTO biz_products (biz_id, cat, brand, model, track_imei, cost, price, cur, low, barcode)
        SELECT $1, cat, brand, model, track_imei, cost, price, cur, low, barcode FROM biz_products WHERE biz_id = $2 AND active ORDER BY id LIMIT ${MAX_PRODUCTS}`, [nb.id, from.id])).rowCount;
    }
    log(main.id, me, 'branch_new', name + (from ? ' · 📋 ' + copied + ' ពី ' + from.name : ''));
    log(nb.id, me, 'setup', name);
    res.json({ success: true, branch: { id: nb.id, name: nb.name, status: nb.status }, copied });
  });
  route('post', '/api/biz/branch-request', 'owner', async (req, res, w, me, b) => {    // 💳 a branch plan, paid by ABA (CamFeed checks the receipt)
    const tiers = await branchTiers(), t = tiers[parseInt(b.tier, 10)], period = b.period === 'year' ? 'year' : 'month';
    if (!t) return res.status(400).json({ success: false, msg: 'សូមជ្រើសគម្រោង' });
    const usd = Number(period === 'year' ? t.year : t.month) || 0; if (!(usd > 0)) return res.status(400).json({ success: false, msg: 'គម្រោងនេះមិនទាន់មានតម្លៃទេ' });
    const receipt = /^https:\/\//.test(String(b.receipt || '')) ? String(b.receipt).slice(0, 600) : null, ref = clip(b.ref, 80);
    if (!receipt && !ref) return res.status(400).json({ success: false, msg: 'សូមដាក់រូបវិក្កយបត្រ ឬលេខប្រតិបត្តិការ' });
    const main = (await pool.query(ownedSql, [norm(me)])).rows[0];
    const open = (await pool.query("SELECT COUNT(*)::int AS n FROM biz_plan_requests WHERE biz_id = $1 AND status = 'pending' AND kind = 'branch'", [main.id])).rows[0].n;
    if (open >= 2) return res.status(400).json({ success: false, msg: 'អ្នកមានសំណើកំពុងរង់ចាំហើយ' });
    await pool.query("INSERT INTO biz_plan_requests (biz_id, owner_email, period, usd, staff, ref, receipt, kind, branches) VALUES ($1, $2, $3, $4, $5, $6, $7, 'branch', $8)", [main.id, norm(me), period, usd, Math.max(1, parseInt(t.staff, 10) || 3), ref, receipt, Math.max(2, parseInt(t.to, 10) || 2)]);
    res.json({ success: true });
  });
  // 🚚 goods (by number and / or IMEI) from this branch to another of mine
  route('post', '/api/biz/move-stock', 'owner', async (req, res, w, me, b) => {
    const to = (await pool.query('SELECT * FROM biz WHERE id = $1 AND owner_email = $2', [parseInt(b.toBiz, 10), norm(me)])).rows[0];
    if (!to || to.id === w.biz.id) return res.status(400).json({ success: false, msg: 'សូមជ្រើសសាខាដែលត្រូវផ្ទេរទៅ' });
    const p = (await pool.query('SELECT * FROM biz_products WHERE id = $1 AND biz_id = $2 AND active', [parseInt(b.productId, 10), w.biz.id])).rows[0];
    if (!p) return res.status(404).json({ success: false, msg: 'រកទំនិញមិនឃើញ' });
    const imeis = p.track_imei ? [...new Set((Array.isArray(b.imeis) ? b.imeis : []).map((x) => String(x).replace(/\D/g, '')).filter(Boolean))].slice(0, 200) : [];
    const loose = Math.max(0, parseInt(b.qty, 10) || 0);                           // pieces without an IMEI
    let units = [];
    if (imeis.length) {
      units = (await pool.query("SELECT id, imei, cost FROM biz_units WHERE biz_id = $1 AND product_id = $2 AND status = 'in' AND imei = ANY($3::text[])", [w.biz.id, p.id, imeis])).rows;
      if (units.length !== imeis.length) return res.status(400).json({ success: false, msg: 'IMEI ខ្លះមិនមាននៅក្នុងស្តុកសាខានេះទេ' });
    }
    if (loose && p.track_imei) {
      const inU = (await pool.query("SELECT COUNT(*)::int AS n FROM biz_units WHERE biz_id = $1 AND product_id = $2 AND status = 'in'", [w.biz.id, p.id])).rows[0].n;
      if (p.qty - inU < loose) return res.status(400).json({ success: false, msg: 'គ្មាន IMEI នៅសល់តែ ' + Math.max(0, p.qty - inU) });
    }
    const n = units.length + loose; if (!(n > 0 && n <= 10000)) return res.status(400).json({ success: false, msg: 'ចំនួនមិនត្រឹមត្រូវ' });
    const ok = (await pool.query('UPDATE biz_products SET qty = qty - $1, updated_at = NOW() WHERE id = $2 AND qty >= $1 RETURNING qty', [n, p.id])).rows[0];
    if (!ok) return res.status(400).json({ success: false, msg: 'ស្តុកមិនគ្រប់ទេ (នៅសល់ ' + p.qty + ')' });
    // the same goods in the other branch (made there if it is not in its list yet)
    let tp = (await pool.query('SELECT * FROM biz_products WHERE biz_id = $1 AND active AND model = $2 AND COALESCE(brand, \'\') = $3 AND track_imei = $4 ORDER BY id LIMIT 1', [to.id, p.model, p.brand || '', p.track_imei])).rows[0];
    if (!tp) tp = (await pool.query('INSERT INTO biz_products (biz_id, cat, brand, model, track_imei, cost, price, cur, low, barcode) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *',
      [to.id, p.cat, p.brand, p.model, p.track_imei, p.cost, p.price, p.cur, p.low, (p.barcode && !(await pool.query('SELECT 1 FROM biz_products WHERE biz_id = $1 AND active AND barcode = $2', [to.id, p.barcode])).rows.length) ? p.barcode : ''])).rows[0];
    await pool.query('UPDATE biz_products SET qty = qty + $1, updated_at = NOW() WHERE id = $2', [n, tp.id]);
    if (units.length) await pool.query('UPDATE biz_units SET biz_id = $1, product_id = $2 WHERE id = ANY($3::int[])', [to.id, tp.id, units.map((x) => x.id)]);
    const costUsd = usdOf(Number(p.cost) * n, p.cur, w.biz.rate), note = clip(b.note, 200);
    const t1 = await addTx(w, me, { kind: 'move_out', wallet: 'cash', cur: 'usd', amount: 0, product_id: p.id, qty: n, imeis, cost_usd: costUsd, note: '🚚 ទៅ «' + to.name + '»' + (note ? ' · ' + note : '') });
    await addTx({ biz: to }, me, { kind: 'move_in', wallet: 'cash', cur: 'usd', amount: 0, product_id: tp.id, qty: n, imeis, cost_usd: costUsd, note: '🚚 ពី «' + w.biz.name + '»' + (note ? ' · ' + note : ''), ref: t1.id });
    log(w.biz.id, me, 'move_stock', n + ' × ' + p.model + ' → ' + to.name);
    res.json({ success: true, left: ok.qty });
  });
  // 🚚 money from this branch's wallet to another branch's wallet
  route('post', '/api/biz/move-money', 'owner', async (req, res, w, me, b) => {
    const to = (await pool.query('SELECT * FROM biz WHERE id = $1 AND owner_email = $2', [parseInt(b.toBiz, 10), norm(me)])).rows[0];
    if (!to || to.id === w.biz.id) return res.status(400).json({ success: false, msg: 'សូមជ្រើសសាខាដែលត្រូវផ្ទេរទៅ' });
    const { wallet, cur } = wc(b), toWallet = WALLETS.includes(b.toWallet) ? b.toWallet : wallet, amount = money(b.amount);
    if (isNaN(amount) || amount <= 0) return res.status(400).json({ success: false, msg: 'សូមដាក់ចំនួនលុយ' });
    const now = (await balances(w.biz.id))[wallet][cur]; if (amount > now) return res.status(400).json({ success: false, msg: 'លុយក្នុងកាបូបនេះមិនគ្រប់ទេ (មាន ' + fmt(now, cur) + ')' });
    const note = clip(b.note, 200);
    const t1 = await addTx(w, me, { kind: 'money_out', wallet, cur, amount: -amount, note: '🚚 ទៅ «' + to.name + '»' + (note ? ' · ' + note : '') });
    await addTx({ biz: to }, me, { kind: 'money_in', wallet: toWallet, cur, amount, note: '🚚 ពី «' + w.biz.name + '»' + (note ? ' · ' + note : ''), ref: t1.id });
    res.json({ success: true });
  });

  // ---------------- 📦 products ----------------
  route('post', '/api/biz/product', 'stock', async (req, res, w, me, b) => {
    const model = clip(b.model, 100); if (!model) return res.status(400).json({ success: false, msg: 'សូមដាក់ឈ្មោះ/ម៉ូដែល' });
    let cost = money(b.cost || 0); const price = money(b.price || 0); if (isNaN(cost) || isNaN(price)) return res.status(400).json({ success: false, msg: 'តម្លៃមិនត្រឹមត្រូវ' });
    const hid = !seeCost(w);       // 👁 no cost box for this staff: an old goods keeps its cost · a new one waits for the owner
    const cur = b.cur === 'khr' ? 'khr' : 'usd', low = Math.max(0, parseInt(b.low, 10) || 0);
    const id = parseInt(b.productId, 10);
    // 🏷 the barcode is optional; two goods of one shop can not have the same one
    const barcode = String(b.barcode || '').replace(/[^0-9A-Za-z\-]/g, '').slice(0, 40);
    if (barcode) {
      const dup = (await pool.query('SELECT model FROM biz_products WHERE biz_id = $1 AND active AND barcode = $2 AND id <> $3', [w.biz.id, barcode, id > 0 ? id : 0])).rows[0];
      if (dup) return res.status(400).json({ success: false, msg: 'បាកូដនេះមានរួចហើយ៖ ' + dup.model });
    }
    let p;
    if (id > 0) {
      const old = (await pool.query('SELECT * FROM biz_products WHERE id = $1 AND biz_id = $2', [id, w.biz.id])).rows[0]; if (!old) return res.status(404).json({ success: false });
      if (hid) cost = old.cur === (b.cur === 'khr' ? 'khr' : 'usd') ? Number(old.cost) : Math.round(convCur(Number(old.cost), old.cur, b.cur === 'khr' ? 'khr' : 'usd', w.biz.rate) * 100) / 100;
      p = (await pool.query('UPDATE biz_products SET cat = $1, brand = $2, model = $3, cost = $4, price = $5, cur = $6, low = $7, barcode = $9, updated_at = NOW() WHERE id = $8 RETURNING *',
        [clip(b.cat, 40), clip(b.brand, 40), model, cost, price, cur, low, id, barcode])).rows[0];
      if (b.comm !== undefined && w.role === 'owner') p = (await pool.query('UPDATE biz_products SET comm = $1::jsonb WHERE id = $2 RETURNING *', [JSON.stringify(commRule(b.comm)), p.id])).rows[0];
      await commAutoOn(w, me, b.comm);
      const ch = [];
      if (old.model !== p.model) ch.push(old.model + ' → ' + p.model);
      if (Number(old.price) !== Number(p.price) || old.cur !== p.cur) ch.push('តម្លៃលក់ ' + fmt(old.price, old.cur) + ' → ' + fmt(p.price, p.cur));
      if (Number(old.cost) !== Number(p.cost)) ch.push('តម្លៃដើម ' + fmt(old.cost, old.cur) + ' → ' + fmt(p.cost, p.cur));
      if (ch.length) log(w.biz.id, me, 'product_edit', p.model + ' — ' + ch.join(' · '));
    } else {
      if (hid) cost = 0;
      const n = (await pool.query('SELECT COUNT(*)::int AS n FROM biz_products WHERE biz_id = $1 AND active', [w.biz.id])).rows[0].n;
      if (n >= MAX_PRODUCTS) return res.status(400).json({ success: false, msg: 'ទំនិញច្រើនពេក' });
      p = (await pool.query('INSERT INTO biz_products (biz_id, cat, brand, model, track_imei, cost, price, cur, low, barcode) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *',
        [w.biz.id, clip(b.cat, 40), clip(b.brand, 40), model, b.track_imei === true, cost, price, cur, low, barcode])).rows[0];
      if (b.comm !== undefined && w.role === 'owner' && commRule(b.comm)) p = (await pool.query('UPDATE biz_products SET comm = $1::jsonb WHERE id = $2 RETURNING *', [JSON.stringify(commRule(b.comm)), p.id])).rows[0];
      await commAutoOn(w, me, b.comm);
      log(w.biz.id, me, 'product_new', [p.cat, p.brand, p.model].filter(Boolean).join(' · ') + ' · ' + fmt(p.price, p.cur));
      if (hid) tellOwner(w, me, '📝 ទំនិញថ្មី «' + p.model + '» មិនទាន់មានថ្លៃដើម។ សូមបំពេញនៅ 📦 ស្តុក។');
    }
    res.json({ success: true, product: hid ? Object.assign({}, p, { cost: null }) : p });
  });
  route('post', '/api/biz/product-hide', 'stock', async (req, res, w, me, b) => {
    const p = (await pool.query('UPDATE biz_products SET active = FALSE WHERE id = $1 AND biz_id = $2 AND qty = 0 RETURNING model', [parseInt(b.productId, 10), w.biz.id])).rows[0];
    if (!p) return res.status(400).json({ success: false, msg: 'លុបបានតែទំនិញដែលអស់ពីស្តុក (0)' });
    log(w.biz.id, me, 'product_hide', p.model);
    res.json({ success: true });
  });
  route('get', '/api/biz/units', '', async (req, res, w) => {
    if (w.ext) return res.status(403).json({ success: false, error: 'perm' });
    const pid = parseInt(req.query.productId, 10);
    const r = (await pool.query("SELECT imei FROM biz_units WHERE biz_id = $1 AND product_id = $2 AND status = 'in' ORDER BY id", [w.biz.id, pid])).rows;
    const p = (await pool.query('SELECT qty FROM biz_products WHERE id = $1 AND biz_id = $2', [pid, w.biz.id])).rows[0];
    res.json({ success: true, imeis: r.map((x) => x.imei), noImei: Math.max(0, (p ? p.qty : 0) - r.length) });   // pieces put in without an IMEI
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
    const hid = !seeCost(w);       // 👁 this staff does not see costs: the cost comes from what was paid, else the goods' cost stays
    let cost = hid ? Number(p.cost) : money(b.cost); if (isNaN(cost)) return res.status(400).json({ success: false, msg: 'តម្លៃដើមមិនត្រឹមត្រូវ' });
    let imeis = [], qty = parseInt(b.qty, 10) || 0;
    if (p.track_imei) {
      imeis = [...new Set((Array.isArray(b.imeis) ? b.imeis : []).map((x) => String(x).replace(/\D/g, '')).filter((x) => x.length >= 8 && x.length <= 20))].slice(0, 200);
      // the IMEI is optional: none written = only the number of pieces (like other goods)
    }
    if (p.track_imei && imeis.length) {
      const dup = (await pool.query("SELECT imei FROM biz_units WHERE biz_id = $1 AND status = 'in' AND imei = ANY($2::text[])", [w.biz.id, imeis])).rows;
      if (dup.length) return res.status(400).json({ success: false, msg: 'IMEI នេះមាននៅក្នុងស្តុករួចហើយ៖ ' + dup.map((x) => x.imei).join(', ') });
      qty = imeis.length;
    }
    if (!(qty > 0 && qty <= 10000)) return res.status(400).json({ success: false, msg: 'ចំនួនមិនត្រឹមត្រូវ' });
    const { wallet, cur } = wc(b), paid = b.paid !== false;
    if (hid && paid && !(Number(b.total) > 0)) return res.status(400).json({ success: false, msg: 'សូមដាក់លុយដែលបានបង់សរុប' });
    if (hid && paid) cost = Math.round(convCur(money(b.total), cur, p.cur, w.biz.rate) / qty * 100) / 100;
    const ps = paid ? payParts(b, money(b.total != null && b.total !== '' ? b.total : (cur === p.cur ? cost * qty : usdOf(cost * qty, p.cur, w.biz.rate) * (cur === 'usd' ? 1 : w.biz.rate)))) : [{ wallet, amount: 0 }];
    const total = partsSum(ps);
    if (isNaN(total)) return res.status(400).json({ success: false, msg: 'ចំនួនលុយមិនត្រឹមត្រូវ' });
    const t = await addSplit(w, me, { kind: 'buy', cur, product_id: p.id, qty, imeis, cost_usd: usdOf(cost * qty, p.cur, w.biz.rate), note: (paid ? '' : 'មិនទាន់បង់ · ') + clip(b.note, 250) }, ps, -1);
    await pool.query('UPDATE biz_products SET qty = qty + $1, cost = $2, updated_at = NOW() WHERE id = $3', [qty, cost, p.id]);
    for (const im of imeis) await pool.query('INSERT INTO biz_units (biz_id, product_id, imei, cost, buy_tx) VALUES ($1, $2, $3, $4, $5)', [w.biz.id, p.id, im, cost, t.id]);
    tellOwner(w, me, '📥 ទិញចូល ' + qty + ' × ' + p.model + (paid ? ' · ' + fmt(total, cur) : '') + (hid && !paid && !(Number(p.cost) > 0) ? ' · 📝 សូមបំពេញថ្លៃដើម' : ''));
    res.json({ success: true, tx: t });
  });

  // ---------------- 🛒 sell ----------------
  // 🎁 goods given free with a sale (a charger with a phone…): out of the stock, their cost comes off the profit
  async function giveGifts(w, me, saleTx, gifts) {
    const out = [];
    for (const g of (Array.isArray(gifts) ? gifts : []).slice(0, 10)) {
      const n = Math.max(0, parseInt(g.qty, 10) || 0); if (!n) continue;
      const gp = (await pool.query('UPDATE biz_products SET qty = qty - $1, updated_at = NOW() WHERE id = $2 AND biz_id = $3 AND active AND qty >= $1 RETURNING *', [n, parseInt(g.productId, 10), w.biz.id])).rows[0];
      if (!gp) continue;
      await addTx(w, me, { kind: 'gift', wallet: 'cash', cur: gp.cur, amount: 0, product_id: gp.id, qty: n, cost_usd: usdOf(Number(gp.cost) * n, gp.cur, w.biz.rate), note: '🎁 ថែមជាមួយ #' + saleTx.id, ref: saleTx.id });
      out.push(n + ' × ' + gp.model);
    }
    return out;
  }
  route('post', '/api/biz/sell', 'sell', async (req, res, w, me, b) => {
    const p = (await pool.query('SELECT * FROM biz_products WHERE id = $1 AND biz_id = $2 AND active', [parseInt(b.productId, 10), w.biz.id])).rows[0];
    if (!p) return res.status(404).json({ success: false, msg: 'រកទំនិញមិនឃើញ' });
    if (Array.isArray(b.gifts)) for (const g of b.gifts) {         // 🎁 check the gifts are in stock before anything is written
      const gp = (await pool.query('SELECT qty, model FROM biz_products WHERE id = $1 AND biz_id = $2 AND active', [parseInt(g.productId, 10), w.biz.id])).rows[0];
      const need = (parseInt(g.qty, 10) || 0) + (gp && parseInt(g.productId, 10) === p.id ? (parseInt(b.qty, 10) || 1) : 0);
      if (!gp || gp.qty < need) return res.status(400).json({ success: false, msg: '🎁 ស្តុកមិនគ្រប់សម្រាប់ថែម' + (gp ? '៖ ' + gp.model + ' (នៅ ' + gp.qty + ')' : '') });
    }
    const ps = payParts(b, money(b.amount)), amount = partsSum(ps);
    if (isNaN(amount) || amount <= 0) return res.status(400).json({ success: false, msg: 'សូមដាក់ចំនួនលុយដែលទទួលបាន' });
    const scur = wc(b).cur;
    let imeis = [], qty = parseInt(b.qty, 10) || 0, costUsd = 0;
    const nSold = p.track_imei && Array.isArray(b.imeis) && b.imeis.filter(Boolean).length ? b.imeis.filter(Boolean).length : Math.max(1, qty);
    const full = Math.round(convCur(Number(p.price) * nSold, p.cur, scur, w.biz.rate) * 100) / 100, discount = Math.max(0, Math.round((full - amount) * 100) / 100);
    if (Number(p.price) > 0 && !discOk(w, discount, full)) return res.status(400).json({ success: false, msg: discMsg(w) });
    const dNote = discount > 0 && Number(p.price) > 0 ? ' · បញ្ចុះ ' + fmt(discount, scur) : '';
    if (p.track_imei) {
      imeis = [...new Set((Array.isArray(b.imeis) ? b.imeis : []).map((x) => String(x).replace(/\D/g, '')).filter(Boolean))].slice(0, 50);
    }
    if (p.track_imei && !imeis.length) {                                 // 📦 pieces put in without an IMEI: sold by number
      const inU = (await pool.query("SELECT COUNT(*)::int AS n FROM biz_units WHERE biz_id = $1 AND product_id = $2 AND status = 'in'", [w.biz.id, p.id])).rows[0].n;
      if (!(qty > 0)) return res.status(400).json({ success: false, msg: 'សូមជ្រើស IMEI ឬដាក់ចំនួន' });
      if (p.qty - inU < qty) return res.status(400).json({ success: false, msg: 'គ្មាន IMEI នៅសល់តែ ' + Math.max(0, p.qty - inU) + ' · សូមជ្រើស IMEI' });
    }
    if (p.track_imei && imeis.length) {
      const u = (await pool.query("UPDATE biz_units SET status = 'sold' WHERE biz_id = $1 AND product_id = $2 AND status = 'in' AND imei = ANY($3::text[]) RETURNING id, cost, from_pawn", [w.biz.id, p.id, imeis])).rows;
      if (u.length !== imeis.length) {                                   // somebody sold one of them a second ago: give them back
        if (u.length) await pool.query("UPDATE biz_units SET status = 'in' WHERE id = ANY($1::int[])", [u.map((x) => x.id)]);
        return res.status(400).json({ success: false, msg: 'IMEI ខ្លះមិនមាននៅក្នុងស្តុកទេ (អាចលក់រួចហើយ)' });
      }
      qty = u.length; costUsd = u.reduce((s, x) => s + usdOf(x.cost, p.cur, w.biz.rate), 0);
      const t = await addSplit(w, me, { kind: 'sale', cur: scur, product_id: p.id, qty, imeis, cost_usd: costUsd, note: clip(b.note, 200) + dNote, discount: Number(p.price) > 0 ? discount : 0 }, ps, 1);
      await pool.query('UPDATE biz_units SET sell_tx = $1 WHERE id = ANY($2::int[])', [t.id, u.map((x) => x.id)]);
      await pool.query('UPDATE biz_products SET qty = qty - $1, updated_at = NOW() WHERE id = $2', [qty, p.id]);
      const seller = await sellerOf(w, me, b.seller), pawnU = u.filter((x) => x.from_pawn), ownU = u.filter((x) => !x.from_pawn), share = (n) => amount * n / u.length;
      if (ownU.length) await commForSale(w, seller, p, t, share(ownU.length), ownU.reduce((s2, x) => s2 + usdOf(x.cost, p.cur, w.biz.rate), 0), ownU.length, false);
      if (pawnU.length) await commForSale(w, seller, p, t, share(pawnU.length), pawnU.reduce((s2, x) => s2 + usdOf(x.cost, p.cur, w.biz.rate), 0), pawnU.length, true);
      const gl = await giveGifts(w, me, t, b.gifts);
      tellOwner(w, me, '🛒 លក់ ' + p.model + ' · ' + fmt(amount, t.cur) + (gl.length ? ' · 🎁 ' + gl.join(', ') : ''));
      return res.json({ success: true, tx: t });
    }
    if (!(qty > 0)) return res.status(400).json({ success: false, msg: 'ចំនួនមិនត្រឹមត្រូវ' });
    const ok = (await pool.query('UPDATE biz_products SET qty = qty - $1, updated_at = NOW() WHERE id = $2 AND qty >= $1 RETURNING qty', [qty, p.id])).rows[0];
    if (!ok) return res.status(400).json({ success: false, msg: 'ស្តុកមិនគ្រប់ទេ (នៅសល់ ' + p.qty + ')' });
    costUsd = usdOf(Number(p.cost) * qty, p.cur, w.biz.rate);
    const t = await addSplit(w, me, { kind: 'sale', cur: scur, product_id: p.id, qty, cost_usd: costUsd, note: clip(b.note, 200) + dNote, discount: Number(p.price) > 0 ? discount : 0 }, ps, 1);
    await commForSale(w, await sellerOf(w, me, b.seller), p, t, amount, costUsd, qty, false);
    const gl = await giveGifts(w, me, t, b.gifts);
    tellOwner(w, me, '🛒 លក់ ' + qty + ' × ' + p.model + ' · ' + fmt(amount, t.cur) + (gl.length ? ' · 🎁 ' + gl.join(', ') : ''));
    res.json({ success: true, tx: t, left: ok.qty });
  });

  // ---------------- ➕➖ income / expense · 🔁 transfer · ✏️ owner sets the money ----------------
  route('post', '/api/biz/money', '', async (req, res, w, me, b) => {
    const kind = b.kind === 'income' ? 'income' : 'expense';
    if (!can(w, kind)) return res.status(403).json({ success: false, error: 'perm', msg: 'អ្នកមិនមានសិទ្ធិធ្វើការនេះទេ។ សូមសួរម្ចាស់ហាង។' });
    const amount = money(b.amount); if (isNaN(amount) || amount <= 0) return res.status(400).json({ success: false, msg: 'សូមដាក់ចំនួនលុយ' });
    const cat = clip(b.cat, 40) || 'ផ្សេងៗ';   // (409) no type list (emptied in settings) → "other", never stuck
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
  // 🏦 the owner's capital: money put INTO the shop (to buy stock, lend on pawn, …) or taken back out. Not income, not profit.
  route('post', '/api/biz/capital', 'owner', async (req, res, w, me, b) => {
    const out = b.dir === 'out', { wallet, cur } = wc(b), amount = money(b.amount);
    if (isNaN(amount) || amount <= 0) return res.status(400).json({ success: false, msg: 'សូមដាក់ចំនួនលុយ' });
    if (out) { const now = (await balances(w.biz.id))[wallet][cur]; if (amount > now) return res.status(400).json({ success: false, msg: 'លុយក្នុងកាបូបនេះមិនគ្រប់ទេ (មាន ' + fmt(now, cur) + ')' }); }
    const t = await addTx(w, me, { kind: out ? 'draw' : 'capital', wallet, cur, amount: out ? -amount : amount, note: b.note });
    res.json({ success: true, tx: t });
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
    let t = (await pool.query('SELECT * FROM biz_tx WHERE id = $1 AND biz_id = $2 AND NOT void', [parseInt(b.txId, 10), w.biz.id])).rows[0];
    if (!t) return res.status(400).json({ success: false, msg: 'បានលុបចោលរួចហើយ' });
    if (t.ref && t.ref !== t.id) t = (await pool.query('SELECT * FROM biz_tx WHERE id = $1 AND biz_id = $2', [t.ref, w.biz.id])).rows[0] || t;   // the second part of a payment → the record itself
    if (w.role !== 'owner') {                                             // 🔐 a helper only asks: the owner says yes (then it is cancelled) or no
      const open = (await pool.query("SELECT id FROM biz_void_requests WHERE biz_id = $1 AND tx_id = $2 AND status = 'pending'", [w.biz.id, t.id])).rows[0];
      if (open) return res.json({ success: true, pending: true });
      await pool.query('INSERT INTO biz_void_requests (biz_id, tx_id, reason, by_email) VALUES ($1, $2, $3, $4)', [w.biz.id, t.id, reason, norm(me)]);
      tellOwner(w, me, '🔐 ស្នើលុបកំណត់ត្រា #' + t.id + ' · ' + fmt(Math.abs(t.amount), t.cur) + ' · ' + reason + ' — សូមពិនិត្យនៅប្រព័ន្ធគ្រប់គ្រងហាង');
      return res.json({ success: true, pending: true });
    }
    const out = await doVoid(w, me, t, reason);
    if (out.error) return res.status(400).json({ success: false, msg: out.error });
    res.json({ success: true });
  });
  // 🔐 the owner: the helpers' cancel requests — see them, say yes or no
  route('get', '/api/biz/void-requests', 'owner', async (req, res, w) => {
    const r = (await pool.query(`SELECT q.*, t.kind, t.amount, t.cur, t.qty, t.imeis, t.note AS tx_note, t.created_at AS tx_at, t.actor_email, p.model FROM biz_void_requests q JOIN biz_tx t ON t.id = q.tx_id
      LEFT JOIN biz_products p ON p.id = t.product_id WHERE q.biz_id = $1 AND q.status = 'pending' ORDER BY q.id`, [w.biz.id])).rows;
    res.json({ success: true, requests: r, names: await names(r.map((x) => x.by_email).concat(r.map((x) => x.actor_email))) });
  });
  route('post', '/api/biz/void-decide', 'owner', async (req, res, w, me, b) => {
    const q = (await pool.query("SELECT * FROM biz_void_requests WHERE id = $1 AND biz_id = $2 AND status = 'pending'", [parseInt(b.id, 10), w.biz.id])).rows[0];
    if (!q) return res.status(400).json({ success: false, msg: 'បានសម្រេចរួចហើយ' });
    if (b.ok === true) {
      const t = (await pool.query('SELECT * FROM biz_tx WHERE id = $1 AND biz_id = $2 AND NOT void', [q.tx_id, w.biz.id])).rows[0];
      if (t) { const out = await doVoid(w, q.by_email, t, q.reason + ' · ✅ ម្ចាស់យល់ព្រម'); if (out.error) return res.status(400).json({ success: false, msg: out.error }); }
    }
    await pool.query('UPDATE biz_void_requests SET status = $1, decided_by = $2, decided_at = NOW() WHERE id = $3', [b.ok === true ? 'approved' : 'rejected', norm(me), q.id]);
    log(w.biz.id, me, b.ok === true ? 'void_ok' : 'void_no', '#' + q.tx_id + ' · ' + q.reason);
    res.json({ success: true });
  });
  async function doVoid(w, me, t, reason) {
    if (['pawn_out', 'pawn_back', 'pawn_int'].includes(t.kind)) return { error: 'កំណត់ត្រាបញ្ចាំ កែនៅក្នុងផ្ទាំង 💸 បញ្ចាំ' };
    if (t.kind === 'rep_cost') return { error: 'ថ្លៃជួសជុល កែនៅក្នុងផ្ទាំង 🛠 ជួសជុល' };
    if (['move_out', 'move_in', 'money_out', 'money_in'].includes(t.kind)) return { error: 'ការផ្ទេររវាងសាខា លុបចោលមិនបានទេ។ សូមផ្ទេរត្រឡប់វិញ។' };
    if (t.kind === 'buy' && t.product_id) {                                    // stock bought in goes out again (only if it is still there)
      if ((t.imeis || []).length) {
        const n = (await pool.query("SELECT COUNT(*)::int AS n FROM biz_units WHERE buy_tx = $1 AND status = 'in'", [t.id])).rows[0].n;
        if (n !== t.imeis.length) return { error: 'គ្រឿងខ្លះពីការទិញនេះ លក់ចេញហើយ។ សូមលុបចោលការលក់នោះមុន។' };
        await pool.query("DELETE FROM biz_units WHERE buy_tx = $1 AND status = 'in'", [t.id]);
      }
      const ok = (await pool.query('UPDATE biz_products SET qty = qty - $1 WHERE id = $2 AND qty >= $1 RETURNING id', [t.qty, t.product_id])).rows[0];
      if (!ok) return { error: 'ស្តុកមិនគ្រប់ ដើម្បីលុបចោលការទិញនេះទេ' };
    }
    if (t.kind === 'sale' && t.product_id) {                                   // what was sold comes back into stock
      await pool.query('UPDATE biz_products SET qty = qty + $1 WHERE id = $2', [t.qty, t.product_id]);
      await pool.query("UPDATE biz_units SET status = 'in', sell_tx = NULL WHERE sell_tx = $1", [t.id]);
      const gifts = (await pool.query("UPDATE biz_tx SET void = TRUE, void_by = $1, void_reason = $2, void_at = NOW() WHERE biz_id = $3 AND kind = 'gift' AND ref = $4 AND NOT void RETURNING product_id, qty", [norm(me), reason, w.biz.id, t.id])).rows;
      for (const g of gifts) if (g.product_id) await pool.query('UPDATE biz_products SET qty = qty + $1 WHERE id = $2', [g.qty, g.product_id]);   // 🎁 its gifts come back too
      await pool.query('UPDATE biz_comm SET void = TRUE WHERE biz_id = $1 AND tx_id = $2', [w.biz.id, t.id]);   // 💰 no sale, no commission
    }
    if (t.kind === 'part_own') return { error: 'គ្រឿងប្រើក្នុងការជួសជុល កែនៅក្នុងផ្ទាំង 🛠 ជួសជុល' };
    if ((t.kind === 'gift' || t.kind === 'part_cust') && t.product_id) await pool.query('UPDATE biz_products SET qty = qty + $1 WHERE id = $2', [t.qty, t.product_id]);
    await pool.query('UPDATE biz_tx SET void = TRUE, void_by = $1, void_reason = $2, void_at = NOW() WHERE biz_id = $3 AND (id = $4 OR (ref IS NOT NULL AND ref = $5))', [norm(me), reason, w.biz.id, t.id, t.ref || -1]);
    tellOwner(w, me, '✖ បានលុបចោលកំណត់ត្រា #' + t.id + ' · ' + fmt(Math.abs(t.amount), t.cur) + ' · ' + reason);
    if (t.cat === EXT_CAT) {   // 🏍 a payment to an outside technician cancelled: the jobs are owed again — they are told
      const rs = (await pool.query("SELECT works FROM biz_repairs WHERE biz_id = $1 AND works @> $2::jsonb", [w.biz.id, JSON.stringify([{ paid_tx: t.id }])])).rows;
      tellExt(w, me, [].concat(...rs.map((r) => r.works.filter((e) => e.paid_tx === t.id).map((e) => e.by))), '⚠️ ការទូទាត់ ' + fmt(Math.abs(t.amount), t.cur) + ' ត្រូវបានលុបចោល (' + reason + ')។ ការងារទាំងនោះត្រឡប់ជា ⏳ មិនទាន់ទូទាត់ វិញ។');
    }
    await pool.query("UPDATE biz_void_requests SET status = 'approved', decided_by = $1, decided_at = NOW() WHERE biz_id = $2 AND tx_id = $3 AND status = 'pending'", [norm(me), w.biz.id, t.id]);
    return {};
  }

  // ---------------- 🧾 history · 📊 report ----------------
  route('get', '/api/biz/tx', '', async (req, res, w, me) => {
    const before = parseInt(req.query.before, 10), mineOnly = !can(w, 'money');           // a helper without "money" sees only their own records
    const r = (await pool.query(`SELECT t.*, p.model, p.brand, EXISTS (SELECT 1 FROM biz_void_requests q WHERE q.tx_id = t.id AND q.status = 'pending') AS void_pending FROM biz_tx t LEFT JOIN biz_products p ON p.id = t.product_id
      WHERE t.biz_id = $1 ${before > 0 ? 'AND t.id < ' + before : ''} ${mineOnly ? 'AND t.actor_email = $2' : 'AND $2::text IS NOT NULL'} ORDER BY t.id DESC LIMIT 50`, [w.biz.id, norm(me)])).rows;
    if (!seeCost(w)) r.forEach((x) => { delete x.cost_usd; });
    res.json({ success: true, tx: r, names: await names(r.map((x) => x.actor_email).concat(r.map((x) => x.void_by)).filter(Boolean)) });
  });
  // 👥 what one person did on one day (the owner checks the staff): every record with its exact time, cancels, changes, repairs, pawns
  route('get', '/api/biz/staff-activity', 'owner', async (req, res, w, me) => {
    const mid = parseInt(req.query.memberId, 10);
    const who = mid > 0 ? ((await pool.query('SELECT email FROM biz_members WHERE id = $1 AND biz_id = $2', [mid, w.biz.id])).rows[0] || {}).email : norm(me);
    if (!who) return res.status(404).json({ success: false });
    const dayQ = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day || '')) ? String(req.query.day) : kToday();
    const span = "($3::date AT TIME ZONE 'Asia/Phnom_Penh') AND (($3::date + 1) AT TIME ZONE 'Asia/Phnom_Penh')";
    const tx = (await pool.query(`SELECT t.*, p.model, p.brand FROM biz_tx t LEFT JOIN biz_products p ON p.id = t.product_id
      WHERE t.biz_id = $1 AND (t.actor_email = $2 OR t.void_by = $2) AND (t.created_at BETWEEN ${span} OR t.void_at BETWEEN ${span}) ORDER BY t.id`, [w.biz.id, who, dayQ])).rows;
    const logs = (await pool.query(`SELECT * FROM biz_logs WHERE biz_id = $1 AND actor_email = $2 AND at BETWEEN ${span} ORDER BY id`, [w.biz.id, who, dayQ])).rows;
    const reps = (await pool.query(`SELECT id, model, status, created_by, done_by, picked_by, created_at, done_at, picked_at FROM biz_repairs WHERE biz_id = $1 AND $2 IN (created_by, done_by, picked_by)
      AND (created_at BETWEEN ${span} OR done_at BETWEEN ${span} OR picked_at BETWEEN ${span})`, [w.biz.id, who, dayQ])).rows;
    const sum = { sales: 0, sales_khr: 0, sales_usd: 0, records: 0, voids: 0, late: 0 };
    tx.forEach((t) => {
      if (t.actor_email === who) { sum.records++; if (t.kind === 'sale' && !t.void) { sum.sales++; sum['sales_' + t.cur] += Number(t.amount); } }
      if (t.void_by === who) sum.voids++;
      const h = new Date(new Date(t.created_at).getTime() + 7 * 3600e3).getUTCHours(); if (h >= 22 || h < 5) sum.late++;   // 🌙 records late at night
    });
    res.json({ success: true, day: dayQ, who: (await names([who]))[who] || '', tx, logs, repairs: reps, sum, names: await names(tx.map((x) => x.void_by).filter(Boolean)) });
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
      COALESCE(SUM(cost_usd), 0) AS cost_usd, COALESCE(SUM(qty), 0) AS qty, COUNT(*) FILTER (WHERE NOT (kind = 'sale' AND product_id IS NULL)) AS n, COALESCE(SUM(discount), 0) AS disc FROM biz_tx WHERE biz_id = $1 AND NOT void AND ${where} GROUP BY kind, cur`, params)).rows;
    const out = { sale: { khr: 0, usd: 0, n: 0, qty: 0 }, income: { khr: 0, usd: 0 }, expense: { khr: 0, usd: 0 }, buy: { khr: 0, usd: 0 }, repair: { khr: 0, usd: 0 }, pawn_int: { khr: 0, usd: 0 },
      pawn_out: { khr: 0, usd: 0 }, pawn_back: { khr: 0, usd: 0 }, capital: { khr: 0, usd: 0 }, draw: { khr: 0, usd: 0 }, profit_usd: 0, sales_usd: 0, cost_usd: 0, inc_usd: 0, exp_usd: 0 };
    r.forEach((x) => {
      const k = x.kind;
      if (k === 'gift' || k === 'part_cust') {                              // 🎁 given free · 🔩 parts from stock used for customers: their cost comes off the profit
        out.exp_usd += Number(x.cost_usd); out[k] = out[k] || { usd: 0, qty: 0 }; out[k].usd = Math.round((out[k].usd + Number(x.cost_usd)) * 100) / 100; out[k].qty += Number(x.qty); return;
      }
      if (Number(x.disc) > 0) { out.disc = out.disc || { khr: 0, usd: 0 }; out.disc[x.cur] += Number(x.disc); }   // 💸 discounts given
      if (!out[k] || !(x.cur in out[k])) return;
      out[k][x.cur] = Math.abs(Number(x.s));
      if (k === 'repair' || k === 'pawn_int') out.inc_usd += Number(x.s_usd);         // repair work and pawn interest are earnings too
      if (k === 'sale') { out.sale.n += Number(x.n); out.sale.qty += Number(x.qty); out.sales_usd += Number(x.s_usd); out.cost_usd += Number(x.cost_usd); }
      if (k === 'income') out.inc_usd += Number(x.s_usd);
      if (k === 'expense') out.exp_usd += Math.abs(Number(x.s_usd));
    });
    // 🏦 all the capital put in so far (minus what was taken back), from the very first day
    const cap = (await pool.query("SELECT cur, COALESCE(SUM(amount), 0) AS s FROM biz_tx WHERE biz_id = $1 AND NOT void AND kind IN ('capital', 'draw') GROUP BY cur", [b.id])).rows;
    out.capital_all = { khr: 0, usd: 0 }; cap.forEach((x) => { if (x.cur in out.capital_all) out.capital_all[x.cur] = Number(x.s); });
    // 💰 staff commission earned in this time: it comes off the profit now (paying it later is not counted again)
    const cm = (await pool.query(`SELECT cur, COALESCE(SUM(amount), 0) AS s FROM biz_comm WHERE biz_id = $1 AND NOT void AND ${where} GROUP BY cur`, params)).rows;
    const cp = (await pool.query(`SELECT COALESCE(SUM(-amount / CASE WHEN cur = 'usd' THEN 1 ELSE rate END), 0) AS s FROM biz_tx WHERE biz_id = $1 AND NOT void AND kind = 'expense' AND cat = '${COMM_CAT}' AND ${where}`, params)).rows[0];
    out.comm = { khr: 0, usd: 0 }; cm.forEach((x) => { if (x.cur in out.comm) out.comm[x.cur] = Number(x.s); });
    out.exp_usd += out.comm.usd + out.comm.khr / (b.rate || 4100) - Number(cp.s || 0);
    // 🏍 outside technicians: what is still owed to them now — shown only; it comes off the profit when it is PAID (an expense, like the others)
    const ew = (await pool.query(`SELECT r.cur, COALESCE(SUM((e->>'amount')::numeric), 0) AS s FROM biz_repairs r, jsonb_array_elements(r.works) e
      WHERE r.biz_id = $1 AND e->>'owe' = 'true' AND e->>'paid_at' IS NULL GROUP BY r.cur`, [b.id])).rows;
    out.ext_owed = { khr: 0, usd: 0 }; ew.forEach((x) => { if (x.cur in out.ext_owed) out.ext_owed[x.cur] = Number(x.s); });
    out.gross_usd = Math.round((out.sales_usd - out.cost_usd) * 100) / 100;                  // profit from goods sold
    out.profit_usd = Math.round((out.gross_usd + out.inc_usd - out.exp_usd) * 100) / 100;     // after other income and expenses
    if (span !== 'day') {
      out.top = (await pool.query(`SELECT p.model, SUM(t.qty)::int AS qty FROM biz_tx t JOIN biz_products p ON p.id = t.product_id WHERE t.biz_id = $1 AND t.kind = 'sale' AND NOT t.void AND ${where.replace(/created_at/g, 't.created_at')}
        GROUP BY p.model ORDER BY qty DESC LIMIT 10`, params)).rows;
      out.exp_by = (await pool.query(`SELECT cat, cur, SUM(-amount) AS s FROM biz_tx WHERE biz_id = $1 AND kind = 'expense' AND NOT void AND cat IS DISTINCT FROM '${COMM_CAT}' AND ${where} GROUP BY cat, cur ORDER BY s DESC`, params)).rows;
    }
    return out;
  }
  route('get', '/api/biz/report', 'money', async (req, res, w, me) => {
    const span = ['day', 'month', 'range'].includes(req.query.span) ? req.query.span : 'month';
    const d = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) ? x : null);
    if (span === 'range' && !(d(req.query.from) && d(req.query.to))) return res.status(400).json({ success: false });
    if (req.query.all === '1' && w.role === 'owner') {           // 📊 every branch together (the owner)
      const owns = (await pool.query(ownedSql, [norm(me)])).rows;
      let tot = null; const bal = { cash: { khr: 0, usd: 0 }, bank: { khr: 0, usd: 0 } }, low = [], per = [];
      const add = (a, b) => { Object.keys(b).forEach((k) => { if (typeof b[k] === 'number') a[k] = Math.round(((a[k] || 0) + b[k]) * 100) / 100; else if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])) add(a[k] = a[k] || {}, b[k]); }); };
      const merge = (a, b, key, val) => { (b || []).forEach((x) => { const f = a.find((y) => key.every((k) => y[k] === x[k])); if (f) f[val] = Number(f[val]) + Number(x[val]); else a.push(Object.assign({}, x)); }); };
      for (const o of owns) {
        const r = await report(o, span, d(req.query.from), d(req.query.to)), b = await balances(o.id);
        per.push({ id: o.id, name: o.name, profit_usd: r.profit_usd, sales_usd: Math.round(r.sales_usd * 100) / 100 });
        if (!tot) tot = JSON.parse(JSON.stringify(r)); else { const t2 = tot.top || [], e2 = tot.exp_by || []; add(tot, r); merge(t2, r.top, ['model'], 'qty'); merge(e2, r.exp_by, ['cat', 'cur'], 's'); tot.top = t2.sort((x, y) => y.qty - x.qty).slice(0, 10); tot.exp_by = e2; }
        add(bal, b);
        (await pool.query('SELECT model, qty, low FROM biz_products WHERE biz_id = $1 AND active AND low > 0 AND qty <= low ORDER BY qty LIMIT 10', [o.id])).rows.forEach((x) => low.push(Object.assign(x, { model: o.name + ' · ' + x.model })));
      }
      if (tot) tot.capital_all = owns.length ? tot.capital_all : { khr: 0, usd: 0 };
      return res.json({ success: true, all: true, report: tot, low, balances: bal, branches: per });
    }
    const low = (await pool.query('SELECT model, qty, low FROM biz_products WHERE biz_id = $1 AND active AND low > 0 AND qty <= low ORDER BY qty LIMIT 30', [w.biz.id])).rows;
    const rp = await report(w.biz, span, d(req.query.from), d(req.query.to));
    res.json({ success: true, report: seeCost(w) ? rp : noCostReport(rp), low, balances: await balances(w.biz.id) });
  });

  // ---------------- 👥 helpers and what each may do (owner) ----------------
  route('get', '/api/biz/members', 'owner', async (req, res, w) => {
    const r = (await pool.query('SELECT id, email, name, perms, pay, added_at FROM biz_members WHERE biz_id = $1 ORDER BY id', [w.biz.id])).rows;
    const pub = (await mainPool.query('SELECT LOWER(email) AS e, public_id FROM users WHERE LOWER(email) = ANY($1::text[])', [r.map((x) => x.email)]).catch(() => ({ rows: [] }))).rows;
    r.forEach((x) => { const p = pub.find((y) => y.e === x.email); x.public_id = p ? p.public_id : ''; delete x.email; });
    res.json({ success: true, members: r, limit: await staffLimit(w.biz), perms: PERMS });
  });
  route('post', '/api/biz/member-add', 'owner', async (req, res, w, me, b) => {
    const whoIs = String(b.who || '').trim();
    const u = /^\d{15}$/.test(whoIs) ? (await mainPool.query('SELECT email, first_name, last_name FROM users WHERE public_id = $1', [whoIs])).rows[0]
      : /@/.test(whoIs) ? (await mainPool.query('SELECT email, first_name, last_name FROM users WHERE LOWER(email) = LOWER($1)', [whoIs])).rows[0] : null;
    if (!u) return res.status(404).json({ success: false, msg: 'រកគណនីនេះមិនឃើញ។ សូមដាក់លេខ ID CamFeed 15 ខ្ទង់។' });
    if (norm(u.email) === norm(me)) return res.status(400).json({ success: false, msg: 'នេះជាគណនីរបស់អ្នកផ្ទាល់' });
    const n = (await pool.query('SELECT COUNT(*)::int AS n FROM biz_members WHERE biz_id = $1', [w.biz.id])).rows[0].n;
    const lim = await staffLimit(w.biz);
    if (n >= lim) return res.status(402).json({ success: false, error: 'plan', msg: 'សាខានេះបន្ថែមបុគ្គលិកបាន ' + lim + ' នាក់។ បើចង់បានច្រើនជាងនេះ សូមជ្រើសកញ្ចប់សាខាធំជាងនេះ ឬទាក់ទង CamFeed។' });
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
    const x = (await pool.query('SELECT * FROM biz_members WHERE id = $1 AND biz_id = $2', [parseInt(b.memberId, 10), w.biz.id])).rows[0];
    if (x) {   // 🏍 still owed money: pay first (else the outside technician loses it and cannot see their jobs any more)
      const left = (await extJobs(w, x.email)).reduce((a, j) => { a[j.cur] = (a[j.cur] || 0) + j.left; return a; }, {});
      const txt = ['khr', 'usd'].filter((c) => left[c] > 0).map((c) => fmt(left[c], c)).join(' + ');
      if (txt) return res.status(400).json({ success: false, msg: '🏍 ហាងនៅជំពាក់ជាងនេះ ' + txt + '។ សូមទូទាត់ឲ្យគាត់សិន ទើបដកចេញបាន។' });
    }
    const m = (await pool.query('DELETE FROM biz_members WHERE id = $1 AND biz_id = $2 RETURNING name', [parseInt(b.memberId, 10), w.biz.id])).rows[0];
    if (m) log(w.biz.id, me, 'member_remove', m.name);
    if (m && x && x.pay && x.pay.ext) tellExt(w, me, [x.email], 'ℹ️ ហាងបានដកអ្នកចេញពីបុគ្គលិក។ គ្មានលុយជំពាក់អ្នកនៅសល់ទេ។');
    res.json({ success: true });
  });

  // ================= 💸 PAWN =================
  // 💸 interest a day by the size of the loan (in riel; a $ loan is counted in riel at the shop's rate). The owner changes them at will.
  //    from ≤ principal < to (to 0 = no top) · kind 'fix' = riel a day · 'pct' = % of the principal a day
  const PAWN_RULES = [{ from: 0, to: 40000, kind: 'fix', v: 1500 }, { from: 40000, to: 200000, kind: 'fix', v: 2000 }, { from: 200000, to: 0, kind: 'pct', v: 2 }];
  const PAWN_DEF = { on: false, rate: 2000, cur: 'khr', days: 10, min: 3, lockRate: false, rules: PAWN_RULES };
  function ruleRate(cfg, principal, cur, bizRate) {          // the interest a day the rules give (null = no rule fits: the shop's single rate)
    const rules = Array.isArray(cfg.rules) ? cfg.rules : [];
    const r0 = cur === 'usd' ? principal * (bizRate || 4100) : principal;
    const r = rules.find((x) => r0 >= Number(x.from || 0) && (!(Number(x.to) > 0) || r0 < Number(x.to)));
    if (!r) return null;
    let khr = r.kind === 'pct' ? r0 * Number(r.v) / 100 : Number(r.v);
    khr = Math.round(khr / 100) * 100;                         // to 100 riel
    return cur === 'usd' ? Math.round(khr / (bizRate || 4100) * 100) / 100 : khr;
  }
  const pawnCfg = (b) => Object.assign({}, PAWN_DEF, b.pawn || {}, { on: feats(b).pawn });
  const kToday = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);              // today in Cambodia (YYYY-MM-DD)
  const addDays = (d, n) => { const x = new Date(String(d).slice(0, 10) + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const daysBetween = (a, b) => Math.round((new Date(String(b).slice(0, 10) + 'T00:00:00Z') - new Date(String(a).slice(0, 10) + 'T00:00:00Z')) / 864e5);
  const dstr = (d) => (d instanceof Date ? new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10) : String(d).slice(0, 10));
  // what a pawn owes today: days counted (never less than the shop's minimum), interest so far, minus what was paid
  function pawnNow(p, asOf) {
    const start = dstr(p.start_day), due = dstr(p.due_day), today = asOf || kToday();   // asOf: (377) a redeem written down a few days late
    const days = Math.max(daysBetween(start, today), 0), counted = Math.max(days, p.min_days || 0);
    const interest = Math.round(counted * Number(p.rate) * 100) / 100, paid = Number(p.interest_paid);
    const left = Math.max(0, Math.round((interest - paid) * 100) / 100);
    return Object.assign({}, p, { start_day: start, due_day: due, days, counted, interest, left, total: Math.round((Number(p.principal) + left) * 100) / 100,
      overdue: p.status === 'open' && today > due, late_days: p.status === 'open' ? Math.max(0, daysBetween(due, today)) : 0 });
  }
  const pawnOn = (w, res) => { if (!pawnCfg(w.biz).on) { res.status(400).json({ success: false, msg: 'ម្ចាស់ហាងមិនទាន់បើកមុខងារបញ្ចាំទេ' }); return false; } return true; };

  route('get', '/api/biz/pawns', 'pawn', async (req, res, w) => {
    const f = ['open', 'overdue', 'redeemed', 'forfeit', 'all'].includes(req.query.f) ? req.query.f : 'open';
    const q = String(req.query.q || '').trim().slice(0, 40);
    const where = f === 'all' ? '' : f === 'overdue' ? "AND status = 'open' AND due_day < $2::date" : "AND status = '" + f + "'";
    const params = [w.biz.id]; if (f === 'overdue') params.push(kToday());
    let sql = `SELECT * FROM biz_pawns WHERE biz_id = $1 ${where}`;
    if (q) { params.push('%' + q.replace(/[\\%_]/g, '') + '%'); sql += ` AND (imei LIKE $${params.length} OR LOWER(model) LIKE LOWER($${params.length}) OR LOWER(cust_name) LIKE LOWER($${params.length}) OR cust_phone LIKE $${params.length})`; }
    const r = (await pool.query(sql + ' ORDER BY ' + (f === 'open' || f === 'overdue' ? 'due_day, id' : 'id DESC') + ' LIMIT 300', params)).rows.map(pawnNow);
    const tot = (await pool.query(`SELECT cur, COUNT(*)::int AS n, SUM(principal) AS p, SUM(CASE WHEN due_day < $2::date THEN 1 ELSE 0 END)::int AS late FROM biz_pawns WHERE biz_id = $1 AND status = 'open' GROUP BY cur`, [w.biz.id, kToday()])).rows;
    res.json({ success: true, pawns: r, totals: tot, cfg: pawnCfg(w.biz), today: kToday(), names: await names(r.map((x) => x.created_by)) });
  });
  route('get', '/api/biz/pawn', 'pawn', async (req, res, w) => {
    const p = (await pool.query('SELECT * FROM biz_pawns WHERE id = $1 AND biz_id = $2', [parseInt(req.query.id, 10), w.biz.id])).rows[0];
    if (!p) return res.status(404).json({ success: false });
    const pays = (await pool.query('SELECT * FROM biz_pawn_pay WHERE pawn_id = $1 ORDER BY id', [p.id])).rows;
    res.json({ success: true, pawn: pawnNow(p), pays, names: await names(pays.map((x) => x.actor_email).concat([p.created_by, p.closed_by]).filter(Boolean)) });
  });
  route('post', '/api/biz/pawn-new', 'pawn', async (req, res, w, me, b) => {
    if (!pawnOn(w, res)) return;
    const cfg = pawnCfg(w.biz), model = clip(b.model, 100);
    if (!model) return res.status(400).json({ success: false, msg: 'សូមដាក់ម៉ូដែលទូរសព្ទ' });
    const principal = money(b.principal); if (isNaN(principal) || principal <= 0) return res.status(400).json({ success: false, msg: 'សូមដាក់ប្រាក់ដើម' });
    const cur = b.cur === 'usd' ? 'usd' : b.cur === 'khr' ? 'khr' : cfg.cur;
    const auto = ruleRate(cfg, principal, cur, w.biz.rate);
    let rate = money(b.rate); if (cfg.lockRate && w.role !== 'owner') rate = auto != null ? auto : Number(cfg.rate);
    if ((b.rate == null || b.rate === '') && auto != null) rate = auto;
    if (isNaN(rate) || rate <= 0) return res.status(400).json({ success: false, msg: 'សូមដាក់ការប្រាក់មួយថ្ងៃ' });
    // a riel number put on a $ pawn (2,000 instead of $0.50…): more than 10% of the loan a day is surely a mistake
    if (rate > principal * 0.1) return res.status(400).json({ success: false, msg: 'ការប្រាក់មួយថ្ងៃ ' + fmt(rate, cur) + ' ខ្ពស់ពេកសម្រាប់ប្រាក់ដើម ' + fmt(principal, cur) + '។ សូមពិនិត្យរូបិយប័ណ្ណ ($ ឬ ៛)។' });
    const days = Math.min(365, Math.max(1, parseInt(b.days, 10) || cfg.days));
    const imei = String(b.imei || '').replace(/\D/g, '').slice(0, 20);
    if (imei) { const dup = (await pool.query("SELECT id FROM biz_pawns WHERE biz_id = $1 AND imei = $2 AND status = 'open'", [w.biz.id, imei])).rows[0]; if (dup) return res.status(400).json({ success: false, msg: 'IMEI នេះកំពុងបញ្ចាំរួចហើយ (#' + dup.id + ')' }); }
    // 📅 the day the pawn began: today, or an older day (a pawn taken before the shop used CamFeed)
    const today = kToday(), want = /^\d{4}-\d{2}-\d{2}$/.test(String(b.start || '')) ? String(b.start) : today;
    if (want > today) return res.status(400).json({ success: false, msg: 'ថ្ងៃចាប់ផ្ដើមមិនអាចលើសថ្ងៃនេះទេ' });
    if (daysBetween(want, today) > 1100) return res.status(400).json({ success: false, msg: 'ថ្ងៃចាប់ផ្ដើមចាស់ពេក' });
    const start = want, old = start < today, wallet = WALLETS.includes(b.wallet) ? b.wallet : 'cash';
    // an old pawn: its money left the drawer long ago, so nothing is taken from the wallet now (unless asked)
    const take = !old || b.takeMoney === true;
    const paidBefore = old ? Math.max(0, money(b.paid_before || 0) || 0) : 0;      // interest the customer already paid before (no money moves now)
    const t = take ? await addTx(w, me, { kind: 'pawn_out', wallet, cur, amount: -principal, note: 'បញ្ចាំ ' + model + (imei ? ' · ' + imei : '') + (b.cust_name ? ' · ' + b.cust_name : '') + (old ? ' · ចាប់ពី ' + start : '') }) : { id: null };
    const p = (await pool.query(`INSERT INTO biz_pawns (biz_id, cust_name, cust_phone, model, color, imei, note, principal, cur, rate, min_days, start_day, due_day, out_tx, created_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING *`,
      [w.biz.id, clip(b.cust_name, 80), clip(b.cust_phone, 30), model, clip(b.color, 40), imei, clip((old && !take ? '📅 បញ្ចាំពីមុន · ' : '') + clip(b.note, 280), 300), principal, cur, rate, Math.max(0, parseInt(cfg.min, 10) || 0), start, addDays(start, days + Math.floor(paidBefore / rate)), t.id, norm(me)])).rows[0];
    if (paidBefore > 0) await pool.query('UPDATE biz_pawns SET interest_paid = $1 WHERE id = $2', [paidBefore, p.id]);
    if (paidBefore > 0) p.interest_paid = paidBefore;
    tellOwner(w, me, '💸 ទទួលបញ្ចាំ ' + model + ' · ' + fmt(principal, cur));
    res.json({ success: true, pawn: pawnNow(p) });
  });
  // 💵 interest paid: the due day moves on by the days it covers (paid ÷ interest a day)
  route('post', '/api/biz/pawn-interest', 'pawn', async (req, res, w, me, b) => {
    const p = (await pool.query("SELECT * FROM biz_pawns WHERE id = $1 AND biz_id = $2 AND status = 'open'", [parseInt(b.pawnId, 10), w.biz.id])).rows[0];
    if (!p) return res.status(400).json({ success: false, msg: 'រកការបញ្ចាំនេះមិនឃើញ (អាចលស់រួចហើយ)' });
    const ps = payParts(b, money(b.amount)), amount = partsSum(ps); if (isNaN(amount) || amount <= 0) return res.status(400).json({ success: false, msg: 'សូមដាក់ចំនួនលុយ' });
    const add = Math.floor(amount / Number(p.rate) + 1e-9), due = addDays(dstr(p.due_day), add);
    const t = await addSplit(w, me, { kind: 'pawn_int', cur: p.cur, note: 'ការប្រាក់បញ្ចាំ #' + p.id + ' ' + p.model + ' · +' + add + ' ថ្ងៃ' }, ps, 1);
    await pool.query('UPDATE biz_pawns SET interest_paid = interest_paid + $1, due_day = $2 WHERE id = $3', [amount, due, p.id]);
    await pool.query('INSERT INTO biz_pawn_pay (pawn_id, biz_id, kind, amount, days_added, due_after, tx_id, actor_email) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [p.id, w.biz.id, 'interest', amount, add, due, t.id, norm(me)]);
    await commForInterest(w, p, t.id, amount);
    tellOwner(w, me, '💵 ការប្រាក់បញ្ចាំ ' + p.model + ' · ' + fmt(amount, p.cur));
    res.json({ success: true, days_added: add, due });
  });
  // 🔓 redeemed: principal + the interest still owed come in
  route('post', '/api/biz/pawn-redeem', 'pawn', async (req, res, w, me, b) => {
    const p0 = (await pool.query("SELECT * FROM biz_pawns WHERE id = $1 AND biz_id = $2 AND status = 'open'", [parseInt(b.pawnId, 10), w.biz.id])).rows[0];
    if (!p0) return res.status(400).json({ success: false, msg: 'រកការបញ្ចាំនេះមិនឃើញ (អាចលស់រួចហើយ)' });
    // 📅 (377) the day the customer REALLY redeemed (written down late, e.g. after the day's report): the interest is counted to
    // that day and the money goes into that day's report. At most 7 days back, never before the pawn day.
    const today = kToday();
    let day = /^\d{4}-\d{2}-\d{2}$/.test(String(b.day || '')) ? String(b.day) : today;
    if (day > today || day < dstr(p0.start_day) || daysBetween(day, today) > 7) return res.status(400).json({ success: false, msg: 'ថ្ងៃលស់មិនត្រឹមត្រូវ (ថយក្រោយបានយូរបំផុត 7 ថ្ងៃ)' });
    const late = day !== today;
    const p = pawnNow(p0, day);
    // 💸 what the customer really paid (a discount when they ask) — in one wallet, or part cash part bank
    const want = b.received != null && b.received !== '' ? money(b.received) : p.total;
    const ps = payParts(b, want), got = partsSum(ps);
    if (isNaN(got) || got < 0) return res.status(400).json({ success: false, msg: 'ចំនួនលុយមិនត្រឹមត្រូវ' });
    if (got > p.total + 0.01) return res.status(400).json({ success: false, msg: 'លុយដែលដាក់ ' + fmt(got, p.cur) + ' លើសចំនួនត្រូវបង់ ' + fmt(p.total, p.cur) + ' (លើស ' + fmt(Math.round((got - p.total) * 100) / 100, p.cur) + ')។ សូមដាក់មិនឲ្យលើស ' + fmt(p.total, p.cur) + '។' });
    const disc = Math.max(0, Math.round((p.total - got) * 100) / 100);
    if (!discOk(w, disc, p.total)) return res.status(400).json({ success: false, msg: discMsg(w) });
    const lock = (await pool.query("UPDATE biz_pawns SET status = 'redeemed', closed_by = $1, closed_at = " + (late ? "$3::timestamptz" : 'NOW()') + " WHERE id = $2 AND status = 'open' RETURNING id", late ? [norm(me), p0.id, day + 'T12:00:00+07:00'] : [norm(me), p0.id])).rows[0];
    if (!lock) return res.status(400).json({ success: false, msg: 'បានលស់រួចហើយ' });
    // the discount comes off the interest first, then (if more) off the principal
    const intIn = Math.max(0, Math.round((p.left - disc) * 100) / 100), backIn = Math.round((Number(p.principal) - Math.max(0, disc - p.left)) * 100) / 100;
    const left = ps.map((x) => Object.assign({}, x)), chunks = [];
    const take = (kind, amt) => { let need = amt; for (const x of left) { if (need <= 0.0001) break; const a = Math.min(x.amount, need); if (a > 0) { chunks.push({ kind, wallet: x.wallet, amount: Math.round(a * 100) / 100 }); x.amount -= a; need -= a; } } };
    take('pawn_back', backIn); take('pawn_int', intIn);
    const dmy = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
    const dNote = (disc > 0 ? ' · បញ្ចុះ ' + fmt(disc, p.cur) : '') + (late ? ' · លស់ថ្ងៃ ' + dmy(day) + ' (កត់ថ្ងៃ ' + dmy(today) + ')' : '');
    let main = null;
    for (const c of chunks) {
      const t = await addTx(w, me, { kind: c.kind, wallet: c.wallet, cur: p.cur, amount: c.amount, ref: main ? main.id : null, at: late ? day + 'T12:00:00+07:00' : null,
        note: (c.kind === 'pawn_back' ? 'លស់ #' + p.id + ' ' + p.model : 'ការប្រាក់លស់ #' + p.id + ' · ' + p.counted + ' ថ្ងៃ') + (main ? '' : dNote) + (ps.length > 1 ? ' · ' + (c.wallet === 'bank' ? '🏦' : '💵') : '') });
      if (!main) main = t;
    }
    if (main && chunks.length > 1) await pool.query('UPDATE biz_tx SET ref = id WHERE id = $1', [main.id]);
    if (main && disc > 0) await pool.query('UPDATE biz_tx SET discount = $1 WHERE id = $2', [disc, main.id]);
    await pool.query('INSERT INTO biz_pawn_pay (pawn_id, biz_id, kind, amount, tx_id, actor_email) VALUES ($1, $2, $3, $4, $5, $6)', [p.id, w.biz.id, 'redeem', got, main ? main.id : null, norm(me)]);
    await commForInterest(w, p0, main ? main.id : null, intIn);
    tellOwner(w, me, '🔓 លស់ ' + p.model + ' · ' + fmt(got, p.cur) + dNote);
    res.json({ success: true, paid: got, interest: intIn, days: p.counted, discount: disc, day });
  });
  // ⏰ not redeemed: into our stock (cost = the principal) — straight away, or through repairs first
  route('post', '/api/biz/pawn-forfeit', 'stock', async (req, res, w, me, b) => {
    const p = (await pool.query("SELECT * FROM biz_pawns WHERE id = $1 AND biz_id = $2 AND status = 'open'", [parseInt(b.pawnId, 10), w.biz.id])).rows[0];
    if (!p) return res.status(400).json({ success: false, msg: 'រកការបញ្ចាំនេះមិនឃើញ' });
    if (dstr(p.due_day) >= kToday() && w.role !== 'owner') return res.status(400).json({ success: false, msg: 'មិនទាន់ផុតកំណត់ទេ' });
    await pool.query("UPDATE biz_pawns SET status = 'forfeit', closed_by = $1, closed_at = NOW() WHERE id = $2", [norm(me), p.id]);
    if (b.to === 'repair') {
      const r = (await pool.query(`INSERT INTO biz_repairs (biz_id, kind, model, imei, problem, cur, from_pawn, cost, created_by, note) VALUES ($1, 'internal', $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [w.biz.id, p.model + (p.color ? ' ' + p.color : ''), p.imei, clip(b.problem, 300), p.cur, p.id, p.principal, norm(me), 'ពីការបញ្ចាំ #' + p.id])).rows[0];
      log(w.biz.id, me, 'pawn_forfeit', p.model + ' → 🛠 #' + r.id);
      return res.json({ success: true, repairId: r.id });
    }
    const prod = await toStock(w, p.model + (p.color ? ' ' + p.color : ''), p.imei, Number(p.principal), p.cur, null, p.id);
    log(w.biz.id, me, 'pawn_forfeit', p.model + ' → 📦 ' + prod.model);
    res.json({ success: true, productId: prod.id });
  });
  // one phone into stock (no money moves: it was paid already) — the same model is reused when it is there
  async function toStock(w, model, imei, cost, cur, productId, fromPawn) {
    const phoneCat = (w.biz.cats || []).find((c) => /ទូរសព្ទ|phone/i.test(c)) || (w.biz.cats || [])[0] || '';
    let p = productId ? (await pool.query('SELECT * FROM biz_products WHERE id = $1 AND biz_id = $2 AND active', [productId, w.biz.id])).rows[0] : null;   // back to the goods it came from
    if (!p) p = (await pool.query('SELECT * FROM biz_products WHERE biz_id = $1 AND active AND LOWER(model) = LOWER($2) AND track_imei = $3 LIMIT 1', [w.biz.id, model, !!imei])).rows[0];
    const c = p ? (p.cur === cur ? cost : (p.cur === 'usd' ? cost / w.biz.rate : cost * w.biz.rate)) : cost;
    if (!p) p = (await pool.query('INSERT INTO biz_products (biz_id, cat, model, track_imei, cost, price, cur) VALUES ($1, $2, $3, $4, $5, 0, $6) RETURNING *', [w.biz.id, phoneCat, model, !!imei, cost, cur])).rows[0];
    await pool.query('UPDATE biz_products SET qty = qty + 1, updated_at = NOW() WHERE id = $1', [p.id]);
    if (imei) {
      // a phone of our stock that went to repair: the same unit comes back, with the cost + the repairs
      const back = (await pool.query("UPDATE biz_units SET status = 'in', product_id = $1, cost = $2 WHERE id = (SELECT id FROM biz_units WHERE biz_id = $3 AND imei = $4 AND status = 'repair' ORDER BY id DESC LIMIT 1) RETURNING id", [p.id, Math.round(c * 100) / 100, w.biz.id, imei])).rows[0];
      if (!back) await pool.query('INSERT INTO biz_units (biz_id, product_id, imei, cost, from_pawn) VALUES ($1, $2, $3, $4, $5)', [w.biz.id, p.id, imei, Math.round(c * 100) / 100, fromPawn || null]);
      else if (fromPawn) await pool.query('UPDATE biz_units SET from_pawn = $1 WHERE id = $2', [fromPawn, back.id]);
    }
    return p;
  }
  // ✏️ the owner corrects the interest a day of an open pawn (a wrong number / currency); the interest is counted again from the start
  route('post', '/api/biz/pawn-rate', 'owner', async (req, res, w, me, b) => {
    const p = (await pool.query("SELECT * FROM biz_pawns WHERE id = $1 AND biz_id = $2 AND status = 'open'", [parseInt(b.pawnId, 10), w.biz.id])).rows[0];
    if (!p) return res.status(400).json({ success: false, msg: 'រកការបញ្ចាំនេះមិនឃើញ' });
    const rate = money(b.rate); if (isNaN(rate) || rate <= 0) return res.status(400).json({ success: false, msg: 'សូមដាក់ការប្រាក់មួយថ្ងៃ' });
    if (rate > Number(p.principal) * 0.1) return res.status(400).json({ success: false, msg: 'ការប្រាក់ខ្ពស់ពេកសម្រាប់ប្រាក់ដើម ' + fmt(p.principal, p.cur) });
    await pool.query('UPDATE biz_pawns SET rate = $1 WHERE id = $2', [rate, p.id]);
    log(w.biz.id, me, 'pawn_rate', '#' + p.id + ' ' + p.model + ' · ' + fmt(p.rate, p.cur) + ' → ' + fmt(rate, p.cur) + '/ថ្ងៃ');
    res.json({ success: true });
  });
  route('post', '/api/biz/pawn-cancel', 'owner', async (req, res, w, me, b) => {          // a mistake: only while nothing was paid on it
    const p = (await pool.query("SELECT * FROM biz_pawns WHERE id = $1 AND biz_id = $2 AND status = 'open' AND interest_paid = 0", [parseInt(b.pawnId, 10), w.biz.id])).rows[0];
    const reason = clip(b.reason, 200);
    if (!p || !reason) return res.status(400).json({ success: false, msg: !reason ? 'សូមដាក់មូលហេតុ' : 'លុបចោលបានតែការបញ្ចាំដែលមិនទាន់មានការបង់' });
    await pool.query("UPDATE biz_pawns SET status = 'cancel', closed_by = $1, closed_at = NOW(), note = LEFT(note || ' · ✖ ' || $2, 300) WHERE id = $3", [norm(me), reason, p.id]);
    await pool.query('UPDATE biz_tx SET void = TRUE, void_by = $1, void_reason = $2, void_at = NOW() WHERE id = $3', [norm(me), reason, p.out_tx]);
    res.json({ success: true });
  });

  // ================= 🛠 REPAIRS =================
  const DEF_REP = ['ប្ដូរអេក្រង់', 'ប្ដូរថ្ម', 'ប្ដូររន្ធសាក', 'ប្ដូរសំបក', 'អ៊ុតកញ្ចក់', 'ដំឡើងកម្មវិធី', 'ផ្សេងៗ'];
  route('get', '/api/biz/repairs', '', async (req, res, w, me) => {
    if (!can(w, 'repair') && !can(w, 'tech')) return res.status(403).json({ success: false, error: 'perm' });
    const f = ['work', 'done', 'picked', 'cancel', 'all'].includes(req.query.f) ? req.query.f : 'work';
    const where = { work: "(status IN ('waiting', 'repairing') OR (status = 'cancel' AND cancelled_at > NOW() - INTERVAL '3 days'))", done: "status = 'done'", picked: "status IN ('picked', 'stocked')", cancel: "status = 'cancel'", all: 'TRUE' }[f];
    const q = String(req.query.q || '').trim().slice(0, 40), params = [w.biz.id];
    let sql = `SELECT * FROM biz_repairs WHERE biz_id = $1 AND ${where}`;
    if (!can(w, 'repair')) { params.push(norm(me)); sql += ` AND (tech_email = $${params.length} OR (tech_email IS NULL AND (techs = '[]'::jsonb OR techs ? $${params.length})) OR done_by = $${params.length})`; }   // 🔧 a technician: theirs + offered to them
    if (q) { params.push('%' + q.replace(/[\\%_]/g, '') + '%'); sql += ` AND (imei LIKE $${params.length} OR LOWER(model) LIKE LOWER($${params.length}) OR LOWER(cust_name) LIKE LOWER($${params.length}) OR cust_phone LIKE $${params.length})`; }
    const r = (await pool.query(sql + ' ORDER BY id DESC LIMIT 300', params)).rows;
    const counts = (await pool.query(`SELECT status, COUNT(*)::int AS n FROM biz_repairs WHERE biz_id = $1 GROUP BY status`, [w.biz.id])).rows;
    const techs = (await pool.query("SELECT email, name FROM biz_members WHERE biz_id = $1 AND perms ? 'tech' ORDER BY id", [w.biz.id])).rows;
    const mem = (await pool.query('SELECT email, name FROM biz_members WHERE biz_id = $1', [w.biz.id])).rows;
    const nm0 = await names(r.map((x) => x.tech_email).concat(r.map((x) => x.created_by), r.map((x) => x.done_by), r.map((x) => x.picked_by), techs.map((x) => x.email), [].concat(...r.map((x) => x.techs || []))).filter(Boolean));
    // a name for every e-mail: CamFeed name → the name in the staff list → the start of the e-mail (never blank)
    const nm = new Proxy(nm0, { get: (o, k) => (typeof k !== 'string' ? o[k] : o[k] || ((mem.find((m) => norm(m.email) === norm(k)) || {}).name) || o[norm(k)] || (k.includes('@') ? k.split('@')[0] : k)) });
    const full = {}; r.forEach((x) => [x.tech_email, x.created_by, x.done_by, x.picked_by].concat(x.techs || []).filter(Boolean).forEach((e) => { full[e] = nm[e]; })); techs.forEach((t) => { full[t.email] = nm[t.email]; });
    // 🔧 mine: may this person work on it (the take-in right · theirs · not taken yet)
    const mine = (x) => can(w, 'repair') || !x.tech_email || norm(x.tech_email) === norm(me);
    res.json({ success: true, repairs: r.map((x) => Object.assign(noCostRepair(w, x), { mine: mine(x), tech_name: x.tech_email ? nm[x.tech_email] : '' })), counts, types: (w.biz.repair_types && w.biz.repair_types.length ? w.biz.repair_types : DEF_REP),
      techs: techs.map((x) => ({ email: x.email, name: x.name || nm[x.email] || '—' })), me: norm(me), names: full });
  });
  route('post', '/api/biz/repair-new', 'repair', async (req, res, w, me, b) => {
    if (!feats(w.biz).repair) return res.status(400).json({ success: false, msg: 'ម្ចាស់ហាងមិនទាន់បើកមុខងារជួសជុលទេ' });
    const model = clip(b.model, 100); if (!model) return res.status(400).json({ success: false, msg: 'សូមដាក់ម៉ូដែលទូរសព្ទ' });
    const price = money(b.price || 0), deposit = money(b.deposit || 0); if (isNaN(price) || isNaN(deposit)) return res.status(400).json({ success: false, msg: 'ចំនួនលុយមិនត្រឹមត្រូវ' });
    const cur = b.cur === 'usd' ? 'usd' : 'khr';
    const want = (Array.isArray(b.techs) ? b.techs : b.tech ? [b.tech] : []).map(norm).filter(Boolean).slice(0, 20);
    const ok = want.length ? (await pool.query("SELECT email FROM biz_members WHERE biz_id = $1 AND email = ANY($2::text[]) AND perms ? 'tech'", [w.biz.id, want])).rows.map((x) => x.email) : [];
    const tech = ok.length === 1 ? { email: ok[0] } : null;          // 👤 one chosen: theirs at once · 👥 several: the first who takes it
    const r = (await pool.query(`INSERT INTO biz_repairs (biz_id, cust_name, cust_phone, model, imei, problem, price, cur, deposit, paid, tech_email, note, created_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $11, $12) RETURNING *`,
      [w.biz.id, clip(b.cust_name, 80), clip(b.cust_phone, 30), model, String(b.imei || '').replace(/\D/g, '').slice(0, 20), clip(b.problem, 300), price, cur, deposit, tech ? tech.email : null, clip(b.note, 300), norm(me)])).rows[0];
    if (ok.length) await pool.query('UPDATE biz_repairs SET techs = $1::jsonb WHERE id = $2', [JSON.stringify(ok), r.id]);
    // 🔔 the technicians are told: the ticked ones — or, none ticked, every technician of the shop
    const tell = ok.length ? ok : (await pool.query("SELECT email FROM biz_members WHERE biz_id = $1 AND perms ? 'tech'", [w.biz.id])).rows.map((x) => x.email);
    const what = clip(b.problem, 120);
    tell.forEach((e) => { if (e !== norm(me)) sendNotice(norm(me), e, '🏪 ' + w.biz.name + '\n🛠 ' + (ok.length === 1 ? 'ទូរសព្ទថ្មីសម្រាប់អ្នក' : 'ទូរសព្ទថ្មី · ជាងណាទទួលធ្វើមុនក៏បាន') + ' · #' + r.id + ' ' + model + (what ? ' · ' + what : '')).catch(() => {}); });
    if (deposit > 0) await addTx(w, me, { kind: 'repair', wallet: WALLETS.includes(b.wallet) ? b.wallet : 'cash', cur, amount: deposit, note: 'កក់ជួសជុល #' + r.id + ' ' + model });
    res.json({ success: true, repair: noCostRepair(w, r) });
  });
  // 🔧 a technician (without the take-in right) may work only on their own phone, or one offered to them and not taken yet
  async function notMine(w, me, id) {
    if (can(w, 'repair')) return '';
    const r = (await pool.query('SELECT tech_email, techs FROM biz_repairs WHERE id = $1 AND biz_id = $2', [id, w.biz.id])).rows[0]; if (!r) return '';
    if (r.tech_email && r.tech_email !== norm(me)) { const nm = await names([r.tech_email]); return '🔧 ' + (nm[r.tech_email] || 'ជាងម្នាក់ទៀត') + ' កំពុងធ្វើទូរសព្ទនេះ'; }
    if (!r.tech_email && (r.techs || []).length && !r.techs.includes(norm(me))) return 'ទូរសព្ទនេះមិនមែនសម្រាប់អ្នកទេ';
    return '';
  }
  route('post', '/api/biz/repair-status', '', async (req, res, w, me, b) => {           // 🔧 the technician: start / finished · cancel (repair right)
    const to = ['repairing', 'done', 'cancel', 'waiting'].includes(b.to) ? b.to : null;
    if (!to) return res.status(400).json({ success: false });
    if (to === 'cancel' ? !can(w, 'repair') : !(can(w, 'tech') || can(w, 'repair'))) return res.status(403).json({ success: false, error: 'perm', msg: 'អ្នកមិនមានសិទ្ធិធ្វើការនេះទេ' });
    const from = { repairing: ['waiting'], done: ['waiting', 'repairing'], cancel: ['waiting', 'repairing', 'done'], waiting: ['repairing', 'done'] }[to];
    const bad = await notMine(w, me, parseInt(b.id, 10)); if (bad) return res.status(403).json({ success: false, msg: bad });
    // (every $n typed: Postgres refused text vs varchar for the same $n — «✅ repaired» failed)
    const r = (await pool.query(`UPDATE biz_repairs SET status = $1::text,
        started_at = CASE WHEN $1::text = 'repairing' THEN NOW() ELSE started_at END,
        tech_email = CASE WHEN $1::text IN ('repairing', 'done') AND tech_email IS NULL THEN $2::text ELSE tech_email END,
        done_at = CASE WHEN $1::text = 'done' THEN NOW() ELSE done_at END, done_by = CASE WHEN $1::text = 'done' THEN $2::text ELSE done_by END,
        cost = CASE WHEN $1::text = 'done' AND $6::numeric IS NOT NULL THEN cost + $6::numeric ELSE cost END,
        note = CASE WHEN $5::text <> '' THEN LEFT(note || ' · ' || $5::text, 300) ELSE note END,
        cancelled_at = CASE WHEN $1::text = 'cancel' THEN NOW() ELSE cancelled_at END
      WHERE id = $3 AND biz_id = $4 AND status = ANY($7::text[]) RETURNING *`,
      [to, norm(me), parseInt(b.id, 10), w.biz.id, clip(b.note, 200), b.parts != null && b.parts !== '' && !isNaN(money(b.parts)) ? money(b.parts) : null, from])).rows[0];
    if (!r) return res.status(400).json({ success: false, msg: 'ស្ថានភាពបានប្ដូររួចហើយ' });
    if (to === 'done' && r.kind === 'customer' && r.tech_email && !r.tech_paid) {   // 👷 the technician's % of this repair (if the owner set one)
      const m = (await pool.query('SELECT pay FROM biz_members WHERE biz_id = $1 AND email = $2', [w.biz.id, r.tech_email])).rows[0];
      const pct = m && m.pay ? Number(m.pay.pct) || 0 : 0;
      await pool.query('UPDATE biz_repairs SET tech_fee = $1 WHERE id = $2', [Math.round(Number(r.price) * pct) / 100, r.id]);
    }
    if (to === 'cancel') await pool.query('UPDATE biz_repairs SET tech_fee = 0 WHERE id = $1 AND NOT tech_paid', [r.id]);
    if (to === 'cancel') tellExt(w, me, extOf(r.works), '⚠️ ការជួសជុល #' + r.id + ' ' + r.model + ' ត្រូវបានបោះបង់។ ថ្លៃគ្រឿង + ឈ្នួលដែលអ្នកបានកត់ នៅតែជាលុយដែលហាងជំពាក់អ្នក។');
    if (to === 'cancel') {   // 🔔 the technician who took it (or the ones it was offered to) — told it is cancelled, with the reason
      const owe = new Set(extOf(r.works));
      const who2 = (r.tech_email ? [r.tech_email] : (r.techs || [])).filter((e) => !owe.has(e));
      tellExt(w, me, who2, '✖ ការជួសជុល #' + r.id + ' ' + r.model + ' ត្រូវបានបោះបង់' + (clip(b.note, 120) ? ' · ' + clip(b.note, 120) : '') + '។ មិនបាច់ធ្វើទៀតទេ។');
    }
    if (to === 'done' && r.kind === 'customer') tellOwner(w, me, '✅ ជួសជុលរួច ' + r.model + (r.cust_name ? ' · ' + r.cust_name : ''));
    if (to === 'repairing') tellOwner(w, me, '🔧 បានទទួលធ្វើ #' + r.id + ' ' + r.model);
    if (to === 'repairing' && r.created_by && ![norm(me), norm(w.biz.owner_email)].includes(norm(r.created_by))) sendNotice(norm(me), r.created_by, '🏪 ' + w.biz.name + '\n🔧 ទូរសព្ទ #' + r.id + ' ' + r.model + ' មានជាងទទួលធ្វើហើយ').catch(() => {});
    res.json({ success: true, repair: noCostRepair(w, r) });
  });
  route('post', '/api/biz/repair-pick', 'repair', async (req, res, w, me, b) => {         // 📦 the customer took the phone and paid what was left
    const r0 = (await pool.query("SELECT * FROM biz_repairs WHERE id = $1 AND biz_id = $2 AND kind = 'customer' AND status = 'done'", [parseInt(b.id, 10), w.biz.id])).rows[0];
    if (!r0) return res.status(400).json({ success: false, msg: 'ទូរសព្ទនេះមិនទាន់ជួសជុលរួច ឬភ្ញៀវយកហើយ' });
    // 💰 the customer's price, set now from what was changed (each line, or one total)
    if (b.price != null && b.price !== '') {
      const np = money(b.price); if (isNaN(np) || np < 0) return res.status(400).json({ success: false, msg: 'តម្លៃមិនត្រឹមត្រូវ' });
      const works = Array.isArray(r0.works) ? r0.works : [];
      (Array.isArray(b.lines) ? b.lines : []).forEach((l) => { const i = parseInt(l.i, 10), v = money(l.price); if (works[i] && !isNaN(v) && v >= 0) works[i].sell = v; });
      await pool.query('UPDATE biz_repairs SET price = $1, works = $2::jsonb WHERE id = $3', [np, JSON.stringify(works), r0.id]);
      r0.price = np; r0.works = works;
      if (r0.tech_email && !r0.tech_paid) {   // 👷 the technician's % follows the real price
        const m = (await pool.query('SELECT pay FROM biz_members WHERE biz_id = $1 AND email = $2', [w.biz.id, r0.tech_email])).rows[0];
        const pct = m && m.pay ? Number(m.pay.pct) || 0 : 0;
        if (pct) await pool.query('UPDATE biz_repairs SET tech_fee = $1 WHERE id = $2', [Math.round(np * pct) / 100, r0.id]);
      }
    }
    const ps = payParts(b, money(b.amount || 0)), amount = partsSum(ps); if (isNaN(amount)) return res.status(400).json({ success: false, msg: 'ចំនួនលុយមិនត្រឹមត្រូវ' });
    const owe = Math.max(0, Number(r0.price) - Number(r0.paid)), disc = Math.max(0, Math.round((owe - amount) * 100) / 100);
    if (!discOk(w, disc, Number(r0.price))) return res.status(400).json({ success: false, msg: discMsg(w) });
    const r = (await pool.query("UPDATE biz_repairs SET status = 'picked', paid = paid + $1, picked_at = NOW(), picked_by = $2 WHERE id = $3 AND status = 'done' RETURNING *", [amount, norm(me), r0.id])).rows[0];
    if (!r) return res.status(400).json({ success: false, msg: 'ភ្ញៀវយករួចហើយ' });
    if (amount > 0) await addSplit(w, me, { kind: 'repair', cur: r.cur, note: 'ជួសជុល #' + r.id + ' ' + r.model + (r.problem ? ' · ' + r.problem : '') + (disc > 0 ? ' · បញ្ចុះ ' + fmt(disc, r.cur) : ''), discount: disc }, ps, 1);
    tellOwner(w, me, '📦 ភ្ញៀវយកទូរសព្ទជួសជុល ' + r.model + ' · ' + fmt(amount, r.cur));
    res.json({ success: true, repair: noCostRepair(w, r) });
  });
  // 🛠 a phone of our stock goes to repair: it leaves the stock until it is repaired (then "📦 Put on sale" brings it back with the new cost)
  route('post', '/api/biz/repair-from-stock', 'stock', async (req, res, w, me, b) => {
    if (!feats(w.biz).repair) return res.status(400).json({ success: false, msg: 'ម្ចាស់ហាងមិនទាន់បើកមុខងារជួសជុលទេ' });
    const p = (await pool.query('SELECT * FROM biz_products WHERE id = $1 AND biz_id = $2 AND active', [parseInt(b.productId, 10), w.biz.id])).rows[0];
    if (!p || p.qty < 1) return res.status(400).json({ success: false, msg: 'ទំនិញនេះអស់ពីស្តុក' });
    const imei = String(b.imei || '').replace(/\D/g, '').slice(0, 20);
    let base = Number(p.cost);
    if (imei) {
      const u = (await pool.query("UPDATE biz_units SET status = 'repair' WHERE id = (SELECT id FROM biz_units WHERE biz_id = $1 AND product_id = $2 AND imei = $3 AND status = 'in' LIMIT 1) RETURNING cost", [w.biz.id, p.id, imei])).rows[0];
      if (!u) return res.status(400).json({ success: false, msg: 'IMEI នេះមិនមាននៅក្នុងស្តុកទេ' });
      base = Number(u.cost);
    }
    const ok = (await pool.query('UPDATE biz_products SET qty = qty - 1, updated_at = NOW() WHERE id = $1 AND qty >= 1 RETURNING qty', [p.id])).rows[0];
    if (!ok) return res.status(400).json({ success: false, msg: 'ទំនិញនេះអស់ពីស្តុក' });
    const r = (await pool.query(`INSERT INTO biz_repairs (biz_id, kind, model, imei, problem, cur, cost, base_cost, product_id, note, created_by)
      VALUES ($1, 'internal', $2, $3, $4, $5, $6, $6, $7, $8, $9) RETURNING *`, [w.biz.id, ((p.brand ? p.brand + ' ' : '') + p.model).slice(0, 100), imei, clip(b.problem, 300), p.cur, base, p.id, '📦 ពីស្តុក', norm(me)])).rows[0];
    log(w.biz.id, me, 'repair_from_stock', p.model + (imei ? ' · ' + imei : ''));
    res.json({ success: true, repair: noCostRepair(w, r) });
  });
  // 🛠 a repair done on it: what, and what it cost (paid from a wallet, or not: e.g. our own technician / parts we had)
  //    shop phone → the cost goes into the phone's real cost · customer phone → it is an expense of the repair
  // 🔔 a notice about repair #id was tapped: which of my shops is it in?
  app.get('/api/biz/repair-find', async (req, res) => {
    const me = req.authEmail; if (!me) return res.status(401).json({ success: false });
    try {
      await ensure();
      const r = (await pool.query('SELECT biz_id FROM biz_repairs WHERE id = $1', [parseInt(req.query.id, 10)])).rows[0];
      if (!r) return res.json({ success: false });
      const w = await who(me, r.biz_id);
      if (!w.biz || w.biz.id !== r.biz_id || !(can(w, 'repair') || can(w, 'tech'))) return res.json({ success: false });
      res.json({ success: true, bizId: r.biz_id });
    } catch (e) { res.status(500).json({ success: false }); }
  });
  // 🔁 change the technician of a phone (not finished yet): both are told
  route('post', '/api/biz/repair-assign', 'repair', async (req, res, w, me, b) => {
    const r = (await pool.query("SELECT * FROM biz_repairs WHERE id = $1 AND biz_id = $2 AND status IN ('waiting', 'repairing')", [parseInt(b.id, 10), w.biz.id])).rows[0];
    if (!r) return res.status(400).json({ success: false, msg: 'ទូរសព្ទនេះជួសជុលរួច ឬបិទហើយ' });
    const to = b.tech ? ((await pool.query("SELECT email FROM biz_members WHERE biz_id = $1 AND email = $2 AND perms ? 'tech'", [w.biz.id, norm(b.tech)])).rows[0] || {}).email : null;
    if (b.tech && !to) return res.status(400).json({ success: false, msg: 'រកជាងមិនឃើញ' });
    if ((to || null) === (r.tech_email || null)) return res.json({ success: true, same: true });
    const u = (await pool.query('UPDATE biz_repairs SET tech_email = $1 WHERE id = $2 RETURNING *', [to, r.id])).rows[0];
    const nm = await names([r.tech_email, to].filter(Boolean));
    if (r.tech_email && r.tech_email !== norm(me)) sendNotice(norm(me), r.tech_email, '🏪 ' + w.biz.name + '\n🔁 ទូរសព្ទ #' + r.id + ' ' + r.model + ' ត្រូវបានប្ដូរទៅ ' + (to ? (nm[to] || 'ជាងផ្សេង') : 'ជាងណាក៏បាន') + '។ ការងារដែលអ្នកបានកត់ នៅជាប់ឈ្មោះអ្នកដដែល។').catch(() => {});
    if (to && to !== norm(me)) sendNotice(norm(me), to, '🏪 ' + w.biz.name + '\n🛠 ទូរសព្ទ #' + r.id + ' ' + r.model + ' ឥឡូវជារបស់អ្នក').catch(() => {});
    log(w.biz.id, me, 'repair_assign', '#' + r.id + ' ' + r.model + ' → ' + (to ? (nm[to] || to) : '👥'));
    res.json({ success: true, repair: noCostRepair(w, u) });
  });
  route('post', '/api/biz/repair-work', '', async (req, res, w, me, b) => {
    if (!(can(w, 'tech') || can(w, 'repair'))) return res.status(403).json({ success: false, error: 'perm', msg: 'អ្នកមិនមានសិទ្ធិធ្វើការនេះទេ' });
    const r = (await pool.query("SELECT * FROM biz_repairs WHERE id = $1 AND biz_id = $2 AND status IN ('waiting', 'repairing', 'done')", [parseInt(b.id, 10), w.biz.id])).rows[0];
    if (!r) return res.status(400).json({ success: false, msg: 'ការជួសជុលនេះបានបិទហើយ' });
    const bad = await notMine(w, me, r.id); if (bad) return res.status(403).json({ success: false, msg: bad });
    // several repairs on one phone at once (screen + body + battery…), each with its own cost
    const items = (Array.isArray(b.items) ? b.items : [{ what: b.what, amount: b.amount }]).slice(0, 20)
      .map((x) => ({ what: clip(Array.isArray(x.what) ? x.what.join(', ') : x.what, 120), amount: money(x.amount || 0) })).filter((x) => x.what);
    if (w.ext || (w.role === 'staff' && can(w, 'tech'))) {   // 🧑‍🔧 a technician's labour: owed to them, paid later (an outside one: their parts too)
      const lab = money(b.labour || 0); if (isNaN(lab)) return res.status(400).json({ success: false, msg: 'ចំនួនលុយមិនត្រឹមត្រូវ' });
      if (lab > 0) items.push({ what: '🧑‍🔧 ឈ្នួល', amount: lab, labour: true });
    }
    // 🔩 parts taken from our own stock (a battery bought earlier…): out of the stock, their cost counted by itself
    const parts = [];
    for (const x of (w.ext ? [] : Array.isArray(b.parts) ? b.parts : []).slice(0, 10)) {   // (🏍 outside technicians bring their own parts)
      const n = Math.max(0, parseInt(x.qty, 10) || 0); if (!n) continue;
      const gp = (await pool.query('SELECT * FROM biz_products WHERE id = $1 AND biz_id = $2 AND active', [parseInt(x.productId, 10), w.biz.id])).rows[0];
      if (!gp || gp.qty < n) return res.status(400).json({ success: false, msg: '🔩 ស្តុកមិនគ្រប់' + (gp ? '៖ ' + gp.model + ' (នៅ ' + gp.qty + ')' : '') });
      parts.push({ gp, n });
    }
    for (const x of parts) {
      await pool.query('UPDATE biz_products SET qty = qty - $1, updated_at = NOW() WHERE id = $2', [x.n, x.gp.id]);
      const usd = usdOf(Number(x.gp.cost) * x.n, x.gp.cur, w.biz.rate), inCur = r.cur === 'usd' ? usd : usd * w.biz.rate;
      await addTx(w, me, { kind: r.kind === 'internal' ? 'part_own' : 'part_cust', wallet: 'cash', cur: r.cur, amount: 0, product_id: x.gp.id, qty: x.n, cost_usd: usd, note: '🔩 #' + r.id + ' ' + r.model, ref: null });
      items.push({ what: '🔩 ' + x.n + ' × ' + x.gp.model, amount: Math.round(inCur * 100) / 100, stock: true });
    }
    if (!items.length) return res.status(400).json({ success: false, msg: 'សូមជ្រើសថាជួសជុលអ្វី' });
    if (items.some((x) => isNaN(x.amount))) return res.status(400).json({ success: false, msg: 'ចំនួនលុយមិនត្រឹមត្រូវ' });
    const amount = Math.round(items.reduce((s, x) => s + x.amount, 0) * 100) / 100, what = items.map((x) => x.what).join(', ');
    const cash = Math.round(items.filter((x) => !x.stock && !x.labour).reduce((s, x) => s + x.amount, 0) * 100) / 100;   // what is paid now (parts from stock were paid before)
    const wallet = !w.ext && WALLETS.includes(b.wallet) ? b.wallet : '';
    if (wallet && cash > 0) {
      const now = (await balances(w.biz.id))[wallet][r.cur]; if (cash > now) return res.status(400).json({ success: false, msg: 'លុយក្នុងកាបូបនេះមិនគ្រប់ទេ (មាន ' + fmt(now, r.cur) + ')' });
      await addTx(w, me, r.kind === 'internal'
        ? { kind: 'rep_cost', wallet, cur: r.cur, amount: -cash, note: '🛠 #' + r.id + ' ' + r.model + ' · ' + what }
        : { kind: 'expense', wallet, cur: r.cur, amount: -cash, cat: 'គ្រឿងជួសជុល', note: '🛠 #' + r.id + ' ' + r.model + ' · ' + what });
    }
    const at = new Date().toISOString();
    const works = (Array.isArray(r.works) ? r.works : []).concat(items.map((x) => Object.assign({ what: x.what, amount: x.amount, at, by: norm(me), wallet: x.stock ? 'stock' : x.labour ? '' : wallet }, (w.ext && !x.stock) || x.labour ? { owe: true, labour: !!x.labour } : {}))).slice(-60);
    if (can(w, 'tech') && !can(w, 'repair') && !r.tech_email) await pool.query('UPDATE biz_repairs SET tech_email = $1 WHERE id = $2 AND tech_email IS NULL', [norm(me), r.id]);   // 🔧 writing work = taking it
    const u = (await pool.query("UPDATE biz_repairs SET works = $1::jsonb, cost = cost + $2, base_cost = COALESCE(base_cost, cost), status = CASE WHEN status = 'waiting' THEN 'repairing' ELSE status END WHERE id = $3 RETURNING *",
      [JSON.stringify(works), amount, r.id])).rows[0];
    res.json({ success: true, repair: noCostRepair(w, u) });
  });
  // 👷 how a technician is paid (both optional): % of each customer repair they finish, and / or a monthly salary
  route('post', '/api/biz/member-pay', 'owner', async (req, res, w, me, b) => {
    const pay = { pct: Math.min(100, Math.max(0, Number(b.pct) || 0)), salary: Math.max(0, money(b.salary || 0) || 0), cur: b.cur === 'khr' ? 'khr' : 'usd', ext: !!b.ext };
    const old = (await pool.query('SELECT email, pay FROM biz_members WHERE id = $1 AND biz_id = $2', [parseInt(b.memberId, 10), w.biz.id])).rows[0];
    const m = (await pool.query('UPDATE biz_members SET pay = $1::jsonb WHERE id = $2 AND biz_id = $3 RETURNING name', [JSON.stringify(pay), parseInt(b.memberId, 10), w.biz.id])).rows[0];
    if (!m) return res.status(404).json({ success: false });
    if (old && old.pay && old.pay.ext && !pay.ext) tellExt(w, me, [old.email], 'ℹ️ ហាងបានប្ដូរអ្នកពី «ជាងខាងក្រៅ» ទៅជាជាងក្នុងហាង។ ការងារចាស់ដែលមិនទាន់ទូទាត់ នៅតែជាលុយហាងជំពាក់អ្នក។');
    log(w.biz.id, me, 'member_pay', m.name + (pay.ext ? ' · 🏍 ជាងខាងក្រៅ' : '') + ' · ' + pay.pct + '% · ' + fmt(pay.salary, pay.cur) + '/ខែ');
    res.json({ success: true });
  });
  // 💰 commission report: each person — goods sold, commission from sales and from pawn interest, paid, still owed (a helper sees only their own)
  route('get', '/api/biz/comm-report', '', async (req, res, w, me) => {
    const span = ['day', 'week', 'month', 'range'].includes(req.query.span) ? req.query.span : 'month';
    const d = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) ? x : null);
    const rng = span === 'range' && d(req.query.from) && d(req.query.to);
    const where = (col) => rng ? col + " >= ($2::date AT TIME ZONE 'Asia/Phnom_Penh') AND " + col + " < (($3::date + 1) AT TIME ZONE 'Asia/Phnom_Penh')"
      : col + " >= date_trunc('" + (span === 'range' ? 'month' : span) + "', NOW() AT TIME ZONE 'Asia/Phnom_Penh') AT TIME ZONE 'Asia/Phnom_Penh'";
    const params = [w.biz.id].concat(rng ? [req.query.from, req.query.to] : []);
    const onlyMe = w.role !== 'owner';
    const earned = (await pool.query(`SELECT c.email, c.kind, c.cur, COUNT(*)::int AS n, SUM(c.amount) AS s, COALESCE(SUM(t.qty), 0)::int AS qty FROM biz_comm c LEFT JOIN biz_tx t ON t.id = c.tx_id AND c.kind <> 'interest'
      WHERE c.biz_id = $1 AND NOT c.void AND ${where('c.created_at')} GROUP BY 1, 2, 3`, params)).rows;
    // goods sold by each person (the seller chosen by the owner counts, through the commission written for that sale)
    const sold = (await pool.query(`SELECT COALESCE((SELECT c.email FROM biz_comm c WHERE c.tx_id = t.id AND c.kind <> 'interest' AND NOT c.void LIMIT 1), t.actor_email) AS email, t.cur,
        COUNT(*)::int AS n, SUM(t.qty)::int AS qty, SUM(t.amount) AS s FROM biz_tx t WHERE t.biz_id = $1 AND t.kind = 'sale' AND NOT t.void AND (t.ref IS NULL OR t.ref = t.id) AND ${where('t.created_at')} GROUP BY 1, 2`, params)).rows;
    // all time: earned − paid = still owed
    const allE = (await pool.query('SELECT email, cur, SUM(amount) AS s FROM biz_comm WHERE biz_id = $1 AND NOT void GROUP BY 1, 2', [w.biz.id])).rows;
    const members = (await pool.query('SELECT id, email, name FROM biz_members WHERE biz_id = $1', [w.biz.id])).rows;
    const allP = (await pool.query(`SELECT SUBSTRING(note FROM '\\[m(\\d+)\\]')::int AS mid, cur, SUM(-amount) AS s FROM biz_tx WHERE biz_id = $1 AND NOT void AND kind = 'expense' AND cat = '${COMM_CAT}' GROUP BY 1, 2`, [w.biz.id])).rows
      .map((x) => { const m = members.find((y) => y.id === x.mid); return Object.assign(x, { email: m ? norm(m.email) : '' }); });
    const by = {};
    const get = (e) => (by[e] = by[e] || { email: e, sold: { n: 0, qty: 0, khr: 0, usd: 0 }, sale: { khr: 0, usd: 0, qty: 0 }, interest: { khr: 0, usd: 0, n: 0 }, owed: { khr: 0, usd: 0 }, paid: { khr: 0, usd: 0 } });
    [norm(w.biz.owner_email)].concat(members.map((m) => norm(m.email))).forEach(get);
    earned.forEach((x) => { const o = get(x.email); if (x.kind === 'interest') { o.interest[x.cur] += Number(x.s); o.interest.n += x.n; } else { o.sale[x.cur] += Number(x.s); o.sale.qty += x.qty; } });
    sold.forEach((x) => { const o = get(norm(x.email)); o.sold.n += x.n; o.sold.qty += x.qty; o.sold[x.cur] += Number(x.s); });
    allE.forEach((x) => { get(x.email).owed[x.cur] += Number(x.s); });
    allP.forEach((x) => { if (!x.email) return; const o = get(x.email); o.paid[x.cur] += Number(x.s); o.owed[x.cur] -= Number(x.s); });
    const nm = await names(Object.keys(by));
    let out = Object.values(by).map((o) => { const m = members.find((y) => norm(y.email) === o.email); o.owed.khr = Math.round(o.owed.khr); o.owed.usd = Math.round(o.owed.usd * 100) / 100;
      return Object.assign(o, { name: nm[o.email] || (m && m.name) || '—', memberId: m ? m.id : 0, owner: o.email === norm(w.biz.owner_email) }); });
    if (onlyMe) out = out.filter((o) => o.email === norm(me));
    else out = out.filter((o) => !o.owner || o.sale.khr || o.sale.usd || o.interest.khr || o.interest.usd || o.sold.n);   // the owner is listed only when they sold something
    out.forEach((o) => delete o.email);
    res.json({ success: true, people: out, comm: commCfg(w.biz) });
  });
  // 💵 the owner pays a person's commission: from a wallet, as an expense (the profit already counted it when it was earned)
  route('post', '/api/biz/comm-pay', 'owner', async (req, res, w, me, b) => {
    const m = (await pool.query('SELECT * FROM biz_members WHERE id = $1 AND biz_id = $2', [parseInt(b.memberId, 10), w.biz.id])).rows[0];
    if (!m) return res.status(404).json({ success: false, msg: 'រកបុគ្គលិកមិនឃើញ' });
    const { wallet, cur } = wc(b), amount = money(b.amount);
    if (isNaN(amount) || amount <= 0) return res.status(400).json({ success: false, msg: 'សូមដាក់ចំនួនលុយ' });
    const now = (await balances(w.biz.id))[wallet][cur]; if (amount > now) return res.status(400).json({ success: false, msg: 'លុយក្នុងកាបូបនេះមិនគ្រប់ទេ (មាន ' + fmt(now, cur) + ')' });
    const t = await addTx(w, me, { kind: 'expense', wallet, cur, amount: -amount, cat: COMM_CAT, note: '💰 ' + (m.name || '') + ' [m' + m.id + ']' + (b.note ? ' · ' + clip(b.note, 120) : '') });
    log(w.biz.id, me, 'comm_pay', (m.name || '') + ' · ' + fmt(amount, cur));
    res.json({ success: true, tx: t });
  });
  // 📊 the technicians: phones finished in a day / week / month, the money of those repairs, their share, what is still owed
  route('get', '/api/biz/tech-report', '', async (req, res, w, me) => {
    if (!can(w, 'money') && !can(w, 'tech')) return res.status(403).json({ success: false, error: 'perm' });
    const span = ['day', 'week', 'month', 'range'].includes(req.query.span) ? req.query.span : 'day';
    const d = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) ? x : null);
    const where = span === 'range' && d(req.query.from) && d(req.query.to) ? "done_at >= ($2::date AT TIME ZONE 'Asia/Phnom_Penh') AND done_at < (($3::date + 1) AT TIME ZONE 'Asia/Phnom_Penh')"
      : "done_at >= date_trunc('" + (span === 'range' ? 'day' : span) + "', NOW() AT TIME ZONE 'Asia/Phnom_Penh') AT TIME ZONE 'Asia/Phnom_Penh'";
    const params = [w.biz.id].concat(span === 'range' && d(req.query.from) && d(req.query.to) ? [req.query.from, req.query.to] : []);
    const onlyMe = !can(w, 'money');                                       // a technician sees only their own
    const rows = (await pool.query(`SELECT id, kind, model, problem, price, cur, cost, tech_email, done_by, done_at, tech_fee, tech_paid, status FROM biz_repairs
      WHERE biz_id = $1 AND done_at IS NOT NULL AND status <> 'cancel' AND ${where} ORDER BY done_at DESC LIMIT 500`, params)).rows;
    const members = (await pool.query('SELECT id, email, name, pay, perms FROM biz_members WHERE biz_id = $1', [w.biz.id])).rows;
    const owed = (await pool.query("SELECT COALESCE(tech_email, done_by) AS e, cur, SUM(tech_fee) AS s FROM biz_repairs WHERE biz_id = $1 AND tech_fee > 0 AND NOT tech_paid AND status <> 'cancel' GROUP BY 1, 2", [w.biz.id])).rows;
    const by = {};
    rows.forEach((r) => {
      const e = r.tech_email || r.done_by; if (onlyMe && e !== norm(me)) return;
      const x = by[e] = by[e] || { email: e, n: 0, price: { khr: 0, usd: 0 }, fee: { khr: 0, usd: 0 }, list: [] };
      x.n++; x.price[r.cur] += Number(r.kind === 'customer' ? r.price : 0); x.fee[r.cur] += Number(r.tech_fee);
      if (x.list.length < 60) x.list.push({ id: r.id, model: r.model, problem: r.problem, price: r.price, cur: r.cur, at: r.done_at, kind: r.kind, paid: r.tech_paid, fee: r.tech_fee });
    });
    const nm = await names(Object.keys(by).concat(owed.map((x) => x.e)).filter(Boolean));
    const out = Object.values(by).map((x) => {
      const m = members.find((y) => y.email === x.email);
      return Object.assign(x, { name: nm[x.email] || (m && m.name) || '—', memberId: m ? m.id : 0, pay: m ? m.pay : {}, owed: { khr: 0, usd: 0 } });
    });
    owed.forEach((o) => { if (onlyMe && o.e !== norm(me)) return; let x = out.find((y) => y.email === o.e); if (!x) { const m = members.find((y) => y.email === o.e); x = { email: o.e, name: nm[o.e] || (m && m.name) || '—', memberId: m ? m.id : 0, pay: m ? m.pay : {}, n: 0, price: { khr: 0, usd: 0 }, fee: { khr: 0, usd: 0 }, list: [], owed: { khr: 0, usd: 0 } }; out.push(x); } x.owed[o.cur] = Number(o.s); });
    // 🏍 outside technicians: what the shop owes them (parts + labour), shown to the owner and to themselves
    for (const m of members.filter((y) => (y.perms || []).includes('tech') && (!onlyMe || y.email === norm(me)))) {   // 🧑‍🔧 every technician: their labour (and an outside one's parts) not paid yet
      const left = (await extJobs(w, m.email)).reduce((a, j) => { a[j.cur] += j.left; return a; }, { khr: 0, usd: 0 });
      let x = out.find((y) => y.memberId === m.id);
      if (!x && !(left.khr || left.usd) && !(m.pay && m.pay.ext)) continue;
      if (!x) { x = { name: nm[m.email] || m.name || '—', memberId: m.id, pay: m.pay, n: 0, price: { khr: 0, usd: 0 }, fee: { khr: 0, usd: 0 }, list: [], owed: { khr: 0, usd: 0 } }; out.push(x); }
      x.extOwed = left;
    }
    out.forEach((x) => delete x.email);
    // technicians with a salary but nothing finished yet are listed too (the owner can pay them)
    if (!onlyMe) members.filter((m) => (m.perms || []).includes('tech') && m.pay && (Number(m.pay.salary) > 0 || m.pay.ext) && !out.find((x) => x.memberId === m.id))
      .forEach((m) => out.push({ name: m.name || '—', memberId: m.id, pay: m.pay, n: 0, price: { khr: 0, usd: 0 }, fee: { khr: 0, usd: 0 }, list: [], owed: { khr: 0, usd: 0 } }));
    if (!can(w, 'repair')) out.forEach((x) => { delete x.price; x.list.forEach((y) => { delete y.price; }); });   // 🔒 the customer's price: shop only
    res.json({ success: true, techs: out });
  });
  // 💵 paid to a technician: their % (all that is owed, marked paid) and / or the salary — from a wallet, recorded as an expense
  route('post', '/api/biz/tech-pay', 'owner', async (req, res, w, me, b) => {
    const m = (await pool.query('SELECT * FROM biz_members WHERE id = $1 AND biz_id = $2', [parseInt(b.memberId, 10), w.biz.id])).rows[0];
    if (!m) return res.status(404).json({ success: false, msg: 'រកជាងមិនឃើញ' });
    const what = b.what === 'salary' ? 'salary' : 'fee', { wallet, cur } = wc(b), amount = money(b.amount);
    if (isNaN(amount) || amount <= 0) return res.status(400).json({ success: false, msg: 'សូមដាក់ចំនួនលុយ' });
    const now = (await balances(w.biz.id))[wallet][cur]; if (amount > now) return res.status(400).json({ success: false, msg: 'លុយក្នុងកាបូបនេះមិនគ្រប់ទេ (មាន ' + fmt(now, cur) + ')' });
    const t = await addTx(w, me, { kind: 'expense', wallet, cur, amount: -amount, cat: what === 'salary' ? 'ប្រាក់ខែជាង' : 'ប្រាក់ភាគរយជាង', note: '👷 ' + (m.name || '') + (b.note ? ' · ' + clip(b.note, 150) : '') });
    let n = 0;
    if (what === 'fee') n = (await pool.query("UPDATE biz_repairs SET tech_paid = TRUE WHERE biz_id = $1 AND COALESCE(tech_email, done_by) = $2 AND tech_fee > 0 AND NOT tech_paid AND status <> 'cancel' AND cur = $3", [w.biz.id, m.email, cur])).rowCount;
    log(w.biz.id, me, 'tech_pay', (m.name || '') + ' · ' + (what === 'salary' ? 'ប្រាក់ខែ' : 'ភាគរយ ' + n + ' គ្រឿង') + ' · ' + fmt(amount, cur));
    res.json({ success: true, tx: t, repairs: n });
  });
  // 🏍 an outside technician's jobs: parts + labour owed, paid or not (the owner: anyone · the technician: their own)
  async function extJobs(w, email) {
    const rs = (await pool.query('SELECT id, kind, model, cur, status, created_at, done_at, works FROM biz_repairs WHERE biz_id = $1 AND works @> $2::jsonb ORDER BY id DESC LIMIT 300',
      [w.biz.id, JSON.stringify([{ by: email, owe: true }])])).rows;
    const txIds = [].concat(...rs.map((r) => r.works.filter((e) => e.paid_tx).map((e) => e.paid_tx)));
    const voided = new Set(txIds.length ? (await pool.query('SELECT id FROM biz_tx WHERE id = ANY($1::int[]) AND void', [txIds])).rows.map((x) => x.id) : []);
    return rs.map((r) => {
      const mine = r.works.map((e, i) => Object.assign({ i }, e)).filter((e) => e.by === email && e.owe);
      const paidOf = (e) => e.paid_at && !voided.has(e.paid_tx);           // a payment cancelled later: owed again
      const left = mine.filter((e) => !paidOf(e)), sum = (a, f) => Math.round(a.filter(f).reduce((s, e) => s + Number(e.amount || 0), 0) * 100) / 100;
      return { id: r.id, model: r.model, cur: r.cur, status: r.status, at: mine[0] ? mine[0].at : r.created_at,
        parts: sum(mine, (e) => !e.labour), labour: sum(mine, (e) => e.labour), total: sum(mine, () => true), left: sum(left, () => true),
        paid_at: left.length ? null : mine.map((e) => e.paid_at).sort().pop(), what: mine.map((e) => e.what).join(', ') };
    });
  }
  route('get', '/api/biz/ext-jobs', '', async (req, res, w, me) => {
    let email = norm(me);
    if (w.role === 'owner' && req.query.memberId) {
      const m = (await pool.query('SELECT email FROM biz_members WHERE id = $1 AND biz_id = $2', [parseInt(req.query.memberId, 10), w.biz.id])).rows[0];
      if (!m) return res.status(404).json({ success: false }); email = m.email;
    } else if (!w.ext && !can(w, 'tech')) return res.status(403).json({ success: false, error: 'perm', msg: 'អ្នកមិនមានសិទ្ធិធ្វើការនេះទេ' });
    res.json({ success: true, jobs: await extJobs(w, email) });
  });
  route('post', '/api/biz/ext-pay', 'owner', async (req, res, w, me, b) => {
    const m = (await pool.query('SELECT * FROM biz_members WHERE id = $1 AND biz_id = $2', [parseInt(b.memberId, 10), w.biz.id])).rows[0];
    if (!m) return res.status(404).json({ success: false, msg: 'រកជាងមិនឃើញ' });
    const ids = (Array.isArray(b.ids) ? b.ids : []).map((x) => parseInt(x, 10)).filter((x) => x > 0).slice(0, 200);
    if (!ids.length) return res.status(400).json({ success: false, msg: 'សូមធីករើសទូរសព្ទដែលចង់ទូទាត់' });
    const { wallet, cur } = wc(b);
    const jobs = (await extJobs(w, m.email)).filter((j) => ids.includes(j.id) && j.left > 0);
    if (!jobs.length) return res.status(400).json({ success: false, msg: 'ទូរសព្ទទាំងនេះទូទាត់រួចហើយ' });
    const amount = Math.round(jobs.reduce((s, j) => s + convCur(j.left, j.cur, cur, w.biz.rate), 0) * 100) / 100;
    const now = (await balances(w.biz.id))[wallet][cur]; if (amount > now) return res.status(400).json({ success: false, msg: 'លុយក្នុងកាបូបនេះមិនគ្រប់ទេ (មាន ' + fmt(now, cur) + ')' });
    const t = await addTx(w, me, { kind: 'expense', wallet, cur, amount: -amount, cat: EXT_CAT, note: '🏍 ' + (m.name || '') + ' · ' + jobs.map((j) => '#' + j.id + ' ' + j.model).join(', ') });
    const at = new Date().toISOString();
    for (const j of jobs) {
      const r = (await pool.query('SELECT works FROM biz_repairs WHERE id = $1', [j.id])).rows[0];
      const works = r.works;
      // mark this technician's unpaid lines of this phone as paid (lines paid by a payment cancelled later are paid again now)
      const txIds = works.filter((e) => e.paid_tx).map((e) => e.paid_tx);
      const voided = new Set(txIds.length ? (await pool.query('SELECT id FROM biz_tx WHERE id = ANY($1::int[]) AND void', [txIds])).rows.map((x) => x.id) : []);
      works.forEach((e) => { if (e.by === m.email && e.owe && (!e.paid_at || voided.has(e.paid_tx))) { e.paid_at = at; e.paid_tx = t.id; } });
      await pool.query('UPDATE biz_repairs SET works = $1::jsonb WHERE id = $2', [JSON.stringify(works), j.id]);
    }
    log(w.biz.id, me, 'tech_pay', (m.name || '') + ' · 🏍 ' + jobs.length + ' គ្រឿង · ' + fmt(amount, cur));
    sendNotice(norm(me), m.email, '💵 ហាង ' + w.biz.name + ' បានទូទាត់ឲ្យអ្នក ' + fmt(amount, cur) + ' (' + jobs.length + ' គ្រឿង)').catch(() => {});
    res.json({ success: true, amount, n: jobs.length });
  });
  // 💸 pawn totals: the money out in pawns now, interest owed, overdue, interest received
  route('get', '/api/biz/pawn-summary', 'pawn', async (req, res, w) => {
    const open = (await pool.query("SELECT * FROM biz_pawns WHERE biz_id = $1 AND status = 'open'", [w.biz.id])).rows.map(pawnNow);
    const s = { n: open.length, principal: { khr: 0, usd: 0 }, owe: { khr: 0, usd: 0 }, over: { n: 0, khr: 0, usd: 0 } };
    open.forEach((p) => { s.principal[p.cur] += Number(p.principal); s.owe[p.cur] += Math.max(0, Number(p.left != null ? p.left : p.owe || 0)); if (p.overdue || p.late > 0 || (p.due_day && String(p.due_day).slice(0, 10) < kToday())) { s.over.n++; s.over[p.cur] += Number(p.principal); } });
    const got = (await pool.query(`SELECT cur, COALESCE(SUM(amount) FILTER (WHERE created_at >= date_trunc('day', NOW() AT TIME ZONE 'Asia/Phnom_Penh') AT TIME ZONE 'Asia/Phnom_Penh'), 0) AS d,
      COALESCE(SUM(amount) FILTER (WHERE created_at >= date_trunc('month', NOW() AT TIME ZONE 'Asia/Phnom_Penh') AT TIME ZONE 'Asia/Phnom_Penh'), 0) AS m, COALESCE(SUM(amount), 0) AS a
      FROM biz_tx WHERE biz_id = $1 AND kind = 'pawn_int' AND NOT void GROUP BY cur`, [w.biz.id])).rows;
    s.int = { day: { khr: 0, usd: 0 }, month: { khr: 0, usd: 0 }, all: { khr: 0, usd: 0 } };
    got.forEach((x) => { if (x.cur in s.int.day) { s.int.day[x.cur] = Number(x.d); s.int.month[x.cur] = Number(x.m); s.int.all[x.cur] = Number(x.a); } });
    res.json({ success: true, summary: s });
  });
  route('post', '/api/biz/repair-stock', 'stock', async (req, res, w, me, b) => {        // our own phone repaired → on sale
    const r = (await pool.query("UPDATE biz_repairs SET status = 'stocked', picked_at = NOW(), picked_by = $1 WHERE id = $2 AND biz_id = $3 AND kind = 'internal' AND status = 'done' RETURNING *", [norm(me), parseInt(b.id, 10), w.biz.id])).rows[0];
    if (!r) return res.status(400).json({ success: false, msg: 'មិនទាន់ជួសជុលរួច' });
    const p = await toStock(w, r.model, r.imei, Number(r.cost), r.cur, r.product_id);
    log(w.biz.id, me, 'repair_stock', r.model + ' → 📦');
    res.json({ success: true, productId: p.id });
  });
  route('post', '/api/biz/pawn-settings', 'owner', async (req, res, w, me, b) => {
    const cfg = { on: b.on === true, rate: money(b.rate) || PAWN_DEF.rate, cur: b.cur === 'usd' ? 'usd' : 'khr', days: Math.min(365, Math.max(1, parseInt(b.days, 10) || 10)),
      min: Math.min(60, Math.max(0, parseInt(b.min, 10) || 0)), lockRate: b.lockRate === true,
      rules: (Array.isArray(b.rules) ? b.rules : []).slice(0, 12).map((x) => ({ from: Math.max(0, money(x.from) || 0), to: Math.max(0, money(x.to) || 0), kind: x.kind === 'pct' ? 'pct' : 'fix', v: Math.max(0, Number(String(x.v).replace(/[,\s៛%]/g, '')) || 0) }))
        .filter((x) => x.v > 0 && (!x.to || x.to > x.from)).sort((x, y) => x.from - y.from) };
    const types = list(b.repair_types, 40, 60);
    cfg.on = feats(w.biz).pawn;                                                       // on / off is in 🧩 parts
    await pool.query('UPDATE biz SET pawn = $1::jsonb, repair_types = $2::jsonb WHERE id = $3', [JSON.stringify(cfg), JSON.stringify(types), w.biz.id]);
    log(w.biz.id, me, 'pawn_settings', (cfg.on ? 'បើក' : 'បិទ') + ' · ' + fmt(cfg.rate, cfg.cur) + '/ថ្ងៃ · ' + cfg.days + ' ថ្ងៃ · យ៉ាងតិច ' + cfg.min + ' ថ្ងៃ');
    res.json({ success: true });
  });

  // ================= 🛡 CamFeed: price of the plan, payments to check, the shops =================
  if (app && adminGate) app.post('/api/admin/biz', async (req, res) => {
    const b = req.body || {};
    try {
      const a = await adminGate(req, res); if (!a) return;
      await ensure();
      const act = String(b.action || 'list');
      if (act === 'list') {
        const st = ['pending', 'approved', 'rejected'].includes(b.status) ? b.status : 'pending';
        const reqs = (await pool.query('SELECT q.*, z.name AS shop FROM biz_plan_requests q JOIN biz z ON z.id = q.biz_id WHERE q.status = $1 ORDER BY q.id DESC LIMIT 100', [st])).rows;
        const shops = (await pool.query(`SELECT z.id, z.name, z.kind, z.features, z.created_at, z.plan_ends, z.owner_email, z.status, z.status_note, z.parent_id, z.branches, z.branches_ends,
          (SELECT COUNT(*) FROM biz c WHERE c.parent_id = z.id)::int AS n_branches, (SELECT COUNT(*) FROM biz_products p WHERE p.biz_id = z.id AND p.active)::int AS goods,
          (SELECT COUNT(*) FROM biz_members m WHERE m.biz_id = z.id)::int AS staff, (SELECT MAX(created_at) FROM biz_tx t WHERE t.biz_id = z.id) AS last_at FROM biz z ORDER BY (z.status = 'pending') DESC, z.id DESC LIMIT 200`)).rows;
        const nm = await names(reqs.map((x) => x.owner_email).concat(shops.map((x) => x.owner_email)));
        return res.json({ success: true, cfg: await planCfg(), tiers: await branchTiers(), requests: reqs.map((x) => Object.assign(x, { owner: nm[norm(x.owner_email)] || '' })), shops: shops.map((x) => Object.assign(x, { owner: nm[norm(x.owner_email)] || '' })) });
      }
      if (act === 'cfg') {
        if (!a.isSuperAdmin) return res.status(403).json({ success: false, error: 'Only a Super Admin can change prices.' });
        const c = { trial: Math.min(365, Math.max(0, parseInt(b.trial, 10) || 0)), month: Math.max(0, Math.round((Number(b.month) || 0) * 100) / 100), year: Math.max(0, Math.round((Number(b.year) || 0) * 100) / 100), staff: Math.min(200, Math.max(1, parseInt(b.staff, 10) || 1)) };
        await pool.query("INSERT INTO biz_cfg (k, v) VALUES ('plan', $1::jsonb) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v", [JSON.stringify(c)]);
        if (audit) audit(a.adminEmail, 'biz_plan_cfg', '', JSON.stringify(c));
        return res.json({ success: true, cfg: c });
      }
      if (act === 'tiers') {                                              // 🏬 branch prices (separate from the menu's)
        if (!a.isSuperAdmin) return res.status(403).json({ success: false, error: 'Only a Super Admin can change prices.' });
        const t = (Array.isArray(b.tiers) ? b.tiers : []).slice(0, 10).map((x) => ({ from: Math.max(2, parseInt(x.from, 10) || 2), to: Math.max(2, parseInt(x.to, 10) || 2), staff: Math.min(200, Math.max(1, parseInt(x.staff, 10) || 3)), month: Math.max(0, Math.round((Number(x.month) || 0) * 100) / 100), year: Math.max(0, Math.round((Number(x.year) || 0) * 100) / 100) }))
          .filter((x) => x.to >= x.from).sort((x, y) => x.from - y.from);
        await pool.query("INSERT INTO biz_cfg (k, v) VALUES ('branch_tiers', $1::jsonb) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v", [JSON.stringify(t)]);
        if (audit) audit(a.adminEmail, 'biz_branch_tiers', '', JSON.stringify(t));
        return res.json({ success: true, tiers: t });
      }
      if (act === 'decide') {
        const ok = b.ok === true, note = clip(b.note, 300);
        const q = (await pool.query("UPDATE biz_plan_requests SET status = $1, note = $2, decided_by = $3, decided_at = NOW() WHERE id = $4 AND status = 'pending' RETURNING *", [ok ? 'approved' : 'rejected', note, a.adminEmail, parseInt(b.id, 10)])).rows[0];
        if (!q) return res.status(400).json({ success: false, error: 'Already decided.' });
        const z = (await pool.query('SELECT * FROM biz WHERE id = $1', [q.biz_id])).rows[0];
        if (q.kind === 'branch') {                                         // 🏬 a branch plan: more shops until the end date
          if (ok && z) {
            const from = z.branches_ends && new Date(z.branches_ends) > new Date() ? new Date(z.branches_ends) : new Date();
            const to = new Date(from); if (q.period === 'year') to.setFullYear(to.getFullYear() + 1); else to.setMonth(to.getMonth() + 1);
            await pool.query('UPDATE biz SET branches = $1, branches_ends = $2 WHERE id = $3', [Math.max(2, q.branches), to.toISOString(), z.id]);
            if (q.staff > 0) await pool.query('UPDATE biz SET staff_limit = GREATEST(staff_limit, $1) WHERE owner_email = $2', [q.staff, z.owner_email]);   // 👥 the package's staff, in every shop / branch
          }
          if (audit) audit(a.adminEmail, ok ? 'biz_branch_ok' : 'biz_branch_no', q.owner_email, q.branches + ' · ' + q.period + ' $' + q.usd + (note ? ' · ' + note : ''));
          sendNotice(a.adminEmail, q.owner_email, ok ? '🏬 គម្រោងសាខា (' + q.branches + ' សាខា · ' + (q.period === 'year' ? '1 ឆ្នាំ' : '1 ខែ') + ') នៃ «' + (z ? z.name : '') + '» ចាប់ផ្ដើមហើយ។ អរគុណ!'
            : '🏬 CamFeed មិនទាន់អាចបើកគម្រោងសាខាបានទេ' + (note ? '៖ ' + note : '។') + ' សូមទាក់ទង CamFeed។').catch(() => {});
          return res.json({ success: true });
        }
        if (ok && z) {                                                       // the time goes on after what is left (trial or paid)
          const p = await planOf(z), from = p.ends && p.ends > new Date() ? p.ends : new Date();
          const to = new Date(from); if (q.period === 'year') to.setFullYear(to.getFullYear() + 1); else to.setMonth(to.getMonth() + 1);
          await pool.query('UPDATE biz SET plan_ends = $1, staff_limit = GREATEST(staff_limit, $2) WHERE id = $3', [to.toISOString(), q.staff, z.id]);
        }
        if (audit) audit(a.adminEmail, ok ? 'biz_plan_ok' : 'biz_plan_no', q.owner_email, q.period + ' $' + q.usd + (note ? ' · ' + note : ''));
        sendNotice(a.adminEmail, q.owner_email, ok ? '📱 គម្រោងប្រព័ន្ធគ្រប់គ្រងហាង «' + (z ? z.name : '') + '» (' + (q.period === 'year' ? '1 ឆ្នាំ' : '1 ខែ') + ') ចាប់ផ្ដើមហើយ។ អរគុណ!'
          : '📱 CamFeed មិនទាន់អាចបើកគម្រោងប្រព័ន្ធគ្រប់គ្រងហាងបានទេ' + (note ? '៖ ' + note : '។') + ' សូមទាក់ទង CamFeed។').catch(() => {});
        return res.json({ success: true });
      }
      if (act === 'status') {                                             // ✅ open a new shop · ⛔ close one · ↩ open again
        const to = ['approved', 'rejected', 'blocked'].includes(b.to) ? b.to : null; if (!to) return res.status(400).json({ success: false });
        const note = clip(b.note, 300);
        const z = (await pool.query('UPDATE biz SET status = $1, status_note = $2 WHERE id = $3 RETURNING id, owner_email, name', [to, note, parseInt(b.id, 10)])).rows[0];
        if (!z) return res.status(404).json({ success: false });
        log(z.id, a.adminEmail, 'status', to + (note ? ' · ' + note : ''));
        if (audit) audit(a.adminEmail, 'biz_' + to, z.owner_email, z.name + (note ? ' · ' + note : ''));
        sendNotice(a.adminEmail, z.owner_email, to === 'approved' ? '📱 ប្រព័ន្ធគ្រប់គ្រងហាង «' + z.name + '» ប្រើបានហើយ! បើកនៅ Menu › ប្រព័ន្ធគ្រប់គ្រង។'
          : to === 'rejected' ? '📱 ប្រព័ន្ធគ្រប់គ្រងហាង «' + z.name + '» មិនទាន់អនុម័តទេ' + (note ? '៖ ' + note : '។') + ' សូមទាក់ទង CamFeed។'
          : '📱 ប្រព័ន្ធគ្រប់គ្រងហាង «' + z.name + '» ត្រូវបានបិទ' + (note ? '៖ ' + note : '។') + ' សូមទាក់ទង CamFeed។').catch(() => {});
        return res.json({ success: true });
      }
      if (act === 'kind') {                                               // 🔁 only CamFeed can change the kind of shop (the owner can not)
        const kind = b.kind === 'general' ? 'general' : 'phone', f = kind === 'phone' ? { imei: true, repair: true, pawn: false } : { imei: false, repair: false, pawn: false };
        const z = (await pool.query("UPDATE biz SET kind = $1, features = $2::jsonb, pawn = jsonb_set(COALESCE(pawn, '{}'::jsonb), '{on}', 'false'::jsonb) WHERE id = $3 RETURNING id, owner_email, name", [kind, JSON.stringify(f), parseInt(b.id, 10)])).rows[0];
        if (!z) return res.status(404).json({ success: false });
        log(z.id, a.adminEmail, 'kind', kind === 'phone' ? '📱 ហាងទូរសព្ទ' : '🛒 ហាងលក់ទំនិញទូទៅ');
        if (audit) audit(a.adminEmail, 'biz_kind', z.owner_email, z.name + ' → ' + kind);
        sendNotice(a.adminEmail, z.owner_email, '📱 ប្រភេទហាង «' + z.name + '» ត្រូវបានប្ដូរទៅជា ' + (kind === 'phone' ? '📱 ហាងទូរសព្ទ' : '🛒 ហាងលក់ទំនិញទូទៅ') + '។ ទិន្នន័យទាំងអស់នៅដដែល។').catch(() => {});
        return res.json({ success: true });
      }
      if (act === 'give') {                                               // a gift / a fix: set the end date and the staff number by hand
        if (!a.isSuperAdmin) return res.status(403).json({ success: false, error: 'Only a Super Admin can do this.' });
        const days = Math.min(3650, Math.max(0, parseInt(b.days, 10) || 0)), staff = Math.min(200, Math.max(1, parseInt(b.staff, 10) || 1));
        if (b.branches !== undefined && b.branches !== '') {             // 🎁 branches as a gift too (until the same day)
          const nb = Math.min(60, Math.max(1, parseInt(b.branches, 10) || 1));
          await pool.query("UPDATE biz SET branches = $1, branches_ends = NOW() + ($2 || ' days')::interval WHERE id = $3", [nb, String(days), parseInt(b.id, 10)]);
        }
        const z = (await pool.query('UPDATE biz SET plan_ends = NOW() + ($1 || \' days\')::interval, staff_limit = $2 WHERE id = $3 RETURNING owner_email, name', [String(days), staff, parseInt(b.id, 10)])).rows[0];
        if (z && audit) audit(a.adminEmail, 'biz_give', z.owner_email, z.name + ' · ' + days + ' days · ' + staff + ' staff');
        return res.json({ success: true });
      }
      res.status(400).json({ success: false, error: 'Unknown action.' });
    } catch (e) { console.error('[biz] admin:', e.message); res.status(500).json({ success: false, error: 'Failed.' }); }
  });
  const pendingCount = async () => { try { await ensure(); return Number((await pool.query("SELECT (SELECT COUNT(*) FROM biz_plan_requests WHERE status = 'pending') + (SELECT COUNT(*) FROM biz WHERE status = 'pending') AS n")).rows[0].n) || 0; } catch (e) { return 0; } };

  return { ensure, pendingCount };
};
