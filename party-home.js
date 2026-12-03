// 🏠 (369) "My room" — each person's ONE Party Room that stays (like the big live apps): its own name, notice, cover picture,
// background and room number, apart from the owner's profile. Closing the live room does not remove it: the next time the owner
// opens a room it is the same room (same name, number, followers). People can open the room's page any time (open or closed),
// follow it (they hear when it opens), go in when it is open, or go to the owner's profile.
// 🖼 Backgrounds: CamFeed (Admin › Party Room › Backgrounds) puts pictures (e.g. Angkor Wat); one is the default; the owner picks one.
// 🤝 Helpers saved by the owner become helpers by themselves each time they come into the owner's room.
'use strict';

module.exports = function installPartyHome({ app, pool, adminGate, audit }) {
  const norm = (e) => String(e || '').trim().toLowerCase();
  const me = (req, res) => { const e = norm(req.authEmail); if (!e) res.status(401).json({ success: false, error: 'Please log in.' }); return e; };
  const clean = (v, n) => String(v || '').replace(/[\u0000-\u0008\u000b-\u001f<>]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, n);
  const STALE_SEC = 40;
  const NO_BASE = 100000;   // room numbers start at 100001
  let ready = null;
  const ensure = () => ready || (ready = (async () => {
    await pool.query(`CREATE TABLE IF NOT EXISTS party_homes (id SERIAL PRIMARY KEY, owner_email TEXT NOT NULL UNIQUE, name TEXT NOT NULL DEFAULT '',
      notice TEXT NOT NULL DEFAULT '', cover BYTEA, cover_mime TEXT, cover_v INTEGER NOT NULL DEFAULT 0, bg INTEGER, helpers TEXT[] NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await pool.query(`CREATE TABLE IF NOT EXISTS party_bgs (id SERIAL PRIMARY KEY, name TEXT NOT NULL DEFAULT '', mime TEXT NOT NULL, data BYTEA NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0, is_on BOOLEAN NOT NULL DEFAULT TRUE, is_default BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    // (373) 🛕 the first time: CamFeed's own Angkor Wat background (small temple at the top) is put in as the ⭐ default.
    // Only once — if Admin later removes it, it does not come back.
    const seeded = (await pool.query("SELECT 1 FROM creator_settings WHERE key = 'party_bgs:seeded'").catch(() => ({ rows: [{}] }))).rows.length;
    if (!seeded) {
      try {
        const buf = require('fs').readFileSync(require('path').join(__dirname, 'public', 'party-bg', 'angkor-top.jpg'));
        const any = (await pool.query('SELECT 1 FROM party_bgs LIMIT 1')).rows.length;
        await pool.query('INSERT INTO party_bgs (name, mime, data, sort, is_default) VALUES ($1, $2, $3, 0, $4)', ['អង្គរវត្ត', 'image/jpeg', buf, !any]);
      } catch (e) { console.error('[party-home] seed:', e.message); }
      await pool.query("INSERT INTO creator_settings (key, value) VALUES ('party_bgs:seeded', '1') ON CONFLICT (key) DO NOTHING").catch(() => {});
    }
  })().catch((e) => { ready = null; throw e; }));
  setTimeout(() => ensure().catch((e) => console.error('[party-home] schema:', e.message)), 4000);

  // ---- small memory (the room's state is asked every ~2 s) ----
  const memo = new Map();
  const cached = async (k, ms, fn) => { const x = memo.get(k); if (x && Date.now() - x.at < ms) return x.v; const v = await fn(); memo.set(k, { at: Date.now(), v }); return v; };
  const forget = (owner) => { memo.delete('home:' + norm(owner)); memo.delete('bgs'); };

  const pub = (h) => (h ? { no: NO_BASE + h.id, name: h.name || '', notice: h.notice || '', cover_v: h.cover_v || 0, bg: h._bg || '' } : null);
  async function bgList() {
    return cached('bgs', 30000, async () => (await pool.query('SELECT id, name, is_default FROM party_bgs WHERE is_on ORDER BY sort, id')).rows);
  }
  async function bgUrl(id) {
    const l = await bgList();
    const x = (id && l.find((b) => b.id === id)) || l.find((b) => b.is_default);
    return x ? '/party-bg/' + x.id : '';
  }
  async function homeOf(owner) {
    owner = norm(owner); if (!owner) return null;
    await ensure();
    return cached('home:' + owner, 10000, async () => {
      const h = (await pool.query('SELECT id, owner_email, name, notice, cover_v, bg, helpers FROM party_homes WHERE owner_email = $1', [owner])).rows[0] || null;
      if (h) h._bg = await bgUrl(h.bg); else return { _none: true, _bg: await bgUrl(null) };
      return h;
    });
  }
  async function ensureHome(owner) {
    owner = norm(owner);
    await ensure();
    const r = await pool.query(`INSERT INTO party_homes (owner_email, name) VALUES ($1, COALESCE((SELECT title FROM party_rooms WHERE owner_email = $1 AND title <> '' ORDER BY id DESC LIMIT 1), ''))
                                ON CONFLICT (owner_email) DO UPDATE SET owner_email = EXCLUDED.owner_email RETURNING *`, [owner]);
    forget(owner);
    return r.rows[0];
  }
  // for party.js
  const api = {
    // what the room shows: number, name, notice, background (also before the owner ever saved anything)
    async info(owner) {
      let h = await homeOf(owner).catch(() => null); if (!h) return null;
      if (h._none) { await ensureHome(owner).catch(() => {}); h = await homeOf(owner).catch(() => null); if (!h || h._none) return null; }   // every room gets its number
      return pub(h);
    },
    async infoMany(owners) {
      const out = new Map(); const list = [...new Set(owners.map(norm))].filter(Boolean); if (!list.length) return out;
      await ensure();
      const r = await pool.query('SELECT id, owner_email, name, cover_v, bg FROM party_homes WHERE owner_email = ANY($1)', [list]).catch(() => ({ rows: [] }));
      for (const h of r.rows) { h._bg = await bgUrl(h.bg); out.set(h.owner_email, pub(h)); }
      return out;
    },
    async isHelper(owner, email) { const h = await homeOf(owner).catch(() => null); return !!(h && !h._none && (h.helpers || []).includes(norm(email))); },
    async nameOf(owner) { const h = await homeOf(owner).catch(() => null); return h && !h._none ? h.name || '' : ''; },
    async setName(owner, name) { await ensureHome(owner); await pool.query('UPDATE party_homes SET name = $2, updated_at = NOW() WHERE owner_email = $1', [norm(owner), clean(name, 60)]); forget(owner); },
    ensureHome,
  };

  async function byNo(no) {
    await ensure();
    if (String(no) === 'me') return null;
    const id = parseInt(no, 10) - NO_BASE; if (!(id > 0 && id < 1e9)) return null;
    return (await pool.query('SELECT * FROM party_homes WHERE id = $1', [id])).rows[0] || null;
  }
  const blocked = async (a, b) => (await pool.query(`SELECT 1 FROM blocked_users WHERE (LOWER(blocker_email) = $1 AND LOWER(blocked_email) = $2) OR (LOWER(blocker_email) = $2 AND LOWER(blocked_email) = $1) LIMIT 1`, [a, b]).catch(() => ({ rows: [] }))).rows.length > 0;
  const ownerBanned = async (owner, e) => (await pool.query('SELECT 1 FROM party_owner_bans WHERE owner_email = $1 AND user_email = $2 AND (until IS NULL OR until > NOW())', [owner, e]).catch(() => ({ rows: [] }))).rows.length > 0;

  // 🏠 a room's page: /api/party/home/100001 (or /api/party/home/me = my own room, made the first time)
  app.get('/api/party/home/:no', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      const h = String(req.params.no) === 'me' ? await ensureHome(e) : await byNo(req.params.no);
      if (!h) return res.status(404).json({ success: false, error: 'This room was not found.' });
      const owner = norm(h.owner_email), mine = owner === e;
      if (!mine && await blocked(owner, e)) return res.status(404).json({ success: false, error: 'This room was not found.' });
      const [u, fol, iFol, open, last] = await Promise.all([
        pool.query('SELECT email, first_name, last_name, profile_pic FROM users WHERE LOWER(email) = $1', [owner]),
        pool.query('SELECT COUNT(*)::int AS n FROM party_follows WHERE owner_email = $1', [owner]).catch(() => ({ rows: [{ n: 0 }] })),
        pool.query('SELECT 1 FROM party_follows WHERE owner_email = $1 AND user_email = $2', [owner, e]).catch(() => ({ rows: [] })),
        pool.query(`SELECT r.id, r.title, r.privacy, r.kind, r.mode, r.created_at,
                      (SELECT COUNT(*)::int FROM party_members m WHERE m.room_id = r.id AND m.last_seen >= NOW() - ($2 || ' seconds')::interval) AS people
                    FROM party_rooms r WHERE r.owner_email = $1 AND r.status = 'open' ORDER BY r.id DESC LIMIT 1`, [owner, String(STALE_SEC)]),
        pool.query('SELECT MAX(COALESCE(closed_at, created_at)) AS at FROM party_rooms WHERE owner_email = $1', [owner]).catch(() => ({ rows: [{}] })),
      ]);
      if (!u.rows[0]) return res.status(404).json({ success: false, error: 'This room was not found.' });
      let o = open.rows[0] || null;
      if (o && !mine && o.privacy === 'private') {   // 🔐 a private room is only shown to the people let in
        const ok = (await pool.query('SELECT 1 FROM party_room_access WHERE room_id = $1 AND user_email = $2', [o.id, e]).catch(() => ({ rows: [] }))).rows.length;
        if (!ok) o = null;
      }
      let helpers;
      if (mine && (h.helpers || []).length) {
        helpers = (await pool.query('SELECT email, first_name, last_name, profile_pic FROM users WHERE LOWER(email) = ANY($1)', [h.helpers]).catch(() => ({ rows: [] }))).rows;
      }
      res.json({ success: true, mine, no: NO_BASE + h.id, name: h.name || '', notice: h.notice || '', cover_v: h.cover_v || 0, bg: await bgUrl(h.bg), bg_id: h.bg || null,
        owner: u.rows[0], followers: fol.rows[0].n, following: iFol.rows.length > 0, last_at: last.rows[0] && last.rows[0].at,
        open: o ? { id: o.id, title: o.title, kind: o.kind, mode: o.mode, people: o.people, since: o.created_at } : null,
        helpers: helpers || undefined });
    } catch (err) { console.error('[party-home] page:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // ❤️ follow the room from its page (also when it is closed): they hear when it opens
  app.post('/api/party/home/:no/follow', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      const h = await byNo(req.params.no); if (!h) return res.status(404).json({ success: false });
      const owner = norm(h.owner_email);
      if (owner === e) return res.status(400).json({ success: false, error: 'This is your own room.' });
      const on = (req.body || {}).on !== false;
      if (on && (await ownerBanned(owner, e) || await blocked(owner, e))) return res.status(403).json({ success: false, code: 'banned', error: 'You can not follow this room.' });
      if (on) await pool.query('INSERT INTO party_follows (owner_email, user_email) VALUES ($1, $2) ON CONFLICT DO NOTHING', [owner, e]);
      else await pool.query('DELETE FROM party_follows WHERE owner_email = $1 AND user_email = $2', [owner, e]);
      const n = (await pool.query('SELECT COUNT(*)::int AS n FROM party_follows WHERE owner_email = $1', [owner])).rows[0].n;
      if (typeof api.onFollow === 'function') api.onFollow(owner, e);
      res.json({ success: true, following: on, followers: n });
    } catch (err) { console.error('[party-home] follow:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // 🖼 the room's own cover picture (kept; the live camera picture of an open room comes first in the list)
  app.get('/api/party/home/:no/cover', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      const h = await byNo(req.params.no);
      if (!h || !h.cover_v) return res.status(404).end();
      const c = (await pool.query('SELECT cover, cover_mime FROM party_homes WHERE id = $1', [h.id])).rows[0];
      if (!c || !c.cover) return res.status(404).end();
      res.set('Content-Type', c.cover_mime || 'image/jpeg'); res.set('Cache-Control', 'private, max-age=86400'); res.set('X-Content-Type-Options', 'nosniff');
      res.end(c.cover);
    } catch (err) { res.status(404).end(); }
  });

  // ✏️ my room: name · notice · background · cover picture · helpers (saved; they become helpers each time they come in)
  app.post('/api/party/home', async (req, res) => {
    const e = me(req, res); if (!e) return;
    const b = req.body || {};
    try {
      const h = await ensureHome(e);
      const set = [], val = [e];
      const add = (sql, v) => { val.push(v); set.push(sql.replace('?', '$' + val.length)); };
      if (b.name !== undefined) add('name = ?', clean(b.name, 60));
      if (b.notice !== undefined) add('notice = ?', clean(String(b.notice).replace(/\r/g, ''), 300).replace(/\n{3,}/g, '\n\n'));
      if (b.bg !== undefined) {
        const id = parseInt(b.bg, 10);
        if (b.bg === null || b.bg === '' || b.bg === 0) add('bg = ?', null);
        else if ((await bgList()).some((x) => x.id === id)) add('bg = ?', id);
      }
      if (b.cover_del) { set.push('cover = NULL', 'cover_mime = NULL', 'cover_v = 0'); }
      else if (b.cover) {
        const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.cover));
        if (!m) return res.status(400).json({ success: false, error: 'Please choose a picture.' });
        const buf = Buffer.from(m[2], 'base64');
        const okType = (m[1] === 'image/jpeg' && buf[0] === 0xff && buf[1] === 0xd8) || (m[1] === 'image/png' && buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) || (m[1] === 'image/webp' && buf.toString('ascii', 8, 12) === 'WEBP');
        if (!okType) return res.status(400).json({ success: false, error: 'Please choose a picture.' });
        if (buf.length > 300 * 1024) return res.status(413).json({ success: false, error: 'The picture is too big.' });
        add('cover = ?', buf); add('cover_mime = ?', m[1]); set.push('cover_v = cover_v + 1');
      }
      let helpers = (h.helpers || []).slice();
      const hAdd = norm(b.helper_add), hDel = norm(b.helper_remove);
      if (hAdd && hAdd.includes('@') && hAdd !== e && !helpers.includes(hAdd)) {
        if (helpers.length >= 20) return res.status(400).json({ success: false, code: 'helpers_full', error: 'At most 20 helpers.' });
        const ok = (await pool.query('SELECT 1 FROM users WHERE LOWER(email) = $1', [hAdd])).rows.length;
        if (ok) helpers.push(hAdd);
      }
      if (hDel) helpers = helpers.filter((x) => x !== hDel);
      if (hAdd || hDel) add('helpers = ?', helpers);
      if (set.length) await pool.query(`UPDATE party_homes SET ${set.join(', ')}, updated_at = NOW() WHERE owner_email = $1`, val);
      // the open room follows the new name / helpers at once
      if (b.name !== undefined) await pool.query("UPDATE party_rooms SET title = $2 WHERE owner_email = $1 AND status = 'open'", [e, clean(b.name, 60)]).catch(() => {});
      if (hAdd) await pool.query(`UPDATE party_members m SET role = 'helper' FROM party_rooms r WHERE r.id = m.room_id AND r.owner_email = $1 AND r.status = 'open' AND m.user_email = $2 AND m.role = 'member'`, [e, hAdd]).catch(() => {});
      if (hDel) await pool.query(`UPDATE party_members m SET role = 'member' FROM party_rooms r WHERE r.id = m.room_id AND r.owner_email = $1 AND r.status = 'open' AND m.user_email = $2 AND m.role = 'helper'`, [e, hDel]).catch(() => {});
      forget(e);
      res.json({ success: true });
    } catch (err) { console.error('[party-home] save:', err.message); res.status(500).json({ success: false, error: 'Could not save.' }); }
  });

  // 🖼 backgrounds: the list (for the owner to pick) and the pictures (anyone: shown in the room)
  app.get('/api/party/bgs', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try { await ensure(); res.json({ success: true, bgs: (await bgList()).map((x) => ({ id: x.id, name: x.name, url: '/party-bg/' + x.id, is_default: x.is_default })) }); }
    catch (err) { res.json({ success: true, bgs: [] }); }
  });
  app.get('/party-bg/:id', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10); if (!(id > 0 && id < 1e9)) return res.status(404).end();
      await ensure();
      const r = (await pool.query('SELECT mime, data FROM party_bgs WHERE id = $1', [id])).rows[0];
      if (!r) return res.status(404).end();
      res.set('Content-Type', r.mime); res.set('Cache-Control', 'public, max-age=31536000, immutable'); res.set('X-Content-Type-Options', 'nosniff');
      res.end(r.data);
    } catch (e) { res.status(404).end(); }
  });

  // 🛠 Admin: backgrounds (add / on-off / default / name / order / remove) and a room's page put back to plain (name, notice, cover)
  app.post('/api/admin/party-home', async (req, res) => {
    try {
      const a = await adminGate(req, res); if (!a) return;
      await ensure();
      const b = req.body || {};
      const id = parseInt(b.id, 10) || 0;
      const change = b.action && b.action !== 'list';
      if (change && !a.isSuperAdmin && b.action !== 'home_reset') return res.status(403).json({ success: false, error: 'Only a Super Admin can change the backgrounds.' });
      if (b.action === 'bg_add') {
        const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.imgData || ''));
        if (!m) return res.status(400).json({ success: false, error: 'Please choose a JPG, PNG or WebP picture.' });
        const buf = Buffer.from(m[2], 'base64');
        if (buf.length > 500 * 1024) return res.status(413).json({ success: false, error: 'The picture is too big (at most 500 KB).' });
        const first = !(await pool.query('SELECT 1 FROM party_bgs LIMIT 1')).rows.length;
        await pool.query('INSERT INTO party_bgs (name, mime, data, sort, is_default) VALUES ($1, $2, $3, COALESCE((SELECT MAX(sort) + 1 FROM party_bgs), 0), $4)', [clean(b.name, 60), m[1], buf, first]);
      } else if (b.action === 'bg_toggle') await pool.query('UPDATE party_bgs SET is_on = NOT is_on WHERE id = $1', [id]);
      else if (b.action === 'bg_default') { await pool.query('UPDATE party_bgs SET is_default = (id = $1)', [id]); }
      else if (b.action === 'bg_nodefault') await pool.query('UPDATE party_bgs SET is_default = FALSE');
      else if (b.action === 'bg_name') await pool.query('UPDATE party_bgs SET name = $2 WHERE id = $1', [id, clean(b.name, 60)]);
      else if (b.action === 'bg_up') await pool.query('UPDATE party_bgs SET sort = sort - 3 WHERE id = $1', [id]);
      else if (b.action === 'bg_del') { await pool.query('DELETE FROM party_bgs WHERE id = $1', [id]); await pool.query('UPDATE party_homes SET bg = NULL WHERE bg = $1', [id]); }
      else if (b.action === 'home_reset') {
        const h = await byNo(b.no); if (!h) return res.status(404).json({ success: false, error: 'Room number not found.' });
        await pool.query("UPDATE party_homes SET name = '', notice = '', cover = NULL, cover_mime = NULL, cover_v = 0, updated_at = NOW() WHERE id = $1", [h.id]);
        await pool.query("UPDATE party_rooms SET title = '' WHERE owner_email = $1 AND status = 'open'", [h.owner_email]).catch(() => {});
        forget(h.owner_email);
      }
      if (change) { memo.clear(); try { audit(a.adminEmail, 'party_home_' + b.action, null, String(id || b.no || '')); } catch (e) {} }
      const bgs = (await pool.query('SELECT id, name, is_on, is_default, sort, LENGTH(data) AS size FROM party_bgs ORDER BY sort, id')).rows;
      const homes = (await pool.query('SELECT COUNT(*)::int AS n FROM party_homes')).rows[0].n;
      res.json({ success: true, bgs: bgs.map((x) => Object.assign(x, { url: '/party-bg/' + x.id })), homes, isSuperAdmin: a.isSuperAdmin });
    } catch (err) { console.error('[party-home] admin:', err.message); res.status(500).json({ success: false, error: 'Could not save.' }); }
  });

  return api;
};
