// 🎖 Badges of Party Room: Level (earned by activity), VIP (bought, 6 tiers) and Star (earned, CamFeed decides) — three separate systems.
// Every badge is drawn by the app / website itself from these settings (shape + colours + animation + names), so CamFeed changes
// a colour, a name, a level range or a VIP price in Admin › 🎖 Badges and every phone shows it at once (no new app).
// Saved in creator_settings as 'badges:config' (the whole list; "reset" = back to these defaults).
const DEFAULTS = {
  level: [
    { from: 1, to: 10, km: 'ប្រាក់ · ខៀវ', en: 'Silver / Blue', shape: 'round', rim: ['#ffffff', '#b9c4d4', '#7d8ba1'], core: ['#6aa3ff', '#2453c7'], chip: ['#7fa8e8', '#3a63c2'], anim: 'none' },
    { from: 11, to: 30, km: 'មាស', en: 'Gold', shape: 'shield', rim: ['#fff4c2', '#e6b53e', '#9a6a12'], core: ['#f7c948', '#c78a12'], chip: ['#f2c14e', '#b9800f'], anim: 'none' },
    { from: 31, to: 50, km: 'ប្លាទីន', en: 'Platinum', shape: 'hex', rim: ['#ffffff', '#cfe3ea', '#7fa3b2'], core: ['#9fe3f0', '#3f8da3'], chip: ['#8fd3e2', '#3a8299'], anim: 'none' },
    { from: 51, to: 70, km: 'ត្បូងទទឹមក្រហម', en: 'Ruby Red', shape: 'wings', rim: ['#ffe1a8', '#e0a23a', '#8c5a10'], core: ['#ff5a6e', '#a3122e'], chip: ['#ef4d63', '#9e1530'], anim: 'none' },
    { from: 71, to: 90, km: 'ស្វាយរាជ', en: 'Royal Purple', shape: 'crown', rim: ['#ffe9a3', '#d9a73a', '#7d5410'], core: ['#a066ff', '#4a1aa8'], chip: ['#9b5cf6', '#4b1aa3'], anim: 'none' },
    { from: 91, to: 100, km: 'មាសរឿងព្រេង', en: 'Legendary', shape: 'legend', rim: ['#fff1b0', '#f1c040', '#8a5a00'], core: ['#2b2338', '#0b0812'], chip: ['#3a2f12', '#0e0b06'], anim: 'aura' },
  ],
  vip: [
    { km: 'VIP ប្រាក់', en: 'VIP Silver', body: ['#f4f7fb', '#a9b6c8', '#6c7a90'], edge: ['#ffffff', '#b5c1d1', '#6c7a90'], text: '#ffffff', name: '#dbe4f0', frame: ['#e6edf6', '#8c9bb0', '#e6edf6'], deco: 'none', price: 0, days: 0 },
    { km: 'VIP មាស', en: 'VIP Gold', body: ['#3a2a06', '#14100a'], edge: ['#fff1b8', '#e3ad2f', '#8f5f0b'], text: '#f6cd55', name: '#f6cd55', frame: ['#fde68a', '#d4a017', '#fde68a'], deco: 'laurel', price: 0, days: 0 },
    { km: 'VIP ប្លាទីន', en: 'VIP Platinum', body: ['#e9fbff', '#8ad6e6', '#3b8aa0'], edge: ['#ffffff', '#b5e3ee', '#3b8aa0'], text: '#ffffff', name: '#9ee8f5', frame: ['#e0fbff', '#5fc4d9', '#e0fbff'], deco: 'facet', price: 0, days: 0 },
    { km: 'VIP រាជ', en: 'VIP Royal', body: ['#3f6be0', '#152a7a'], edge: ['#fff0b3', '#e5b13a', '#8a5c0c'], text: '#ffe08a', name: '#9cc3ff', frame: ['#2f5bd3', '#f2c94c', '#2f5bd3'], deco: 'crown', price: 0, days: 0 },
    { km: 'VIP អធិរាជ', en: 'VIP Imperial', body: ['#e2303f', '#7a0d1c'], edge: ['#fff0b3', '#e5b13a', '#8a5c0c'], text: '#ffe08a', name: '#ff9aa6', frame: ['#c81e2f', '#f2c94c', '#c81e2f'], deco: 'bigcrown', price: 0, days: 0 },
    { km: 'VIP រឿងព្រេង', en: 'VIP Legend', body: ['#2a2030', '#07050b'], edge: ['#fff3b8', '#f0bd3a', '#8a5a00'], text: '#f7d774', name: '#f7d774', frame: ['#f7d774', '#ff6b9a', '#8b5cf6', '#f7d774'], deco: 'legend', price: 0, days: 0 },
  ],
  star: [
    { km: 'តារាកំពុងរះ', en: 'Rising Star', c: ['#7ef0c8', '#14a37f'], ring: '#0f766e', rule_km: 'ផ្សាយ 20 ម៉ោងក្នុង 30 ថ្ងៃ · អ្នកតាមដាន 300', rule_en: '20 hours in 30 days · 300 followers' },
    { km: 'តារាពេញនិយម', en: 'Popular Star', c: ['#ffb199', '#f0476a'], ring: '#be123c', rule_km: 'អ្នកស្ដាប់ជាមធ្យម 30 · អ្នកតាមដាន 2,000', rule_en: '30 listeners on average · 2,000 followers' },
    { km: 'តារាឆ្នើម', en: 'Elite Star', c: ['#f4f0ff', '#a78bfa'], ring: '#5b21b6', rule_km: 'ទទួលកាដូ 3 ខែជាប់គ្នា · គ្មានការរាយការណ៍ធ្ងន់', rule_en: 'Gifts 3 months in a row · no serious reports' },
    { km: 'តារារាជ', en: 'Royal Star', c: ['#fff1b0', '#e5a823'], ring: '#1e3a8a', rule_km: 'ចំណាត់ថ្នាក់កំពូល 10 ក្នុងខែ', rule_en: 'Top 10 of the month' },
    { km: 'តារារឿងព្រេង', en: 'Legend Star', c: ['#fff3b8', '#f0bd3a'], ring: '#0b0812', rule_km: 'CamFeed ជ្រើសរើសផ្ទាល់', rule_en: 'Chosen by CamFeed' },
  ],
};
const LV_SHAPES = ['round', 'shield', 'hex', 'wings', 'crown', 'legend'];
const VIP_DECO = ['none', 'laurel', 'facet', 'crown', 'bigcrown', 'legend'];
const ANIMS = ['none', 'aura'];

let pool = null, cache = null, cacheAt = 0;
const clone = (o) => JSON.parse(JSON.stringify(o));
const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim().toLowerCase() : d);
const cols = (v, d, min, max) => (Array.isArray(v) && v.length >= min && v.length <= max ? v.map((x, i) => hex(x, d[Math.min(i, d.length - 1)])) : d);
const txt = (v, d, n) => (typeof v === 'string' && v.trim() ? v.trim().replace(/[<>]/g, '').slice(0, n || 40) : d);
// 🖼 (366) a level range may use a PICTURE made by CamFeed (Admin uploads it): stored in the database, or the Khmer starter set in /badges/
const imgOk = (v) => (typeof v === 'string' && (/^\/badge-img\/\d{1,9}$/.test(v) || /^\/badges\/kh-lv[1-9]\.png$/.test(v)) ? v : '');
const KH_SET = ['/badges/kh-lv1.png', '/badges/kh-lv2.png', '/badges/kh-lv3.png', '/badges/kh-lv4.png', '/badges/kh-lv5.png', '/badges/kh-lv6.png'];
const int = (v, d, lo, hi) => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= lo && n <= hi ? n : d; };

// anything wrong in what Admin saved falls back to the default of that place (a bad colour never breaks a badge)
function clean(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = clone(DEFAULTS);
  if (Array.isArray(r.level) && r.level.length) {
    out.level = r.level.slice(0, 12).map((x, i) => {
      const d = DEFAULTS.level[Math.min(i, DEFAULTS.level.length - 1)];
      const from = int(x.from, d.from, 1, 1000), to = int(x.to, d.to, 1, 1000);
      return { from: Math.min(from, to), to: Math.max(from, to), km: txt(x.km, d.km), en: txt(x.en, d.en), shape: LV_SHAPES.includes(x.shape) ? x.shape : d.shape,
        rim: cols(x.rim, d.rim, 2, 4), core: cols(x.core, d.core, 2, 4), chip: cols(x.chip, d.chip, 2, 2), anim: ANIMS.includes(x.anim) ? x.anim : d.anim,
        img: imgOk(x.img), ink: hex(x.ink, '#ffffff') };
    }).sort((a, b) => a.from - b.from);
  }
  if (Array.isArray(r.vip)) {
    out.vip = DEFAULTS.vip.map((d, i) => {
      const x = r.vip[i] && typeof r.vip[i] === 'object' ? r.vip[i] : {};
      return { km: txt(x.km, d.km), en: txt(x.en, d.en), body: cols(x.body, d.body, 2, 4), edge: cols(x.edge, d.edge, 2, 4), text: hex(x.text, d.text), name: hex(x.name, d.name),
        frame: cols(x.frame, d.frame, 2, 5), deco: VIP_DECO.includes(x.deco) ? x.deco : d.deco, price: int(x.price, 0, 0, 100000000), days: int(x.days, 0, 0, 3650) };
    });
  }
  if (Array.isArray(r.star)) {
    out.star = DEFAULTS.star.map((d, i) => {
      const x = r.star[i] && typeof r.star[i] === 'object' ? r.star[i] : {};
      return { km: txt(x.km, d.km), en: txt(x.en, d.en), c: cols(x.c, d.c, 2, 2), ring: hex(x.ring, d.ring), rule_km: txt(x.rule_km, d.rule_km, 200), rule_en: txt(x.rule_en, d.rule_en, 200) };
    });
  }
  return out;
}

async function load() {
  const r = await pool.query("SELECT value FROM creator_settings WHERE key = 'badges:config'").catch(() => ({ rows: [] }));
  let raw = null; try { raw = r.rows[0] ? JSON.parse(r.rows[0].value) : null; } catch (e) { raw = null; }
  cache = clean(raw); cacheAt = Date.now();
  return cache;
}
// sync: the last known settings (refreshed in the background every 30 s); before the first load → defaults
function cfg() { if (pool && Date.now() - cacheAt > 30000) { cacheAt = Date.now(); load().catch(() => {}); } return cache || clone(DEFAULTS); }

function install({ app, pool: p, adminGate, audit }) {
  pool = p; load().catch(() => {});
  let imgReady = null;
  const imgTable = () => imgReady || (imgReady = pool.query('CREATE TABLE IF NOT EXISTS badge_imgs (id SERIAL PRIMARY KEY, mime TEXT NOT NULL, data BYTEA NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW())').catch((e) => { imgReady = null; throw e; }));
  // 🖼 a badge picture (anyone may see it: it is shown next to names) — never changes, so phones keep it
  app.get('/badge-img/:id', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10); if (!(id > 0 && id < 1e9)) return res.status(404).end();
      await imgTable();
      const r = (await pool.query('SELECT mime, data FROM badge_imgs WHERE id = $1', [id])).rows[0];
      if (!r) return res.status(404).end();
      res.set('Content-Type', r.mime); res.set('Cache-Control', 'public, max-age=31536000, immutable'); res.set('X-Content-Type-Options', 'nosniff');
      res.end(r.data);
    } catch (e) { res.status(404).end(); }
  });
  app.get('/api/badges', async (req, res) => {
    try { res.set('Cache-Control', 'public, max-age=60'); res.json({ success: true, config: Date.now() - cacheAt > 30000 ? await load() : cache || await load() }); }
    catch (e) { res.json({ success: true, config: clone(DEFAULTS) }); }
  });
  app.post('/api/admin/badges', async (req, res) => {
    try {
      const a = await adminGate(req, res); if (!a) return;
      const b = req.body || {};
      // 🖼 (366) a picture for one level range: PNG / WebP, at most 60 KB (the number is written on it by the app)
      if (b.action === 'img' || b.action === 'img_del' || b.action === 'kh_set') {
        if (!a.isSuperAdmin) return res.status(403).json({ success: false, error: 'Only a Super Admin can change the badges.' });
        const c = clone(await load());
        if (b.action === 'kh_set') c.level.forEach((t, i) => { t.img = KH_SET[Math.min(i, KH_SET.length - 1)]; t.ink = i >= KH_SET.length - 1 ? '#f7d774' : '#ffffff'; });
        else {
          const i = int(b.i, -1, 0, c.level.length - 1); if (i < 0) return res.status(400).json({ success: false, error: 'Which level range?' });
          if (b.action === 'img_del') c.level[i].img = '';
          else {
            const m = /^data:(image\/(?:png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.imgData || ''));
            if (!m) return res.status(400).json({ success: false, error: 'Please choose a PNG or WebP picture.' });
            const buf = Buffer.from(m[2], 'base64');
            const png = buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47, webp = buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
            if (!(m[1] === 'image/png' ? png : webp)) return res.status(400).json({ success: false, error: 'Please choose a PNG or WebP picture.' });
            if (buf.length > 60 * 1024) return res.status(413).json({ success: false, error: 'The picture is too big (at most 60 KB).' });
            await imgTable();
            const id = (await pool.query('INSERT INTO badge_imgs (mime, data) VALUES ($1, $2) RETURNING id', [m[1], buf])).rows[0].id;
            c.level[i].img = '/badge-img/' + id;
          }
        }
        await pool.query("INSERT INTO creator_settings (key, value) VALUES ('badges:config', $1) ON CONFLICT (key) DO UPDATE SET value = $1", [JSON.stringify(clean(c))]);
        try { audit(a.adminEmail, 'badges_' + b.action, null, ''); } catch (e) {}
        return res.json({ success: true, config: await load(), defaults: DEFAULTS, isSuperAdmin: a.isSuperAdmin });
      }
      if (b.action === 'save' || b.action === 'reset') {
        if (!a.isSuperAdmin) return res.status(403).json({ success: false, error: 'Only a Super Admin can change the badges.' });
        if (b.action === 'reset') await pool.query("DELETE FROM creator_settings WHERE key = 'badges:config'");
        else await pool.query("INSERT INTO creator_settings (key, value) VALUES ('badges:config', $1) ON CONFLICT (key) DO UPDATE SET value = $1", [JSON.stringify(clean(b.config))]);
        await load();
        try { audit(a.adminEmail, 'badges_' + b.action, null, ''); } catch (e) {}
      }
      res.json({ success: true, config: await load(), defaults: DEFAULTS, isSuperAdmin: a.isSuperAdmin });
    } catch (e) { console.error('badges', e.message); res.status(500).json({ success: false, error: 'Could not save.' }); }
  });
}

module.exports = { install, cfg, DEFAULTS };
