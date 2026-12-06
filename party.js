// 🎉 Party Room (phase 1: voice only). Anybody can open a room: public, or friends only. The owner picks 4 / 8 / 12 seats
// (the owner sits on seat 0). People on a seat can talk, everybody else listens. Listeners raise a hand ✋ or, when the
// owner leaves the seats open, simply tap an empty seat. Owner / helpers can mute, take somebody off a seat, or remove them.
//
// The sound itself goes through LiveKit (an SFU), never through this server. The LiveKit address and keys are set by the
// Super Admin in Admin > System > Party Room (saved in creator_settings), or in Render (LIVEKIT_URL / LIVEKIT_API_KEY /
// LIVEKIT_API_SECRET) as a fallback. This file only keeps who is in which room / on which seat, the room chat, and hands out
// LiveKit "tickets" (tokens) that allow talking only to the people who sit on a seat.
const crypto = require('crypto');

const appCfg = require('./app-config');
module.exports = function installParty({ app, pool, publicIds, adminGate, audit, framesOf, badgesOf, starsOf }) {
  const norm = (e) => String(e || '').trim().toLowerCase();
  const access = require('./party-access')({ app, pool, adminGate, audit, badgesOf });   // 🔐 who may open rooms / make them private
  const home = require('./party-home')({ app, pool, adminGate, audit });                 // 🏠 (369) each person's one room that stays (name, notice, cover, background, number)
  const newCode = () => crypto.randomBytes(9).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 10) + crypto.randomBytes(2).toString('hex');
  const SEAT_CHOICES = [4, 8, 12];
  const STALE_SEC = 40;                 // not heard from for this long = gone (the app asks every ~2 s)
  const OWNER_GONE_SEC = 180;           // the owner's phone disappeared for 3 minutes: the room closes
  // 🎥 video in Party Room (Admin › System › 🧩 App features: "partyVideo" + "Cameras in one room")
  const videoCfg = () => { const c = appCfg.cfg() || {}, f = c.features || {}, p = c.party || {}; const max = Number(p.videoMax);
    return { on: f.partyVideo !== false, max: Number.isFinite(max) ? max : 4 }; };
  // 🏷 room kinds (Admin › 🧩 App features: party.kinds)
  const kinds = () => { const l = ((appCfg.cfg() || {}).party || {}).kinds; return Array.isArray(l) && l.length ? l : [{ id: 'chat' }]; };
  const kindOf = (v, d) => { const k = String(v || '').trim(); return kinds().some((x) => x.id === k) ? k : (d || kinds()[0].id); };
  const modeOf = (v, d) => (v === 'video' || v === 'voice' ? v : (d || 'voice'));
  // 🖼 the picture of a room in the list: a small photo from the owner's camera (every ~1 min while it is on) or a cover photo
  // the owner chose. Kept only in the server's memory while the room is open (never in storage).
  const covers = new Map();          // roomId -> { buf, type, v, at, cam }
  const COVER_MAX = 260 * 1024;
  const awayHours = () => { const h = Number(((appCfg.cfg() || {}).party || {}).ownerAwayHours); return Number.isFinite(h) ? h : 6; };   // 🚪 0 = the owner can not step out
  // the moves the app knows how to draw (the Admin picks one for each action / emote)
  const ACTION_ANIMS = ['fly', 'arc', 'rain', 'burst'];
  const EMOTE_ANIMS = ['pop', 'wave', 'bow', 'shake', 'bounce', 'float', 'sway', 'drip', 'pulse', 'spin'];
  const FX_SEED = [
    ['action', '😘', 'ថើប', 'Kiss', 'arc'], ['action', '❤️', 'ផ្ញើបេះដូង', 'Send a heart', 'rain'], ['action', '🤗', 'ឱប', 'Hug', 'fly'],
    ['action', '👏', 'ទះដៃ', 'Applause', 'burst'], ['action', '🌹', 'បោះផ្កា', 'Throw a rose', 'arc'], ['action', '🥂', 'លើកកែវ', 'Cheers', 'fly'], ['action', '😂', 'សើចដាក់', 'Laugh at', 'burst'],
    ['emote', '👋', 'បាយៗ', 'Bye-bye', 'wave'], ['emote', '🙏', 'សំពះ', 'Sampeah', 'bow'], ['emote', '😂', 'សើច', 'Laugh', 'shake'], ['emote', '😭', 'យំ', 'Cry', 'drip'],
    ['emote', '😍', 'ស្រលាញ់', 'Love', 'float'], ['emote', '😡', 'ខឹង', 'Angry', 'shake'], ['emote', '😴', 'ងងុយ', 'Sleepy', 'float'], ['emote', '💃', 'រាំ', 'Dance', 'sway'],
    ['emote', '🎤', 'ច្រៀង', 'Sing', 'float'], ['emote', '👍', 'ល្អ', 'Nice', 'bounce'], ['emote', '✌️', 'ជ័យជំនះ', 'Victory', 'bounce'], ['emote', '🤔', 'គិត', 'Thinking', 'pulse'],
  ];
  const fxGaps = async () => {
    const m = {};
    try { (await pool.query("SELECT key, value FROM creator_settings WHERE key IN ('party:action_gap', 'party:emote_gap', 'party:seat_sound', 'party:show_timer')")).rows.forEach((r) => { m[r.key] = Number(r.value); }); } catch (e) { /* default */ }
    const ok = (v, d) => (Number.isFinite(v) && v >= 0 && v <= 3600 ? v : d);
    return { actionGap: ok(m['party:action_gap'], 3), emoteGap: ok(m['party:emote_gap'], 2), seatSound: m['party:seat_sound'] !== 0, showTimer: m['party:show_timer'] !== 0 };
  };
  // the age choices the app shows when opening a room (server side: changing them needs no app update)
  const AGE_CHOICES = { min: [13, 16, 18, 20, 25, 30, 40, 50], max: [17, 20, 25, 30, 35, 40, 50, 60] };
  const ageArg = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= 10 && n <= 100 ? n : null; };
  // a person's age from their birthday (null = no birthday saved)
  async function ageOf(email) {
    try {
      const r = await pool.query(`SELECT CASE WHEN CAST(birthdate AS TEXT) ~ '^\\d{4}-\\d{2}-\\d{2}' THEN DATE_PART('year', AGE(CAST(SUBSTRING(CAST(birthdate AS TEXT), 1, 10) AS DATE)))::int END AS a
                                  FROM users WHERE LOWER(email) = $1`, [norm(email)]);
      return r.rows[0] ? r.rows[0].a : null;
    } catch (e) { return null; }
  }
  const ageFits = (room, age) => (room.age_min == null && room.age_max == null) || (age != null && (room.age_min == null || age >= room.age_min) && (room.age_max == null || age <= room.age_max));
  const lastFx = new Map();             // "email|kind" -> time of the last one (spam guard)

  let ready = null;
  function ensure() {
    if (!ready) {
      ready = (async () => {
        await pool.query(`CREATE TABLE IF NOT EXISTS party_rooms (
          id SERIAL PRIMARY KEY, owner_email TEXT NOT NULL, title VARCHAR(80) NOT NULL DEFAULT '',
          privacy VARCHAR(10) NOT NULL DEFAULT 'public', seats INTEGER NOT NULL DEFAULT 8, free_seats BOOLEAN NOT NULL DEFAULT TRUE,
          status VARCHAR(10) NOT NULL DEFAULT 'open', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), closed_at TIMESTAMPTZ,
          closed_by TEXT, closed_reason TEXT)`);
        await pool.query("CREATE INDEX IF NOT EXISTS idx_party_rooms_open ON party_rooms (status) WHERE status = 'open'");
        await pool.query(`CREATE TABLE IF NOT EXISTS party_members (
          room_id INTEGER NOT NULL, user_email TEXT NOT NULL, role VARCHAR(10) NOT NULL DEFAULT 'member',
          seat INTEGER, host_muted BOOLEAN NOT NULL DEFAULT FALSE, hand_at TIMESTAMPTZ,
          joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (room_id, user_email))`);
        await pool.query(`CREATE TABLE IF NOT EXISTS party_bans (room_id INTEGER NOT NULL, user_email TEXT NOT NULL, PRIMARY KEY (room_id, user_email))`);
        // 🚫 a room owner's ban (for all the owner's rooms, kept when the room closes, until its time runs out; until NULL = for ever)
        await pool.query(`CREATE TABLE IF NOT EXISTS party_owner_bans (owner_email TEXT NOT NULL, user_email TEXT NOT NULL, until TIMESTAMPTZ,
          reason TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (owner_email, user_email))`);
        // 🚫 CamFeed's ban: no Party Room at all (enter or open) until the time runs out
        await pool.query(`CREATE TABLE IF NOT EXISTS party_global_bans (user_email TEXT PRIMARY KEY, until TIMESTAMPTZ, reason TEXT NOT NULL DEFAULT '',
          by_email TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query(`CREATE TABLE IF NOT EXISTS party_messages (
          id SERIAL PRIMARY KEY, room_id INTEGER NOT NULL, user_email TEXT, kind VARCHAR(10) NOT NULL DEFAULT 'text',
          text TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await pool.query('CREATE INDEX IF NOT EXISTS idx_party_messages_room ON party_messages (room_id, id)');
        await pool.query(`CREATE TABLE IF NOT EXISTS party_reports (
          id SERIAL PRIMARY KEY, room_id INTEGER NOT NULL, reporter_email TEXT NOT NULL, reason TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), handled BOOLEAN NOT NULL DEFAULT FALSE)`);
        await pool.query('CREATE TABLE IF NOT EXISTS creator_settings (key VARCHAR(40) PRIMARY KEY, value TEXT)');
        // used by gifts (coins.js fills the catalog)
        await pool.query('ALTER TABLE party_messages ADD COLUMN IF NOT EXISTS to_email TEXT');
        await pool.query('ALTER TABLE party_messages ADD COLUMN IF NOT EXISTS gift_id INTEGER');
        await pool.query(`CREATE TABLE IF NOT EXISTS gift_catalog (
          id SERIAL PRIMARY KEY, code VARCHAR(30) UNIQUE, emoji VARCHAR(16) NOT NULL, name_km VARCHAR(60) NOT NULL, name_en VARCHAR(60) NOT NULL,
          coins INTEGER NOT NULL, tier INTEGER NOT NULL DEFAULT 1, active BOOLEAN NOT NULL DEFAULT TRUE, sort INTEGER NOT NULL DEFAULT 0)`);
        // 😘 actions (sent to somebody on a seat) and 😊 emotes (shown on my own seat): all set by the Admin
        await pool.query(`CREATE TABLE IF NOT EXISTS party_fx (
          id SERIAL PRIMARY KEY, kind VARCHAR(10) NOT NULL, emoji VARCHAR(16) NOT NULL, name_km VARCHAR(60) NOT NULL, name_en VARCHAR(60) NOT NULL,
          anim VARCHAR(20) NOT NULL DEFAULT 'pop', coins INTEGER NOT NULL DEFAULT 0, active BOOLEAN NOT NULL DEFAULT TRUE, sort INTEGER NOT NULL DEFAULT 0)`);
        await pool.query('ALTER TABLE party_messages ADD COLUMN IF NOT EXISTS fx_id INTEGER');
        await pool.query('ALTER TABLE party_rooms ADD COLUMN IF NOT EXISTS age_min INTEGER');      // who may see the room, by age (empty = everybody)
        await pool.query('ALTER TABLE party_rooms ADD COLUMN IF NOT EXISTS age_max INTEGER');
        await pool.query("ALTER TABLE party_rooms ADD COLUMN IF NOT EXISTS locked_seats INTEGER[] NOT NULL DEFAULT '{}'");   // 🔒 seats nobody may take
        await pool.query('ALTER TABLE party_rooms ADD COLUMN IF NOT EXISTS owner_away_at TIMESTAMPTZ');   // 🚪 the owner stepped out; helpers keep the room going
        // 🖼️ the picture board under the seats: who may put a picture ('seated' = people on a seat + the owner, 'owner', 'off')
        await pool.query("ALTER TABLE party_rooms ADD COLUMN IF NOT EXISTS board_mode VARCHAR(8) NOT NULL DEFAULT 'seated'");
        // 👑 (406) where the owner's seat stands among the seats (0 = first), kept for the owner's next room; ⭐ the one big seat
        await pool.query('ALTER TABLE party_rooms ADD COLUMN IF NOT EXISTS owner_pos INTEGER NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE party_rooms ADD COLUMN IF NOT EXISTS big_seat INTEGER');
        // 🔐 a private room: only people let in (invited, the room's link, or a room card the owner / a helper sent in a chat)
        await pool.query('ALTER TABLE party_rooms ADD COLUMN IF NOT EXISTS invite_code VARCHAR(24)');
        await pool.query(`CREATE TABLE IF NOT EXISTS party_room_access (room_id INTEGER NOT NULL, user_email TEXT NOT NULL, via VARCHAR(10) NOT NULL DEFAULT 'invite',
          by_email TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (room_id, user_email))`);
        await pool.query('ALTER TABLE party_reports ADD COLUMN IF NOT EXISTS board_image BYTEA');      // a reported board picture is kept as proof
        await pool.query('ALTER TABLE party_reports ADD COLUMN IF NOT EXISTS board_by TEXT');
        // ❤️ Follow a room: a person's room is THEIR room (one at a time), so following goes to the owner — it stays when the room
        // closes and opens again (same followers, notified every time it opens)
        await pool.query(`CREATE TABLE IF NOT EXISTS party_follows (owner_email TEXT NOT NULL, user_email TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (owner_email, user_email))`);
        await pool.query('CREATE INDEX IF NOT EXISTS idx_party_follows_user ON party_follows (user_email)');
        await pool.query('CREATE TABLE IF NOT EXISTS party_open_notes (owner_email TEXT PRIMARY KEY, sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
        // 🙈 (404) an owner hides ALL their rooms from a person: that person never sees them (no list, no "opened" note,
        // a card / link says the room has ended) — and never learns it
        await pool.query(`CREATE TABLE IF NOT EXISTS party_hides (owner_email TEXT NOT NULL, user_email TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (owner_email, user_email))`);
        // 🎵 music in the room: every phone plays the SAME file itself, in step (the server only says which song and since when);
        // it does not go through the voice line, so it sounds clear and costs nothing more
        for (const col of ['music_id INTEGER', 'music_url TEXT', 'music_title TEXT', 'music_artist TEXT', 'music_at TIMESTAMPTZ', 'music_paused_at TIMESTAMPTZ', 'music_by TEXT', 'music_secs INTEGER'])
          await pool.query(`ALTER TABLE party_rooms ADD COLUMN IF NOT EXISTS ${col}`);
        await pool.query('ALTER TABLE party_members ADD COLUMN IF NOT EXISTS on_phone BOOLEAN NOT NULL DEFAULT FALSE');   // 📞 on a call right now
        // 🎥 camera in the room: only people on a seat, at most N cameras (Admin); the owner / a helper can turn one off (cam_block)
        await pool.query('ALTER TABLE party_members ADD COLUMN IF NOT EXISTS cam BOOLEAN NOT NULL DEFAULT FALSE');
        // 🏷 what the room is about (💬 chat, 🎤 sing… — the list is in Admin › App features) and 🎥 video / 🎙 voice
        await pool.query("ALTER TABLE party_rooms ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'chat'");
        await pool.query("ALTER TABLE party_rooms ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'voice'");
        await pool.query('ALTER TABLE party_members ADD COLUMN IF NOT EXISTS cam_block BOOLEAN NOT NULL DEFAULT FALSE');
        // 🤝 people who were in the same room ≥ 10 minutes: "people you met in rooms" (make friends)
        await pool.query(`CREATE TABLE IF NOT EXISTS party_met (user_email TEXT NOT NULL, other_email TEXT NOT NULL, room_id INTEGER, met_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          hidden BOOLEAN NOT NULL DEFAULT FALSE, PRIMARY KEY (user_email, other_email))`);
        const n = await pool.query('SELECT COUNT(*)::int AS n FROM party_fx');
        if (!n.rows[0].n) {
          let i = 0;
          for (const [kind, emoji, km, en, anim] of FX_SEED) await pool.query('INSERT INTO party_fx (kind, emoji, name_km, name_en, anim, sort) VALUES ($1, $2, $3, $4, $5, $6)', [kind, emoji, km, en, anim, i++]);
        }
      })().catch((e) => { ready = null; throw e; });
    }
    return ready;
  }
  setTimeout(() => ensure().catch((e) => console.error('[party] schema:', e.message)), 3500);

  // ---- LiveKit settings (Admin panel first, Render second) --------------------------------------------------------------
  let lkCache = null, lkAt = 0;
  async function lk() {
    if (lkCache && Date.now() - lkAt < 30000) return lkCache;
    const m = {};
    try { (await pool.query("SELECT key, value FROM creator_settings WHERE key LIKE 'party:%'")).rows.forEach((r) => { m[r.key.slice(6)] = r.value || ''; }); } catch (e) { /* not yet */ }
    lkCache = {
      url: (m.url || process.env.LIVEKIT_URL || '').trim(),
      key: (m.key || process.env.LIVEKIT_API_KEY || '').trim(),
      secret: (m.secret || process.env.LIVEKIT_API_SECRET || '').trim(),
    };
    lkAt = Date.now();
    return lkCache;
  }
  const lkReady = (c) => !!(c.url && c.key && c.secret);

  const b64u = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  function lkToken(c, claims, ttlSec) {
    const now = Math.floor(Date.now() / 1000);
    const body = b64u({ alg: 'HS256', typ: 'JWT' }) + '.' + b64u(Object.assign({ iss: c.key, nbf: now - 10, exp: now + ttlSec }, claims));
    const sig = crypto.createHmac('sha256', c.secret).update(body).digest('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    return body + '.' + sig;
  }
  const lkRoom = (id) => 'party-' + id;
  // ask LiveKit to change what one person may do right now (talk or not) / to remove them (best effort)
  async function lkCall(method, payload) {
    try {
      const c = await lk(); if (!lkReady(c)) return;
      const base = c.url.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:').replace(/\/+$/, '');
      const tok = lkToken(c, { video: { roomAdmin: true, room: payload.room } }, 120);
      await fetch(base + '/twirp/livekit.RoomService/' + method, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify(payload),
      });
    } catch (e) { console.error('[party] livekit', method, e.message); }
  }
  async function idOf(email) { try { const m = await publicIds.toIds([email]); return m.get(norm(email)) || norm(email); } catch (e) { return norm(email); } }
  async function setTalk(roomId, email, canTalk) {
    // 🎥 the camera stays allowed while this person keeps a camera place (on a seat, not turned off by the owner)
    const m = await pool.query('SELECT cam, seat FROM party_members WHERE room_id = $1 AND user_email = $2', [roomId, norm(email)]).catch(() => ({ rows: [] }));
    const cam = !!(m.rows[0] && m.rows[0].cam && m.rows[0].seat !== null && videoCfg().on);
    const src = [...(canTalk ? [2] : []), ...(cam ? [1] : [])];          // 2 = microphone, 1 = camera
    await lkCall('UpdateParticipant', { room: lkRoom(roomId), identity: await idOf(email),
      permission: { can_subscribe: true, can_publish: src.length > 0, can_publish_data: false, can_publish_sources: src } });
  }
  async function kickFromLk(roomId, email) { await lkCall('RemoveParticipant', { room: lkRoom(roomId), identity: await idOf(email) }); }
  async function endLkRoom(roomId) { await lkCall('DeleteRoom', { room: lkRoom(roomId) }); }

  // ---- helpers ----------------------------------------------------------------------------------------------------------
  const me = (req, res) => { const e = norm(req.authEmail); if (!e) res.status(401).json({ success: false, error: 'Please log in.' }); return e; };
  home.onFollow = (o, e) => { memo.delete('followers:' + o); memo.delete('follows:' + o + '|' + e); };   // following from the room's page
  async function roomOf(id) { const r = await pool.query('SELECT * FROM party_rooms WHERE id = $1', [parseInt(id, 10) || 0]); return r.rows[0] || null; }
  async function memberOf(roomId, email) { const r = await pool.query('SELECT * FROM party_members WHERE room_id = $1 AND user_email = $2', [roomId, email]); return r.rows[0] || null; }
  async function isFriend(a, b) {
    const r = await pool.query(`SELECT 1 FROM follows f1 JOIN follows f2 ON f2.follower_email = f1.following_email AND f2.following_email = f1.follower_email
                                WHERE LOWER(f1.follower_email) = $1 AND LOWER(f1.following_email) = $2 LIMIT 1`, [norm(a), norm(b)]);
    return r.rows.length > 0;
  }
  async function blockedEither(a, b) {
    const r = await pool.query('SELECT 1 FROM blocked_users WHERE (LOWER(blocker_email) = $1 AND LOWER(blocked_email) = $2) OR (LOWER(blocker_email) = $2 AND LOWER(blocked_email) = $1) LIMIT 1', [norm(a), norm(b)]).catch(() => ({ rows: [] }));
    return r.rows.length > 0;
  }
  async function canSee(room, email) {
    if (!room || room.status !== 'open') return false;
    if (norm(room.owner_email) === email) return true;
    if (await hiddenFrom(room.owner_email, email)) return false;   // 🙈 (404)
    const aged = room.age_min != null || room.age_max != null;
    // ⚡ the checks are asked at the same time (not one after another)
    const [blocked, friend, inside, age] = await Promise.all([
      blockedEither(room.owner_email, email),
      room.privacy === 'friends' ? isFriend(room.owner_email, email) : true,
      room.privacy === 'private' ? letIn(room.id, email) : true,
      aged ? ageOf(email) : null,
    ]);
    if (blocked || !friend || !inside) return false;
    if (aged && !ageFits(room, age)) return false;
    return true;
  }
  // 🔐 private rooms: was this person let in? (invited / the link / a card from the owner or a helper in a chat / already inside)
  async function letIn(roomId, email) {
    const r = await pool.query(`SELECT 1 FROM party_room_access WHERE room_id = $1 AND user_email = $2
                                UNION ALL SELECT 1 FROM party_members WHERE room_id = $1 AND user_email = $2 LIMIT 1`, [roomId, norm(email)]);
    return r.rows.length > 0;
  }
  // (401) the numbers in the SELECT list need their type: without it the database read them as text and refused to put
  // them in the room column — nobody was ever let in by a card / the link / an invite ("only invited people")
  async function allow(roomId, emails, via, by) {
    const list = [...new Set((emails || []).map(norm).filter((x) => x.length > 2))].slice(0, 500);   // (403) accounts made with a phone number have no '@' in their key: they were never let in
    if (!list.length) return 0;
    const r = await pool.query(`INSERT INTO party_room_access (room_id, user_email, via, by_email) SELECT $1::int, LOWER(u.email), $3::text, $4::text FROM users u WHERE LOWER(u.email) = ANY($2::text[])
                                ON CONFLICT (room_id, user_email) DO NOTHING`, [roomId, list, via, by || null]);
    return r.rowCount || 0;
  }
  // owner or helper of this open room?
  async function managerOf(roomId, email) {
    const room = await roomOf(roomId);
    if (!room || room.status !== 'open') return null;
    if (norm(room.owner_email) === norm(email)) return room;
    const m = await memberOf(room.id, norm(email));
    return canManage(m) ? room : null;
  }
  const sys = (roomId, text, who) => pool.query("INSERT INTO party_messages (room_id, user_email, kind, text) VALUES ($1, $2, 'system', $3)", [roomId, who || null, text]).catch(() => {});

  async function closeRoom(roomId, by, reason) {
    const r = await pool.query("UPDATE party_rooms SET status = 'closed', closed_at = NOW(), closed_by = $2, closed_reason = $3 WHERE id = $1 AND status = 'open' RETURNING id", [roomId, by || null, reason || null]);
    if (!r.rows.length) return;
    await pool.query('DELETE FROM party_members WHERE room_id = $1', [roomId]).catch(() => {});
    covers.delete(roomId);
    endLkRoom(roomId);
  }

  // forget people who went away, close rooms whose owner is gone; old chat is removed after a day
  let sweptAt = 0, metAt = 0;
  async function sweep() {
    if (Date.now() - sweptAt < 10000) return; sweptAt = Date.now();
    try {
      await pool.query(`DELETE FROM party_members m USING party_rooms r WHERE r.id = m.room_id AND m.user_email <> r.owner_email
                        AND m.last_seen < NOW() - ($1 || ' seconds')::interval`, [String(STALE_SEC)]);
      const gone = await pool.query(`SELECT r.id FROM party_rooms r WHERE r.status = 'open' AND r.owner_away_at IS NULL AND NOT EXISTS (
                                       SELECT 1 FROM party_members m WHERE m.room_id = r.id AND m.user_email = r.owner_email AND m.last_seen >= NOW() - ($1 || ' seconds')::interval)`, [String(OWNER_GONE_SEC)]);
      for (const g of gone.rows) await closeRoom(g.id, 'system', 'owner left');
      // 🚪 the owner stepped out: the room closes when no helper is left in it (for 3 minutes), or after the hours CamFeed allows
      const awayGone = await pool.query(`SELECT r.id FROM party_rooms r WHERE r.status = 'open' AND r.owner_away_at IS NOT NULL AND (
                                           r.owner_away_at < NOW() - ($2::text || ' hours')::interval
                                           OR (r.owner_away_at < NOW() - ($1 || ' seconds')::interval AND NOT EXISTS (
                                             SELECT 1 FROM party_members m WHERE m.room_id = r.id AND m.role = 'helper' AND m.last_seen >= NOW() - ($1 || ' seconds')::interval)))`,
                                         [String(OWNER_GONE_SEC), String(awayHours() || 0)]);
      for (const g of awayGone.rows) await closeRoom(g.id, 'system', 'owner away');
      if (Date.now() - metAt > 60000) {                     // once a minute: who has been together ≥ 10 minutes
        metAt = Date.now();
        await pool.query(`INSERT INTO party_met (user_email, other_email, room_id, met_at)
                          SELECT a.user_email, b.user_email, a.room_id, NOW() FROM party_members a JOIN party_members b ON b.room_id = a.room_id AND b.user_email <> a.user_email
                          WHERE GREATEST(a.joined_at, b.joined_at) < NOW() - ($2::text || ' minutes')::interval
                            AND a.last_seen >= NOW() - ($1 || ' seconds')::interval AND b.last_seen >= NOW() - ($1 || ' seconds')::interval
                          ON CONFLICT (user_email, other_email) DO UPDATE SET met_at = NOW(), room_id = EXCLUDED.room_id`, [String(STALE_SEC), String(appCfg.cfg().party.metMinutes)]);
        await pool.query("DELETE FROM party_met WHERE met_at < NOW() - ($1::text || ' days')::interval", [String(appCfg.cfg().party.metDays)]);
      }
      await pool.query("DELETE FROM party_messages WHERE room_id IN (SELECT id FROM party_rooms WHERE status = 'closed' AND closed_at < NOW() - INTERVAL '1 day')");
      await pool.query("DELETE FROM party_bans WHERE room_id IN (SELECT id FROM party_rooms WHERE status = 'closed')");
      await pool.query("DELETE FROM party_owner_bans WHERE until IS NOT NULL AND until < NOW() - INTERVAL '1 day'");
      await pool.query("DELETE FROM party_global_bans WHERE until IS NOT NULL AND until < NOW() - INTERVAL '30 days'");
      await pool.query("DELETE FROM party_rooms WHERE status = 'closed' AND closed_at < NOW() - INTERVAL '30 days' AND id NOT IN (SELECT room_id FROM party_reports WHERE handled = FALSE)");
    } catch (e) { console.error('[party] sweep:', e.message); }
  }

  const userCols = 'u.email, u.first_name, u.last_name, u.profile_pic';
  // ⚡ small memory caches: a room's state is asked every 2 s by every phone in it — what rarely changes is not read again each time
  const memo = new Map();                       // key -> { at, v }
  async function cached(key, ms, fn) {
    const x = memo.get(key);
    if (x && Date.now() - x.at < ms) return x.v;
    const v = await fn();
    memo.set(key, { at: Date.now(), v });
    if (memo.size > 5000) { const old = Date.now() - 120000; for (const [k, y] of memo) if (y.at < old) memo.delete(k); }
    return v;
  }
  // level / VIP / frame of each person: kept 30 s per person (one query for the ones not kept yet)
  const perPerson = { badge: new Map(), frame: new Map() };
  async function perPersonOf(kind, emails, fn) {
    const box = perPerson[kind], now = Date.now(), out = new Map(), need = [];
    for (const e of emails) { const x = box.get(e); if (x && now - x.at < 30000) { if (x.v) out.set(e, x.v); } else need.push(e); }
    if (need.length && fn) {
      const got = await fn(need).catch(() => new Map());
      for (const e of need) { const v = got.get(e) || null; if (v || got.size) box.set(e, { at: now, v }); if (v) out.set(e, v); }   // (364) a failed look-up is not kept for 30 s
      if (box.size > 5000) for (const [k, y] of box) if (now - y.at > 120000) box.delete(k);
    }
    return out;
  }
  const forgetPerson = (email) => { perPerson.badge.delete(norm(email)); perPerson.frame.delete(norm(email)); };

  async function stateOf(room, email, after) {
    const vid = videoCfg();
    // everything that does not depend on each other is asked at the same time
    const [mem, msgs, owner, gaps, followersN, iFollowRoom] = await Promise.all([
      pool.query(`SELECT m.role, m.seat, m.host_muted, m.hand_at, m.on_phone, m.cam, m.cam_block, ${userCols} FROM party_members m JOIN users u ON LOWER(u.email) = m.user_email
                  WHERE m.room_id = $1 AND m.last_seen >= NOW() - ($2 || ' seconds')::interval ORDER BY m.seat NULLS LAST, m.joined_at`, [room.id, String(STALE_SEC)]),
      pool.query(`SELECT p.id, p.kind, p.text, p.created_at, ${userCols}, p.to_email, t.first_name AS to_first_name, t.last_name AS to_last_name,
                         g.emoji AS gift_emoji, g.name_km AS gift_km, g.name_en AS gift_en, g.tier AS gift_tier, g.coins AS gift_coins,
                         f.emoji AS fx_emoji, f.name_km AS fx_km, f.name_en AS fx_en, f.anim AS fx_anim
                  FROM party_messages p LEFT JOIN users u ON LOWER(u.email) = p.user_email
                  LEFT JOIN users t ON LOWER(t.email) = p.to_email LEFT JOIN gift_catalog g ON g.id = p.gift_id
                  LEFT JOIN party_fx f ON f.id = p.fx_id
                  WHERE p.room_id = $1 AND p.id > $2 ORDER BY p.id DESC LIMIT 60`, [room.id, parseInt(after, 10) || 0]),
      cached('owner:' + room.owner_email, 30000, () => pool.query(`SELECT ${userCols} FROM users u WHERE LOWER(u.email) = $1`, [room.owner_email])),
      cached('gaps', 30000, () => fxGaps()),
      cached('followers:' + room.owner_email, 10000, () => followersOf(room.owner_email)),
      cached('follows:' + room.owner_email + '|' + email, 10000, () => follows(room.owner_email, email)),
    ]);
    const people = mem.rows.map((x) => ({ email: x.email, first_name: x.first_name, last_name: x.last_name, profile_pic: x.profile_pic || '',
      role: x.role, seat: x.seat, muted: !!x.host_muted, hand: !!x.hand_at, hand_at: x.hand_at, on_phone: !!x.on_phone,
      cam: !!x.cam && x.seat !== null && vid.on && room.mode === 'video', cam_block: !!x.cam_block }));
    if (people.length) {                                   // ➕ Follow / 💬 message straight from the room (make friends)
      const all = people.map((p) => norm(p.email));
      const others = all.filter((x) => x !== email);
      const [f, fr, bd] = await Promise.all([
        others.length ? cached('fol:' + email + '|' + others.slice().sort().join(','), 10000, () => pool.query(`SELECT LOWER(follower_email) AS a, LOWER(following_email) AS b FROM follows
                        WHERE (LOWER(follower_email) = $1 AND LOWER(following_email) = ANY($2)) OR (LOWER(following_email) = $1 AND LOWER(follower_email) = ANY($2))`, [email, others]).catch(() => ({ rows: [] }))) : { rows: [] },
        perPersonOf('frame', all, framesOf),               // 🖼️ the frame each one wears
        perPersonOf('badge', all, badgesOf),               // 👑 level + VIP
      ]);
      const iF = new Set(f.rows.filter((x) => x.a === email).map((x) => x.b)), fMe = new Set(f.rows.filter((x) => x.b === email).map((x) => x.a));
      for (const p of people) {
        const k = norm(p.email);
        p.i_follow = iF.has(k); p.follows_me = fMe.has(k);
        const x = fr.get(k); if (x) p.frame = x;
        const y = bd.get(k); if (y) { p.level = y.level; p.vip = y.vip; p.vip_tier = y.vipTier || 0; p.star = !!y.star; p.star_tier = y.starTier || 0; p.name_color = !!y.nameColor; p.entry = !!y.entry; }
      }
    }
    const mine = people.find((p) => norm(p.email) === email) || null;
    const hm = await home.info(room.owner_email).catch(() => null);   // 🏠 (369) the room's number, notice and background
    // (364) the level / VIP / star of who wrote each line — also when that one is no longer in the room (it was shown for some only)
    const mEm = [...new Set(msgs.rows.map((m) => norm(m.email)).filter(Boolean))];
    const mb = mEm.length ? await perPersonOf('badge', mEm, badgesOf) : new Map();
    const bOf = (e) => { const y = e && mb.get(norm(e)); return y ? { level: y.level || 0, vip: !!y.vip, vip_tier: y.vipTier || 0, star: !!y.star, star_tier: y.starTier || 0, name_color: !!y.nameColor } : null; };
    return {
      room: { id: room.id, title: room.title, privacy: room.privacy, can_share: room.privacy !== 'private' || norm(room.owner_email) === email || canManage(people.find((p) => norm(p.email) === email) || (norm(room.owner_email) === email ? { role: 'owner' } : null)), seats: room.seats, seat_choice: room.seats - 1, owner_pos: Math.min(room.owner_pos || 0, room.seats - 1), big_seat: (room.big_seat != null && room.big_seat < room.seats) ? room.big_seat : null, free_seats: room.free_seats, status: room.status, age_min: room.age_min, age_max: room.age_max, locked_seats: room.locked_seats || [],
        owner: owner.rows[0] || { email: room.owner_email }, created_at: room.created_at, show_timer: gaps.showTimer, owner_away: !!room.owner_away_at, can_step_out: awayHours() > 0,
        followers: followersN, following: iFollowRoom, video: { on: vid.on, max: vid.max },
        home: hm ? { no: hm.no, notice: hm.notice, bg: hm.bg, cover_v: hm.cover_v } : null, kind: room.kind || 'chat', mode: room.mode || 'voice', cover_v: covers.has(room.id) ? covers.get(room.id).v : 0,
        music: room.music_url ? { id: room.music_id, url: room.music_url, title: room.music_title || '', artist: room.music_artist || '', at: room.music_at, paused_at: room.music_paused_at || null, secs: room.music_secs || 0 } : null },
      now: new Date().toISOString(),                         // the server's clock: the phones play the music at the same point
      people,
      me: mine ? { role: mine.role, seat: mine.seat, muted: mine.muted, hand: mine.hand, cam: mine.cam, cam_block: mine.cam_block, invite: inviteFor(room.id, email) } : null,
      board: boardInfo(room),
      messages: msgs.rows.reverse().map((m) => ({ id: m.id, kind: m.kind, text: m.text, created_at: m.created_at,
        email: m.email || null, first_name: m.first_name || '', last_name: m.last_name || '', profile_pic: m.profile_pic || '',
        b: bOf(m.email),
        ...(m.kind === 'gift' ? { to_email: m.to_email, to_first_name: m.to_first_name || '', to_last_name: m.to_last_name || '',
          gift: { emoji: m.gift_emoji || '🎁', name_km: m.gift_km || '', name_en: m.gift_en || '', tier: m.gift_tier || 1, coins: m.gift_coins || 0 }, count: parseInt(m.text, 10) || 1 } : {}),
        ...((m.kind === 'action' || m.kind === 'emote') ? { to_email: m.to_email || null, to_first_name: m.to_first_name || '', to_last_name: m.to_last_name || '',
          fx: { emoji: m.fx_emoji || '✨', name_km: m.fx_km || '', name_en: m.fx_en || '', anim: m.fx_anim || 'pop' } } : {}) })),
    };
  }

  async function ticket(room, email, seated, muted) {
    const c = await lk(); if (!lkReady(c)) return null;
    const [u, cm] = await Promise.all([
      pool.query('SELECT first_name, last_name FROM users WHERE LOWER(email) = $1', [email]),
      pool.query('SELECT cam FROM party_members WHERE room_id = $1 AND user_email = $2', [room.id, email]).catch(() => ({ rows: [] })),
    ]);
    const name = u.rows[0] ? (u.rows[0].first_name + ' ' + u.rows[0].last_name).trim() : '';
    const talk = !!seated && !muted;
    const cam = !!seated && !!(cm.rows[0] && cm.rows[0].cam) && videoCfg().on && room.mode === 'video';   // 🎥 a camera place in this room (video rooms only)
    const src = [...(talk ? ['microphone'] : []), ...(cam ? ['camera'] : [])];
    return { url: c.url, token: lkToken(c, { sub: await idOf(email), name, video: { room: lkRoom(room.id), roomJoin: true, canSubscribe: true, canPublish: src.length > 0,
      canPublishData: false, canPublishSources: src } }, 6 * 3600) };
  }
  const canManage = (m) => m && (m.role === 'owner' || m.role === 'helper');
  async function followersOf(owner) { const r = await pool.query('SELECT COUNT(*)::int AS n FROM party_follows WHERE owner_email = $1', [norm(owner)]); return r.rows[0] ? r.rows[0].n : 0; }
  // 🚫 bans
  const BAN_DEFAULT = [60, 1440, 10080, 0];                          // minutes: 1 hour, 24 hours, 7 days, for ever (0) — Admin can change
  async function banChoices() {
    try {
      const r = await pool.query("SELECT value FROM creator_settings WHERE key = 'party:ban_choices'");
      const v = r.rows[0] ? JSON.parse(r.rows[0].value) : null;
      if (Array.isArray(v)) { const l = [...new Set(v.map(Number).filter((x) => Number.isInteger(x) && x >= 0 && x <= 525600))].slice(0, 8); if (l.length) return l; }
    } catch (e) { /* default */ }
    return BAN_DEFAULT;
  }
  async function ownerBan(owner, email) {
    const r = await pool.query('SELECT until, reason FROM party_owner_bans WHERE owner_email = $1 AND user_email = $2 AND (until IS NULL OR until > NOW())', [norm(owner), norm(email)]);
    return r.rows[0] || null;
  }
  // 🙈 (404) is this owner's room hidden from this person? (Admin › Features › partyHide off = nobody is hidden)
  const hideOn = () => { try { return appCfg.cfg().features.partyHide !== false; } catch (e) { return true; } };
  async function hiddenFrom(owner, email) {
    if (!hideOn() || norm(owner) === norm(email)) return false;
    const r = await pool.query('SELECT 1 FROM party_hides WHERE owner_email = $1 AND user_email = $2', [norm(owner), norm(email)]).catch(() => ({ rows: [] }));
    return r.rows.length > 0;
  }
  async function globalBan(email) {
    const r = await pool.query('SELECT until, reason FROM party_global_bans WHERE user_email = $1 AND (until IS NULL OR until > NOW())', [norm(email)]);
    return r.rows[0] || null;
  }
  // put somebody out of the owner's open room now (after a ban)
  async function putOut(owner, who) {
    const open = await pool.query("SELECT id FROM party_rooms WHERE owner_email = $1 AND status = 'open'", [norm(owner)]);
    for (const o of open.rows) {
      const d = await pool.query('DELETE FROM party_members WHERE room_id = $1 AND user_email = $2 RETURNING user_email', [o.id, norm(who)]);
      await pool.query('INSERT INTO party_bans (room_id, user_email) VALUES ($1, $2) ON CONFLICT DO NOTHING', [o.id, norm(who)]);
      if (d.rows.length) kickFromLk(o.id, norm(who));
    }
  }
  async function follows(owner, email) { const r = await pool.query('SELECT 1 FROM party_follows WHERE owner_email = $1 AND user_email = $2', [norm(owner), norm(email)]); return r.rows.length > 0; }

  // the room opened: its followers hear about it (at most once an hour per room, so opening/closing many times never spams)
  async function tellFollowers(room) {
    try {
      const last = await pool.query('SELECT sent_at FROM party_open_notes WHERE owner_email = $1', [room.owner_email]);
      if (last.rows[0] && Date.now() - new Date(last.rows[0].sent_at).getTime() < appCfg.cfg().party.followNotifyMinutes * 60 * 1000) return;
      await pool.query('INSERT INTO party_open_notes (owner_email, sent_at) VALUES ($1, NOW()) ON CONFLICT (owner_email) DO UPDATE SET sent_at = NOW()', [room.owner_email]);
      const u = await pool.query('SELECT first_name, last_name FROM users WHERE LOWER(email) = $1', [room.owner_email]);
      const name = u.rows[0] ? `${u.rows[0].first_name || ''} ${u.rows[0].last_name || ''}`.trim() : '';
      const title = room.title || name;
      // 🎉 who opened it is always named (the room's title alone did not say who)
      const msg = name && room.title && room.title.trim() !== name
        ? `🎉 ${name} បានបើកបន្ទប់ "${room.title.trim()}" — ចូលរួមឥឡូវនេះ!`
        : (name ? `🎉 ${name} បានបើកបន្ទប់ Party Room — ចូលរួមឥឡូវនេះ!` : `🎉 បន្ទប់ "${title}" បើកហើយ — ចូលរួមឥឡូវនេះ!`);
      const fs = await pool.query(`SELECT f.user_email FROM party_follows f WHERE f.owner_email = $1
                                    AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (LOWER(b.blocker_email) = f.user_email AND LOWER(b.blocked_email) = $1) OR (LOWER(b.blocker_email) = $1 AND LOWER(b.blocked_email) = f.user_email))
                                    LIMIT 5000`, [room.owner_email]);
      for (const f of fs.rows) {
        if (room.privacy === 'friends' && !(await isFriend(room.owner_email, f.user_email))) continue;
        await pool.query('INSERT INTO notifications (recipient_email, sender_email, type, message, is_read) VALUES ($1, $2, $3, $4, FALSE)',
          [f.user_email, room.owner_email, 'party_open', msg]).catch(() => {});
      }
    } catch (e) { console.error('[party] tell followers:', e.message); }
  }

  // ---- what the app shows -----------------------------------------------------------------------------------------------
  app.get('/api/party/config', async (req, res) => {
    const c = await lk();
    let myTitle = '', myFollowers = 0;
    if (req.authEmail) {
      try {
        await ensure();
        const t = await pool.query("SELECT title FROM party_rooms WHERE owner_email = $1 AND title <> '' ORDER BY id DESC LIMIT 1", [norm(req.authEmail)]);
        myTitle = t.rows[0] ? t.rows[0].title : '';
        myFollowers = await followersOf(req.authEmail);
      } catch (e) {}
    }
    res.json({ success: true, ready: lkReady(c), seatChoices: SEAT_CHOICES, ageChoices: AGE_CHOICES, myAge: req.authEmail ? await ageOf(req.authEmail) : null, myTitle, myFollowers, banChoices: await banChoices() });
  });

  // the rooms I can enter: friends' rooms first, then the busiest
  app.get('/api/party/rooms', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure(); await sweep();
      const r = await pool.query(`
        SELECT r.id, r.title, r.privacy, r.seats, r.age_min, r.age_max, r.owner_email, r.created_at, r.kind, r.mode, r.music_url, ${userCols},
          (SELECT COUNT(*) FROM party_members m WHERE m.room_id = r.id AND m.last_seen >= NOW() - ($2 || ' seconds')::interval) AS people,
          EXISTS (SELECT 1 FROM follows f1 JOIN follows f2 ON f2.follower_email = f1.following_email AND f2.following_email = f1.follower_email
                  WHERE LOWER(f1.follower_email) = $1 AND LOWER(f1.following_email) = r.owner_email) AS friend,
          EXISTS (SELECT 1 FROM follows f WHERE LOWER(f.follower_email) = $1 AND LOWER(f.following_email) = r.owner_email) AS following,
          EXISTS (SELECT 1 FROM party_follows pf WHERE pf.owner_email = r.owner_email AND pf.user_email = $1) AS room_followed,
          (SELECT COUNT(*) FROM party_follows pf WHERE pf.owner_email = r.owner_email) AS followers
        FROM party_rooms r JOIN users u ON LOWER(u.email) = r.owner_email
        WHERE r.status = 'open'
          AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (LOWER(b.blocker_email) = $1 AND LOWER(b.blocked_email) = r.owner_email) OR (LOWER(b.blocker_email) = r.owner_email AND LOWER(b.blocked_email) = $1))
          AND NOT EXISTS (SELECT 1 FROM party_bans pb WHERE pb.room_id = r.id AND pb.user_email = $1)
          AND NOT EXISTS (SELECT 1 FROM party_owner_bans ob WHERE ob.owner_email = r.owner_email AND ob.user_email = $1 AND (ob.until IS NULL OR ob.until > NOW()))
          AND ($3::boolean = FALSE OR NOT EXISTS (SELECT 1 FROM party_hides ph WHERE ph.owner_email = r.owner_email AND ph.user_email = $1))   -- 🙈 (404)
        ORDER BY (LOWER(r.owner_email) = $1) DESC, 1 DESC LIMIT 300`, [e, String(STALE_SEC), hideOn()]);
      const myAge = await ageOf(e);
      const inPrivate = new Set((await pool.query(`SELECT room_id FROM party_room_access WHERE user_email = $1`, [e]).catch(() => ({ rows: [] }))).rows.map((x) => x.room_id));
      let rows = r.rows.filter((x) => norm(x.owner_email) === e || ((x.privacy !== 'friends' || x.friend) && (x.privacy !== 'private' || inPrivate.has(x.id)) && ageFits(x, myAge)));
      const starSet = starsOf ? await starsOf(rows.map((x) => x.owner_email)).catch(() => new Set()) : new Set();   // ⭐ Stars' rooms high in the list
      rows.forEach((x) => { x.star = starSet.has(norm(x.owner_email)); });
      rows.sort((a, b) => (norm(b.owner_email) === e) - (norm(a.owner_email) === e) || (b.room_followed - a.room_followed) || (b.star - a.star) || (b.friend - a.friend) || (b.following - a.following) || (Number(b.people) - Number(a.people)) || (b.id - a.id));
      rows = rows.slice(0, 100);
      // a few faces of the people sitting in each room
      const ids = rows.map((x) => x.id);
      const faces = ids.length ? (await pool.query(`SELECT m.room_id, m.cam, u.profile_pic FROM party_members m JOIN users u ON LOWER(u.email) = m.user_email
                                                    WHERE m.room_id = ANY($1::int[]) AND m.seat IS NOT NULL AND m.last_seen >= NOW() - ($2 || ' seconds')::interval ORDER BY m.seat`, [ids, String(STALE_SEC)])).rows : [];
      const ownerBadges = badgesOf ? await badgesOf(rows.map((x) => norm(x.owner_email))).catch(() => new Map()) : new Map();
      const homes = await home.infoMany(rows.map((x) => x.owner_email)).catch(() => new Map());   // 🏠 (369) room number + its own cover picture
      const vidOn = videoCfg().on;
      const mineNow = await pool.query(`SELECT m.room_id FROM party_members m JOIN party_rooms r ON r.id = m.room_id WHERE m.user_email = $1 AND r.status = 'open' LIMIT 1`, [e]);
      res.json({ success: true, current: mineNow.rows[0] ? mineNow.rows[0].room_id : null, rooms: rows.map((x) => ({
        id: x.id, title: x.title, privacy: x.privacy, seats: x.seats, people: Number(x.people) || 0, friend: !!x.friend, age_min: x.age_min, age_max: x.age_max,
        followed: !!x.room_followed, followers: Number(x.followers) || 0, star: !!x.star,
        owner: { email: x.email, first_name: x.first_name, last_name: x.last_name, profile_pic: x.profile_pic || '' },
        faces: faces.filter((f) => f.room_id === x.id).map((f) => f.profile_pic || '').slice(0, 4),
        // 🏷 kind, 🎥 video / 🎙 voice, cameras on, 🎵 music, the list picture, the owner's Level / VIP / Star
        kind: x.kind || 'chat', mode: x.mode || 'voice', music: !!x.music_url,
        cams: vidOn ? faces.filter((f) => f.room_id === x.id && f.cam).length : 0,
        // (373) a camera picture shows only while the room is a video room (a voice room shows its own picture / the owner)
        // (376) only a picture the owner chose is shown (never one from the camera)
        cover_v: covers.has(x.id) && !covers.get(x.id).cam ? covers.get(x.id).v : 0, cover_cam: false,
        home_no: (homes.get(norm(x.owner_email)) || {}).no || 0, home_cover_v: (homes.get(norm(x.owner_email)) || {}).cover_v || 0,
        badges: (() => { const y = ownerBadges.get(norm(x.owner_email)) || {}; return { level: y.level || 0, vip: !!y.vip, vip_tier: y.vipTier || 0, star: !!y.star, star_tier: y.starTier || 0 }; })(),
      })) });
    } catch (err) { console.error('[party] rooms:', err.message); res.status(500).json({ success: false, error: 'Could not load the rooms.' }); }
  });

  // 🎵 the owner / a helper plays, pauses, goes on or stops the room's music (a song from the CamFeed library or the sounds they saved)
  app.post('/api/party/rooms/:id/music', async (req, res) => {
    const e = me(req, res); if (!e) return;
    const b = req.body || {};
    try {
      await ensure();
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open') return res.status(404).json({ success: false, closed: true });
      const m = await memberOf(room.id, e);
      if (!canManage(m)) return res.status(403).json({ success: false, error: 'Only the room owner can do this.' });
      const act = String(b.action || '');
      if (act === 'play') {
        // (392) the same sounds the list shows (GET /api/sounds): a video's sound that others used / saved plays too
        //   (it said "This song is not available" for every "sound from a video" the owner had not saved himself)
        const sd = await pool.query(`SELECT s.id, s.title, s.artist, s.audio_url, s.post_id, s.duration, sp.video_secs AS sp_secs, sp.content AS sp_content FROM sounds s LEFT JOIN posts sp ON sp.id = s.post_id
                                     WHERE s.id = $1 AND s.active = TRUE AND COALESCE(sp.sound_share, TRUE) = TRUE
                                       AND (s.review IS NULL OR s.review = 'ok' OR s.created_by = $2)
                                       AND (s.post_id IS NULL OR s.uses > 0 OR EXISTS (SELECT 1 FROM saved_sounds ss WHERE ss.sound_id = s.id))`,
                                     [parseInt(b.sound_id, 10) || 0, e]).catch(() => ({ rows: [] }));
        const x = sd.rows[0]; if (!x) return res.status(404).json({ success: false, error: 'This song is not available.' });
        // (392) a video's sound shows the words of its video as its name (the same as the list), not "Sound from video"
        if (x.post_id) {
          const cap = String(x.sp_content || '').replace(/https?:\/\/\S+/g, ' ').replace(/#[^\s#]+/g, ' ').replace(/\s+/g, ' ').trim();
          if (cap) x.title = cap.length > 50 ? cap.slice(0, 50).trim() + '…' : cap;
        }
        const secs = (x.post_id && Number(x.sp_secs) > 0) ? Number(x.sp_secs) : (Number(x.duration) || 0);   // (396) the song's length (shown 1:23 / 3:40)
        await pool.query('UPDATE party_rooms SET music_id = $2, music_url = $3, music_title = $4, music_artist = $5, music_at = NOW(), music_paused_at = NULL, music_by = $6, music_secs = $7 WHERE id = $1',
          [room.id, x.id, x.audio_url, x.title || '', x.artist || '', e, secs]);
        pool.query('UPDATE sounds SET uses = uses + 1 WHERE id = $1', [x.id]).catch(() => {});
        sys(room.id, 'music:' + (x.title || ''), e);
      } else if (act === 'pause') {
        await pool.query('UPDATE party_rooms SET music_paused_at = NOW() WHERE id = $1 AND music_url IS NOT NULL AND music_paused_at IS NULL', [room.id]);
      } else if (act === 'resume') {      // the time it was paused does not count
        await pool.query('UPDATE party_rooms SET music_at = music_at + (NOW() - music_paused_at), music_paused_at = NULL WHERE id = $1 AND music_paused_at IS NOT NULL', [room.id]);
      } else if (act === 'stop') {
        await pool.query('UPDATE party_rooms SET music_id = NULL, music_url = NULL, music_title = NULL, music_artist = NULL, music_at = NULL, music_paused_at = NULL WHERE id = $1', [room.id]);
      } else return res.status(400).json({ success: false });
      res.json({ success: true, state: await stateOf(await roomOf(room.id), e, 0) });
    } catch (err) { console.error('[party] music:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // ❤️ follow / unfollow a room (= its owner's room, kept for every time it opens)
  app.post('/api/party/rooms/:id/follow', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const room = await roomOf(req.params.id);
      if (!room) return res.status(404).json({ success: false });
      if (norm(room.owner_email) === e) return res.status(400).json({ success: false, error: 'This is your own room.' });
      const on = (req.body || {}).on !== false;
      if (on && await ownerBan(room.owner_email, e)) return res.status(403).json({ success: false, code: 'banned', error: 'You can not follow this room.' });
      if (on) {
        const r = await pool.query('INSERT INTO party_follows (owner_email, user_email) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING owner_email', [room.owner_email, e]);
        if (r.rows.length && room.status === 'open') sys(room.id, 'follow', e);           // "X followed the room ❤️" in the room's chat
      } else {
        await pool.query('DELETE FROM party_follows WHERE owner_email = $1 AND user_email = $2', [room.owner_email, e]);
      }
      memo.delete('followers:' + room.owner_email); memo.delete('follows:' + room.owner_email + '|' + e);
      res.json({ success: true, following: on, followers: await followersOf(room.owner_email) });
    } catch (err) { console.error('[party] follow:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // the rooms I follow: open now (enter) or closed (waiting for the next time)
  // 🤝 people I spent ≥ 10 minutes with in a room (last 30 days), not yet followed by me
  app.get('/api/party/met', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure(); await sweep();
      const r = await pool.query(`
        SELECT ${userCols}, pm.met_at, (SELECT title FROM party_rooms z WHERE z.id = pm.room_id) AS room_title
        FROM party_met pm JOIN users u ON LOWER(u.email) = pm.other_email
        WHERE pm.user_email = $1 AND pm.hidden = FALSE
          AND NOT EXISTS (SELECT 1 FROM follows f WHERE LOWER(f.follower_email) = $1 AND LOWER(f.following_email) = pm.other_email)
          AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (LOWER(b.blocker_email) = $1 AND LOWER(b.blocked_email) = pm.other_email) OR (LOWER(b.blocker_email) = pm.other_email AND LOWER(b.blocked_email) = $1))
        ORDER BY pm.met_at DESC LIMIT 30`, [e]);
      res.json({ success: true, people: r.rows.map((x) => ({ email: x.email, first_name: x.first_name, last_name: x.last_name, profile_pic: x.profile_pic || '', met_at: x.met_at, room_title: x.room_title || '' })) });
    } catch (err) { console.error('[party] met:', err.message); res.status(500).json({ success: false, error: 'Could not load.' }); }
  });
  app.post('/api/party/met/hide', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const who = norm(req.body && (req.body.target_email || ''));
      if (who) await pool.query('UPDATE party_met SET hidden = TRUE WHERE user_email = $1 AND other_email = $2', [e, who]);
      res.json({ success: true });
    } catch (err) { res.status(500).json({ success: false }); }
  });

  // 📞 I am on a call (CamFeed or phone): the others see 📞 on my seat; my mic is off meanwhile
  app.post('/api/party/rooms/:id/busy', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      await pool.query('UPDATE party_members SET on_phone = $3 WHERE room_id = $1 AND user_email = $2', [parseInt(req.params.id, 10) || 0, e, !!(req.body && req.body.on)]);
      res.json({ success: true });
    } catch (err) { res.status(500).json({ success: false }); }
  });

  app.get('/api/party/following', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure(); await sweep();
      const r = await pool.query(`
        SELECT pf.owner_email, ${userCols},
          (SELECT COUNT(*) FROM party_follows x WHERE x.owner_email = pf.owner_email) AS followers,
          o.id AS open_id, o.title AS open_title, o.privacy AS open_privacy,
          (SELECT title FROM party_rooms z WHERE z.owner_email = pf.owner_email AND z.title <> '' ORDER BY z.id DESC LIMIT 1) AS last_title,
          (SELECT MAX(COALESCE(z.closed_at, z.created_at)) FROM party_rooms z WHERE z.owner_email = pf.owner_email) AS last_at,
          (SELECT COUNT(*) FROM party_members m WHERE m.room_id = o.id AND m.last_seen >= NOW() - ($2 || ' seconds')::interval) AS people
        FROM party_follows pf JOIN users u ON LOWER(u.email) = pf.owner_email
        LEFT JOIN party_rooms o ON o.owner_email = pf.owner_email AND o.status = 'open'
        WHERE pf.user_email = $1
          AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (LOWER(b.blocker_email) = $1 AND LOWER(b.blocked_email) = pf.owner_email) OR (LOWER(b.blocker_email) = pf.owner_email AND LOWER(b.blocked_email) = $1))
          AND NOT EXISTS (SELECT 1 FROM party_hides ph WHERE ph.owner_email = pf.owner_email AND ph.user_email = $1)   -- 🙈 (404)
        ORDER BY (o.id IS NOT NULL) DESC, pf.created_at DESC LIMIT 200`, [e, String(STALE_SEC)]);
      const okPriv = new Set((await pool.query('SELECT room_id FROM party_room_access WHERE user_email = $1', [e]).catch(() => ({ rows: [] }))).rows.map((x) => x.room_id));
      r.rows.forEach((x) => { if (x.open_id && x.open_privacy === 'private' && !okPriv.has(x.open_id)) { x.open_id = null; x.open_title = null; x.people = 0; } });   // 🔐 not shown to the others
      const hms = await home.infoMany(r.rows.map((x) => x.owner_email)).catch(() => new Map());   // 🏠 (369) the room's page
      res.json({ success: true, rooms: r.rows.map((x) => ({
        home_no: (hms.get(norm(x.owner_email)) || {}).no || 0, home_cover_v: (hms.get(norm(x.owner_email)) || {}).cover_v || 0,
        open: !!x.open_id, id: x.open_id || null, title: x.open_title || x.last_title || '', people: Number(x.people) || 0, followers: Number(x.followers) || 0, last_at: x.last_at,
        owner: { email: x.email, first_name: x.first_name, last_name: x.last_name, profile_pic: x.profile_pic || '' } })) });
    } catch (err) { console.error('[party] following:', err.message); res.status(500).json({ success: false, error: 'Could not load the rooms.' }); }
  });

  // open a new room (one open room per person: an older one of mine is closed)
  app.post('/api/party/rooms', async (req, res) => {
    const e = me(req, res); if (!e) return;
    const b = req.body || {};
    try {
      await ensure();
      if (!lkReady(await lk())) return res.status(503).json({ success: false, error: 'Party Room is not ready yet. Please try again later.' });
      const gb = await globalBan(e);
      if (gb) return res.status(403).json({ success: false, code: 'banned_all', message: 'banned_all', until: gb.until, error: 'CamFeed does not let you into Party Rooms for now.' });
      const can = await access.canOpen(e);
      if (!can.ok) return res.status(403).json({ success: false, code: 'open_rules', message: 'open_rules', need: can.need || {}, mode: can.mode, error: 'You can not open a room yet.' });
      // 💺 (405) the number chosen = the GUESTS' seats; the owner's seat (👑, no number) comes on top: 8 → 👑 + 1…8 = 9 squares
      const seats = (SEAT_CHOICES.includes(parseInt(b.seats, 10)) ? parseInt(b.seats, 10) : 8) + 1;
      const privacy = b.privacy === 'friends' ? 'friends' : (b.privacy === 'private' ? 'private' : 'public');
      if (privacy === 'private' && !(await access.privateStatus(e)).ok) return res.status(403).json({ success: false, code: 'private_locked', message: 'private_locked', error: 'Private rooms are locked for you.' });
      let title = String(b.title || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!title) title = await home.nameOf(e).catch(() => '');                     // 🏠 (369) my room keeps its name
      else await home.setName(e, title).catch(() => {});
      if (!title) { const lt = await pool.query("SELECT title FROM party_rooms WHERE owner_email = $1 AND title <> '' ORDER BY id DESC LIMIT 1", [e]); if (lt.rows[0]) title = lt.rows[0].title; }   // my room keeps its name
      let amin = ageArg(b.age_min), amax = ageArg(b.age_max);
      if (amin != null && amax != null && amin > amax) [amin, amax] = [amax, amin];
      // 🚪 I only stepped out of my room: "open my room" takes me back into it (seat 1, the whole room again)
      const back = (await pool.query("SELECT * FROM party_rooms WHERE owner_email = $1 AND status = 'open' AND owner_away_at IS NOT NULL ORDER BY id DESC LIMIT 1", [e])).rows[0];
      if (back) {
        await pool.query('UPDATE party_rooms SET owner_away_at = NULL WHERE id = $1', [back.id]); back.owner_away_at = null;
        await pool.query('DELETE FROM party_members WHERE user_email = $1 AND room_id <> $2', [e, back.id]);
        await pool.query(`INSERT INTO party_members (room_id, user_email, role, seat) VALUES ($1, $2, 'owner', 0)
                          ON CONFLICT (room_id, user_email) DO UPDATE SET role = 'owner', seat = 0, last_seen = NOW()`, [back.id, e]);
        return res.json({ success: true, id: back.id, back: true, live: await ticket(back, e, true, false), state: await stateOf(back, e, 0) });
      }
      const old = await pool.query("SELECT id FROM party_rooms WHERE owner_email = $1 AND status = 'open'", [e]);
      for (const o of old.rows) await closeRoom(o.id, e, 'new room');
      await pool.query('DELETE FROM party_members WHERE user_email = $1', [e]);   // I can only be in one room at a time
      // 👑 (406) the owner's seat stands where it stood in their last room
      const lastPos = ((await pool.query('SELECT owner_pos FROM party_rooms WHERE owner_email = $1 ORDER BY id DESC LIMIT 1', [e]).catch(() => ({ rows: [] }))).rows[0] || {}).owner_pos || 0;
      const r = await pool.query('INSERT INTO party_rooms (owner_email, title, privacy, seats, age_min, age_max, invite_code, kind, mode, owner_pos) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *',
        [e, title, privacy, seats, amin, amax, newCode(), kindOf((req.body || {}).kind), modeOf((req.body || {}).mode), Math.min(lastPos, seats - 1)]);
      const room = r.rows[0];
      await pool.query("INSERT INTO party_members (room_id, user_email, role, seat) VALUES ($1, $2, 'owner', 0)", [room.id, e]);
      res.json({ success: true, id: room.id, live: await ticket(room, e, true, false), state: await stateOf(room, e, 0) });
      if (privacy !== 'private') tellFollowers(room);          // after answering: the owner never waits for this (a private room is never announced)
    } catch (err) { console.error('[party] create:', err.message); res.status(500).json({ success: false, error: 'Could not open the room.' }); }
  });

  app.post('/api/party/rooms/:id/join', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open') return res.status(404).json({ success: false, closed: true, error: 'This room has ended.' });
      // 🔐 the room's link (party.html?room=ID&code=…): a right code lets this person in (a code changed by the owner no longer works)
      const code = String((req.body || {}).code || '').trim();
      if (room.privacy === 'private' && /^[A-Za-z0-9]{1,24}$/.test(code) && room.invite_code && crypto.timingSafeEqual(Buffer.from(code.padEnd(24)), Buffer.from(String(room.invite_code).padEnd(24)))) {
        await allow(room.id, [e], 'link', null);
      }
      // 🔐 (400) a room card the owner / a helper sent this person in a chat BEFORE the room became private still lets them in
      // (the card used to say "only invited people" although it came from the owner)
      if (room.privacy === 'private' && norm(room.owner_email) !== e && !(await letIn(room.id, e))) {
        try {
          const q = await pool.query('SELECT DISTINCT LOWER(sender_email) AS s FROM messages WHERE LOWER(receiver_email) = $1 AND message LIKE $2 LIMIT 20', [e, 'PARTY_ROOM:' + room.id + ':%']);
          let got = 0;
          for (const row of q.rows) { if (await managerOf(room.id, row.s)) { got = await allow(room.id, [e], 'chat', row.s); break; } }
          const mk = (x) => String(x || '').slice(0, 3) + '***' + String(x || '').slice(-6);
          const roles = await Promise.all(q.rows.map(async (row) => { const m = await memberOf(room.id, row.s); return mk(row.s) + (norm(room.owner_email) === row.s ? '=owner' : '') + '/' + (m ? m.role : 'not-inside'); }));
          console.log('[party] join private room', room.id, 'owner', mk(norm(room.owner_email)), 'viewer', mk(e), ': cards from', roles.join(', ') || 'nobody', '| let in', got, 'still in?', await letIn(room.id, e));
        } catch (x) { console.error('[party] card grant:', x.message); }
      }
      if (await hiddenFrom(room.owner_email, e)) return res.status(404).json({ success: false, closed: true, error: 'This room has ended.' });   // 🙈 (404) like any ended room
      const isOwner0 = norm(room.owner_email) === e;
      const [seeOk, banRow, gb0, ob0] = await Promise.all([
        canSee(room, e),
        pool.query('SELECT 1 FROM party_bans WHERE room_id = $1 AND user_email = $2', [room.id, e]),
        isOwner0 ? null : globalBan(e),
        isOwner0 ? null : ownerBan(room.owner_email, e),
      ]);
      if (!seeOk) {
        const ageLocked = room.age_min != null || room.age_max != null;
        const noBd = ageLocked && (await ageOf(e)) == null;
        if (room.privacy === 'private' && !ageLocked) return res.status(403).json({ success: false, code: 'private_room', message: 'private_room', error: 'This room is private. Only invited people can enter.' });
        return res.status(403).json({ success: false, code: ageLocked ? 'age' : 'private', noBirthday: noBd, age_min: room.age_min, age_max: room.age_max,
          message: ageLocked ? (noBd ? 'age:nobirthday' : 'age:' + (room.age_min || '') + '-' + (room.age_max || '')) : 'private', error: 'You can not enter this room.' });
      }
      if (banRow.rows.length) return res.status(403).json({ success: false, error: 'You were removed from this room.' });
      if (gb0) return res.status(403).json({ success: false, code: 'banned_all', message: 'banned_all', until: gb0.until, error: 'CamFeed does not let you into Party Rooms for now.' });
      if (ob0) return res.status(403).json({ success: false, code: 'banned', error: 'You can not enter this room.' });
      // leaving any other room first (one room at a time)
      // 🚪 my own room where I only stepped out stays open (helpers run it): it is neither closed nor left
      const other = await pool.query(`SELECT m.room_id, m.role, (r.owner_away_at IS NOT NULL AND r.status = 'open') AS away FROM party_members m JOIN party_rooms r ON r.id = m.room_id
                                      WHERE m.user_email = $1 AND m.room_id <> $2`, [e, room.id]);
      for (const o of other.rows) { if (o.role === 'owner' && !o.away) await closeRoom(o.room_id, e, 'owner left'); }
      await pool.query(`DELETE FROM party_members m WHERE m.user_email = $1 AND m.room_id <> $2
                          AND NOT (m.role = 'owner' AND EXISTS (SELECT 1 FROM party_rooms r WHERE r.id = m.room_id AND r.owner_away_at IS NOT NULL AND r.status = 'open'))`, [e, room.id]);
      const isOwner = norm(room.owner_email) === e;
      if (isOwner && room.owner_away_at) {                  // 🚪 the owner is back: seat 1 and the whole room again
        await pool.query('UPDATE party_rooms SET owner_away_at = NULL WHERE id = $1', [room.id]);
        room.owner_away_at = null;
      }
      const savedHelper = !isOwner && await home.isHelper(room.owner_email, e).catch(() => false);   // 🤝 (369) the owner's saved helpers
      const ins = await pool.query(`INSERT INTO party_members (room_id, user_email, role, seat) VALUES ($1, $2, $3, $4)
                        ON CONFLICT (room_id, user_email) DO UPDATE SET last_seen = NOW() RETURNING (xmax = 0) AS fresh`, [room.id, e, isOwner ? 'owner' : (savedHelper ? 'helper' : 'member'), isOwner ? 0 : null]);
      // somebody new came in: a "welcome" line in the chat (the app writes it in the reader's language; '👋' for older apps)
      if (!isOwner && ins.rows[0] && ins.rows[0].fresh) await pool.query("INSERT INTO party_messages (room_id, user_email, kind, text) VALUES ($1, $2, 'join', '👋')", [room.id, e]).catch(() => {});
      const m = await memberOf(room.id, e);
      const [live, state] = await Promise.all([ticket(room, e, m && m.seat !== null, m && m.host_muted), stateOf(room, e, 0)]);
      res.json({ success: true, live, state });
    } catch (err) { console.error('[party] join:', err.message); res.status(500).json({ success: false, error: 'Could not enter the room.' }); }
  });

  // asked every ~2 seconds while the room is open: who sits where, new chat lines, and "I am still here"
  app.get('/api/party/rooms/:id/state', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure(); sweep();
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open') return res.json({ success: true, closed: true, reason: room ? room.closed_reason : '' });
      if (await hiddenFrom(room.owner_email, e)) return res.json({ success: true, closed: true, reason: '' });   // 🙈 (404) hidden while inside: "the room has ended"
      const u = await pool.query('UPDATE party_members SET last_seen = NOW() WHERE room_id = $1 AND user_email = $2 RETURNING room_id', [room.id, e]);
      if (!u.rows.length) {
        const ban = await pool.query('SELECT 1 FROM party_bans WHERE room_id = $1 AND user_email = $2', [room.id, e]);
        return res.json({ success: true, out: true, removed: ban.rows.length > 0 });
      }
      res.json(Object.assign({ success: true }, await stateOf(room, e, req.query.after)));
    } catch (err) { res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  app.post('/api/party/rooms/:id/leave', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const room = await roomOf(req.params.id);
      if (room && norm(room.owner_email) === e && room.status === 'open') {
        // 🚪 "step out": the room stays open while a helper is in it (the owner comes back to seat 1 and runs it again)
        if ((req.body || {}).away === true && awayHours() > 0) {
          const h = await pool.query("SELECT 1 FROM party_members WHERE room_id = $1 AND role = 'helper' AND last_seen >= NOW() - ($2 || ' seconds')::interval LIMIT 1", [room.id, String(STALE_SEC)]);
          if (h.rows.length) {
            await pool.query('UPDATE party_rooms SET owner_away_at = NOW() WHERE id = $1', [room.id]);
            await pool.query("UPDATE party_members SET last_seen = NOW() - INTERVAL '1 hour' WHERE room_id = $1 AND user_email = $2", [room.id, e]);   // not shown in the room now
            setTalk(room.id, e, false);
            return res.json({ success: true, away: true });
          }
          return res.status(409).json({ success: false, code: 'no_helper', error: 'No helper is in the room now.' });
        }
        await closeRoom(room.id, e, 'owner ended'); return res.json({ success: true, closed: true });
      }
      await pool.query('DELETE FROM party_members WHERE room_id = $1 AND user_email = $2', [parseInt(req.params.id, 10) || 0, e]);
      res.json({ success: true });
    } catch (err) { res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // ✋ raise / lower my hand
  app.post('/api/party/rooms/:id/hand', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      const up = !!(req.body || {}).up;
      await pool.query('UPDATE party_members SET hand_at = $3 WHERE room_id = $1 AND user_email = $2 AND seat IS NULL', [parseInt(req.params.id, 10) || 0, e, up ? new Date() : null]);
      res.json({ success: true });
    } catch (err) { res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // sit down on a seat myself (when the seats are open, or I am owner / helper), or stand up
  app.post('/api/party/rooms/:id/seat', async (req, res) => {
    const e = me(req, res); if (!e) return;
    const b = req.body || {};
    try {
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open') return res.status(404).json({ success: false, closed: true });
      const m = await memberOf(room.id, e); if (!m) return res.status(403).json({ success: false });
      if (b.action === 'leave') {
        if (m.role === 'owner') return res.status(400).json({ success: false, error: 'The owner stays on the first seat.' });
        await pool.query('UPDATE party_members SET seat = NULL, host_muted = FALSE, cam = FALSE WHERE room_id = $1 AND user_email = $2', [room.id, e]);
        setTalk(room.id, e, false);
        return res.json({ success: true, live: await ticket(room, e, false, false) });
      }
      const seat = parseInt(b.seat, 10);
      if (!(seat >= 1 && seat < room.seats)) return res.status(400).json({ success: false, error: 'This seat does not exist.' });
      if (m.role === 'owner') return res.status(400).json({ success: false, code: 'owner', error: 'The owner stays on the first seat.' });
      if ((room.locked_seats || []).includes(seat)) return res.status(403).json({ success: false, code: 'locked', message: 'locked', error: 'This seat is locked.' });
      const moving = m.seat !== null;          // already on a seat: just moving to another one (the voice keeps going)
      if (!moving && !room.free_seats && !canManage(m)) return res.status(403).json({ success: false, error: 'Raise your hand ✋ and wait for the room owner to invite you.' });
      const taken = await pool.query('SELECT 1 FROM party_members WHERE room_id = $1 AND seat = $2 AND user_email <> $3 AND last_seen >= NOW() - ($4 || \' seconds\')::interval', [room.id, seat, e, String(STALE_SEC)]);
      if (taken.rows.length) return res.status(409).json({ success: false, error: 'Somebody is already on this seat.' });
      await pool.query('UPDATE party_members SET seat = NULL, cam = FALSE WHERE room_id = $1 AND seat = $2', [room.id, seat]);   // somebody who went away
      await pool.query('UPDATE party_members SET seat = $3, hand_at = NULL WHERE room_id = $1 AND user_email = $2', [room.id, e, seat]);
      setTalk(room.id, e, !m.host_muted);
      res.json({ success: true, live: await ticket(room, e, true, m.host_muted) });
    } catch (err) { console.error('[party] seat:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // 🔒 owner / helpers: lock or unlock one seat (a locked seat can not be taken, even by an invitation)
  app.post('/api/party/rooms/:id/lock', async (req, res) => {
    const e = me(req, res); if (!e) return;
    const b = req.body || {};
    try {
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open') return res.status(404).json({ success: false, closed: true });
      const m = await memberOf(room.id, e);
      if (!canManage(m)) return res.status(403).json({ success: false, error: 'Only the room owner can do this.' });
      const seat = parseInt(b.seat, 10);
      if (!(seat >= 1 && seat < 12)) return res.status(400).json({ success: false });
      if (b.locked) await pool.query('UPDATE party_rooms SET locked_seats = ARRAY(SELECT DISTINCT UNNEST(array_append(locked_seats, $2))) WHERE id = $1', [room.id, seat]);
      else await pool.query('UPDATE party_rooms SET locked_seats = array_remove(locked_seats, $2) WHERE id = $1', [room.id, seat]);
      res.json({ success: true });
    } catch (err) { console.error('[party] lock:', err.message); res.status(500).json({ success: false }); }
  });

  // 🎥 my camera on / off (only on a seat; at most N cameras in one room; not when the owner turned mine off)
  app.post('/api/party/rooms/:id/cam', async (req, res) => {
    const e = me(req, res); if (!e) return;
    const on = !!(req.body || {}).on;
    try {
      await ensure();
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open') return res.status(404).json({ success: false, closed: true });
      const m = await memberOf(room.id, e); if (!m) return res.status(403).json({ success: false });
      if (!on) {
        await pool.query('UPDATE party_members SET cam = FALSE WHERE room_id = $1 AND user_email = $2', [room.id, e]);
        if (norm(room.owner_email) === e && covers.has(room.id) && covers.get(room.id).cam) covers.delete(room.id);   // (375) my camera's picture leaves the list with it
        setTalk(room.id, e, m.seat !== null && !m.host_muted);
        return res.json({ success: true, cam: false });
      }
      const v = videoCfg();
      if (!v.on || v.max < 1) return res.status(403).json({ success: false, code: 'video_off', error: 'Video is not on for rooms now.' });
      if ((room.mode || 'voice') !== 'video') return res.status(403).json({ success: false, code: 'voice_room', error: 'This is a voice room: cameras are off.' });   // (372) 🎙 voice rooms: no camera
      if (m.seat === null) return res.status(403).json({ success: false, code: 'seat', error: 'Sit on a seat first.' });
      if (m.cam_block) return res.status(403).json({ success: false, code: 'blocked', error: 'The room owner turned your camera off.' });
      if (!m.cam) {
        // the place is taken only while fewer than N cameras are on in this room
        const got = await pool.query(`UPDATE party_members SET cam = TRUE WHERE room_id = $1 AND user_email = $2 AND (
                                        SELECT COUNT(*) FROM party_members o WHERE o.room_id = $1 AND o.cam AND o.seat IS NOT NULL AND o.user_email <> $2
                                          AND o.last_seen >= NOW() - ($4 || ' seconds')::interval) < $3 RETURNING cam`, [room.id, e, v.max, String(STALE_SEC)]);
        if (!got.rows.length) return res.status(409).json({ success: false, code: 'full', max: v.max, error: 'All camera places are taken.' });
      }
      await setTalk(room.id, e, !m.host_muted);
      res.json({ success: true, cam: true, live: await ticket(room, e, true, m.host_muted) });
    } catch (err) { console.error('[party] cam:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // my ticket again (after my seat or mute changed: the app reconnects with it)
  app.get('/api/party/rooms/:id/ticket', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open') return res.status(404).json({ success: false, closed: true });
      const m = await memberOf(room.id, e); if (!m) return res.status(403).json({ success: false });
      res.json({ success: true, live: await ticket(room, e, m.seat !== null, m.host_muted) });
    } catch (err) { res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // ⏱️ my time: how long the room is open, how long I am in it / on a seat, and what counted today (challenges, ⭐ stars)
  app.get('/api/party/rooms/:id/time', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      const room = await roomOf(req.params.id);
      if (!room) return res.status(404).json({ success: false });
      const m = (await pool.query('SELECT joined_at, seat FROM party_members WHERE room_id = $1 AND user_email = $2', [room.id, e])).rows[0] || null;
      const others = Number((await pool.query("SELECT COUNT(*)::int AS n FROM party_members WHERE room_id = $1 AND user_email <> $2 AND last_seen >= NOW() - INTERVAL '40 seconds'", [room.id, e])).rows[0].n);
      const day = "date_trunc('day', NOW() AT TIME ZONE 'Asia/Phnom_Penh') AT TIME ZONE 'Asia/Phnom_Penh'";
      const t = (await pool.query(`SELECT COALESCE(SUM(seat), 0)::int AS seat, COALESCE(SUM(listen), 0)::int AS listen FROM party_minutes WHERE user_email = $1 AND hour >= ${day}`, [e]).catch(() => ({ rows: [{ seat: 0, listen: 0 }] }))).rows[0];
      let star = null;
      const st = (await pool.query("SELECT status FROM party_stars WHERE user_email = $1 AND status IN ('trial', 'star')", [e]).catch(() => ({ rows: [] }))).rows[0];
      if (st) {
        const sm = (await pool.query("SELECT minutes FROM star_minutes WHERE user_email = $1 AND day = (NOW() AT TIME ZONE 'Asia/Phnom_Penh')::date", [e]).catch(() => ({ rows: [] }))).rows[0];
        let need = 3; try { const v = (await pool.query("SELECT value FROM creator_settings WHERE key = 'star:listeners'")).rows[0]; if (v && Number.isFinite(Number(v.value))) need = Number(v.value); } catch (x) { /* default */ }
        star = { minutes: sm ? sm.minutes : 0, counting: !!(m && m.seat !== null && others >= need), need };
      }
      res.json({ success: true, now: new Date().toISOString(), opened_at: room.created_at, joined_at: m ? m.joined_at : null, seated: !!(m && m.seat !== null), others,
        today: { seat: t.seat, listen: t.listen }, counting: !!(m && others >= 1), star });
    } catch (err) { console.error('[party] time:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // ---------------------------------------------------------------- 🎤 seat invitations: the person answers ✅ / ✕
  // kept in memory (they last 30 seconds): room|email -> { seat, by, byName, exp, at }
  const invites = new Map();
  const INVITE_MS = 30 * 1000;
  function inviteFor(roomId, email) {
    const k = roomId + '|' + email, x = invites.get(k);
    if (!x) return null;
    if (Date.now() > x.exp) { invites.delete(k); return null; }
    return { seat: x.seat, by_name: x.byName, left: Math.max(1, Math.round((x.exp - Date.now()) / 1000)) };
  }
  async function freeSeat(room, wanted) {
    const used = new Set((await pool.query('SELECT seat FROM party_members WHERE room_id = $1 AND seat IS NOT NULL AND last_seen >= NOW() - ($2 || \' seconds\')::interval', [room.id, String(STALE_SEC)])).rows.map((x) => x.seat));
    (room.locked_seats || []).forEach((x) => used.add(x));          // a locked seat is never given
    let seat = parseInt(wanted, 10);
    if (!(seat >= 1 && seat < room.seats) || used.has(seat)) { seat = -1; for (let i = 1; i < room.seats; i++) if (!used.has(i)) { seat = i; break; } }
    return seat;
  }
  app.post('/api/party/rooms/:id/invite-answer', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open') return res.status(404).json({ success: false, closed: true });
      const k = room.id + '|' + e, x = invites.get(k);
      invites.delete(k);
      if (!x || Date.now() > x.exp) return res.status(410).json({ success: false, error: 'expired' });
      const t = await memberOf(room.id, e);
      if (!t) return res.status(404).json({ success: false });
      if ((req.body || {}).accept !== true) { sys(room.id, 'invite_no', e); return res.json({ success: true, seated: false }); }
      if (t.seat !== null) return res.json({ success: true, seated: true });
      const seat = await freeSeat(room, x.seat);
      if (seat < 0) return res.status(409).json({ success: false, error: 'All seats are taken.' });
      await pool.query('UPDATE party_members SET seat = NULL, cam = FALSE WHERE room_id = $1 AND seat = $2', [room.id, seat]);
      await pool.query('UPDATE party_members SET seat = $3, hand_at = NULL WHERE room_id = $1 AND user_email = $2', [room.id, e, seat]);
      // 🎥 "join with video": a camera place too (when there is one left; otherwise the person joins with the voice only)
      let cam = false;
      const v = videoCfg();
      if ((req.body || {}).video === true && v.on && v.max > 0 && !t.cam_block && room.mode === 'video') {
        const got = await pool.query(`UPDATE party_members SET cam = TRUE WHERE room_id = $1 AND user_email = $2 AND (
                                        SELECT COUNT(*) FROM party_members o WHERE o.room_id = $1 AND o.cam AND o.seat IS NOT NULL AND o.user_email <> $2
                                          AND o.last_seen >= NOW() - ($4 || ' seconds')::interval) < $3 RETURNING cam`, [room.id, e, v.max, String(STALE_SEC)]);
        cam = got.rows.length > 0;
      }
      await setTalk(room.id, e, !t.host_muted);
      res.json({ success: true, seated: true, seat, cam, camFull: (req.body || {}).video === true && !cam, live: await ticket(room, e, true, t.host_muted) });
    } catch (err) { console.error('[party] invite-answer:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // ---------------------------------------------------------------- 🖼 the room's picture in the list
  // the owner (or a helper): a photo from the camera (the app sends one about every minute while the camera is on) or a chosen cover
  app.post('/api/party/rooms/:id/cover', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open') return res.status(404).json({ success: false, closed: true });
      const m = await memberOf(room.id, e);
      if (!canManage(m) && norm(room.owner_email) !== e) return res.status(403).json({ success: false });
      const old = covers.get(room.id), fromCam = (req.body || {}).from === 'camera';
      if (fromCam) return res.json({ success: true, kept: true });   // (376) camera pictures are not used on the card any more (older apps still send them)
      if (old && Date.now() - old.at < (fromCam ? 30 : 5) * 1000) return res.status(429).json({ success: false, error: 'wait' });
      if (fromCam && old && !old.cam && Date.now() - old.at < 10 * 60 * 1000) return res.json({ success: true, kept: true });   // a chosen cover stays a while
      const mt = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String((req.body || {}).image || ''));
      if (!mt) return res.status(400).json({ success: false, error: 'bad' });
      const buf = Buffer.from(mt[2], 'base64');
      if (!buf.length || buf.length > COVER_MAX) return res.status(413).json({ success: false, error: 'big' });
      covers.set(room.id, { buf, type: mt[1], v: (old ? old.v : 0) + 1, at: Date.now(), cam: fromCam, by: e });
      res.json({ success: true });
    } catch (err) { console.error('[party] cover:', err.message); res.status(500).json({ success: false }); }
  });
  app.get('/api/party/rooms/:id/cover', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      const room = await roomOf(req.params.id);
      const c = room && covers.get(room.id);
      if (!c || !(await canSee(room, e))) return res.status(404).end();
      res.set('Content-Type', c.type); res.set('Cache-Control', 'private, max-age=600');
      res.end(c.buf);
    } catch (err) { res.status(500).end(); }
  });

  // ---------------------------------------------------------------- 🖼️ the picture board under the seats
  // ONE picture per room, kept only in the server's memory (never in the storage): replaced by the next one, gone when
  // taken down, when the room closes, or after an hour
  const boards = new Map();          // roomId -> { buf, type, by, byName, at, v }
  const boardGap = new Map();        // room|email -> last time (one picture every 10 s per person)
  const BOARD_MAX = 900 * 1024, BOARD_TTL = 60 * 60 * 1000;
  setInterval(() => { const now = Date.now(); for (const [k, b] of boards) if (now - b.at > BOARD_TTL) boards.delete(k); }, 60 * 1000).unref();
  function boardInfo(room) {
    const b = boards.get(room.id);
    if (b && room.status !== 'open') boards.delete(room.id);
    const mode = room.board_mode || 'seated';
    return { mode, pic: b && room.status === 'open' ? { v: b.v, by_email: b.by, by_name: b.byName, at: new Date(b.at).toISOString() } : null };
  }
  const mayPost = (room, m) => {
    const mode = room.board_mode || 'seated';
    if (!m || mode === 'off') return false;
    if (norm(room.owner_email) === norm(m.user_email) || m.role === 'owner') return true;
    if (mode === 'owner') return m.role === 'helper';
    return canManage(m) || m.seat !== null;
  };
  app.post('/api/party/rooms/:id/board', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open') return res.status(404).json({ success: false, closed: true });
      const m = await memberOf(room.id, e);
      if (!mayPost(room, m)) return res.status(403).json({ success: false, error: (room.board_mode === 'off' ? 'off' : 'seat') });
      const gk = room.id + '|' + e, last = boardGap.get(gk) || 0;
      if (Date.now() - last < 10 * 1000) return res.status(429).json({ success: false, error: 'wait' });
      const mt = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String((req.body || {}).image || ''));
      if (!mt) return res.status(400).json({ success: false, error: 'bad' });
      const buf = Buffer.from(mt[2], 'base64');
      if (!buf.length || buf.length > BOARD_MAX) return res.status(413).json({ success: false, error: 'big' });
      const u = await pool.query('SELECT first_name, last_name FROM users WHERE LOWER(email) = $1', [e]);
      const nm = u.rows[0] ? `${u.rows[0].first_name || ''} ${u.rows[0].last_name || ''}`.trim() : '';
      const old = boards.get(room.id);
      boards.set(room.id, { buf, type: mt[1], by: e, byName: nm, at: Date.now(), v: (old ? old.v : 0) + 1 });
      boardGap.set(gk, Date.now());
      sys(room.id, 'board', e);                               // "🖼️ X put a picture" in the room's chat
      res.json({ success: true });
    } catch (err) { console.error('[party] board:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });
  app.post('/api/party/rooms/:id/board/clear', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      const room = await roomOf(req.params.id); if (!room) return res.status(404).json({ success: false });
      const m = await memberOf(room.id, e); const b = boards.get(room.id);
      if (!b) return res.json({ success: true });
      if (!(canManage(m) || norm(room.owner_email) === e || b.by === e)) return res.status(403).json({ success: false });
      boards.delete(room.id);
      res.json({ success: true });
    } catch (err) { res.status(500).json({ success: false }); }
  });
  // owner: who may put a picture ('seated' / 'owner' / 'off')
  // 👑 (406) the owner moves their seat to another place among the seats · ⭐ owner / helper make one seat big (like Bigo)
  app.post('/api/party/rooms/:id/layout', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open') return res.status(404).json({ success: false, error: 'This room has ended.' });
      const b = req.body || {};
      const isOwner = norm(room.owner_email) === e;
      if ('owner_pos' in b) {
        if (!isOwner) return res.status(403).json({ success: false, error: 'Only the room owner can do this.' });
        const pos = Math.max(0, Math.min(room.seats - 1, parseInt(b.owner_pos, 10) || 0));
        await pool.query('UPDATE party_rooms SET owner_pos = $2 WHERE id = $1', [room.id, pos]);
      }
      if ('big' in b) {
        if (!isOwner && !canManage(await memberOf(room.id, e))) return res.status(403).json({ success: false, error: 'Only the room owner or a helper can do this.' });
        const big = b.big == null ? null : parseInt(b.big, 10);
        await pool.query('UPDATE party_rooms SET big_seat = $2 WHERE id = $1', [room.id, (big != null && big >= 0 && big < room.seats) ? big : null]);
      }
      res.json({ success: true });
    } catch (err) { console.error('[party] layout:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });
  app.post('/api/party/rooms/:id/board-mode', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const room = await roomOf(req.params.id);
      if (!room || norm(room.owner_email) !== e) return res.status(403).json({ success: false, error: 'Only the room owner can do this.' });
      const mode = ['seated', 'owner', 'off'].includes((req.body || {}).mode) ? req.body.mode : 'seated';
      await pool.query('UPDATE party_rooms SET board_mode = $2 WHERE id = $1', [room.id, mode]);
      if (mode === 'off') boards.delete(room.id);
      res.json({ success: true, mode });
    } catch (err) { res.status(500).json({ success: false }); }
  });
  // the picture itself — only for people in the room
  app.get('/api/party/rooms/:id/board', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      const id = parseInt(req.params.id, 10) || 0;
      const b = boards.get(id);
      if (!b) return res.status(404).end();
      const m = await memberOf(id, e); if (!m) return res.status(403).end();
      res.set('Content-Type', b.type); res.set('Cache-Control', 'private, max-age=3600');
      res.end(b.buf);
    } catch (err) { res.status(500).end(); }
  });
  // 🚩 a bad picture: reported with the picture itself (kept as proof for CamFeed), and it goes away for me
  app.post('/api/party/rooms/:id/board/report', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const id = parseInt(req.params.id, 10) || 0; const b = boards.get(id);
      const reason = 'board: ' + String((req.body || {}).reason || '').trim().slice(0, 180);
      await pool.query('INSERT INTO party_reports (room_id, reporter_email, reason, board_image, board_by) VALUES ($1, $2, $3, $4, $5)', [id, e, reason, b ? b.buf : null, b ? b.by : null]);
      res.json({ success: true });
    } catch (err) { res.status(500).json({ success: false }); }
  });

  // owner / helpers: invite to a seat, take off a seat, mute / unmute, remove from the room, make / unmake a helper
  app.post('/api/party/rooms/:id/manage', async (req, res) => {
    const e = me(req, res); if (!e) return;
    const b = req.body || {};
    try {
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open') return res.status(404).json({ success: false, closed: true });
      const m = await memberOf(room.id, e);
      if (!canManage(m)) return res.status(403).json({ success: false, error: 'Only the room owner can do this.' });
      // the person: "target_email" (the id layer turns the public id back into the e-mail). Never "user_email" / "email":
      // the login layer overwrites those with the person who is asking (auth.js BODY_ACTOR_FIELDS).
      let who = norm(b.target_email || b.user);
      if (/^1\d{14}$/.test(who)) { try { const mp = await publicIds.toEmails([who]); who = norm(mp.get(who) || who); } catch (e) { /* keep */ } }
      const t = await memberOf(room.id, who);
      if (!t) return res.status(404).json({ success: false, error: 'This person has left the room.' });
      if (t.role === 'owner' || (t.role === 'helper' && m.role !== 'owner')) return res.status(403).json({ success: false, error: 'You can not do this to this person.' });
      const act = String(b.action || '');
      // 👑 a VIP can be sent out only by the room's owner (not by a helper)
      if (act === 'kick' && m.role !== 'owner' && badgesOf) {
        const bd = await badgesOf([who]).catch(() => new Map());
        if ((bd.get(who) || {}).vip) return res.status(403).json({ success: false, code: 'vip', error: 'Only the room owner can send out a VIP.' });
      }
      if (act === 'invite') {
        // 🎤 the person is ASKED (✅ / ✕ on their phone, 30 s); nobody is put on a seat without saying yes
        if (t.seat !== null) return res.json({ success: true, seated: true });
        const seat = await freeSeat(room, b.seat);
        if (seat < 0) return res.status(409).json({ success: false, error: 'All seats are taken.' });
        const k = room.id + '|' + who, old = invites.get(k);
        if (old && Date.now() < old.exp) return res.status(429).json({ success: false, error: 'already' });
        const u = await pool.query('SELECT first_name, last_name FROM users WHERE LOWER(email) = $1', [e]);
        const nm = u.rows[0] ? `${u.rows[0].first_name || ''} ${u.rows[0].last_name || ''}`.trim() : '';
        invites.set(k, { seat, by: e, byName: nm, exp: Date.now() + INVITE_MS });
        return res.json({ success: true, asked: true });
      } else if (act === 'move') {
        // 💺 owner / helper: move somebody who sits to another seat; a seat with somebody on it = the two swap
        if (t.seat === null) return res.status(400).json({ success: false, error: 'This person is not on a seat.' });
        const to = parseInt(b.seat, 10);
        if (!(to >= 1 && to < room.seats)) return res.status(400).json({ success: false, error: 'This seat does not exist.' });
        if (to === t.seat) return res.json({ success: true });
        if ((room.locked_seats || []).includes(to)) return res.status(403).json({ success: false, code: 'locked', error: 'This seat is locked.' });
        const other = (await pool.query("SELECT user_email, role FROM party_members WHERE room_id = $1 AND seat = $2 AND user_email <> $3 AND last_seen >= NOW() - ($4 || ' seconds')::interval", [room.id, to, who, String(STALE_SEC)])).rows[0];
        if (other && other.role === 'owner') return res.status(403).json({ success: false, error: 'The owner stays on the first seat.' });
        if (other && other.role === 'helper' && m.role !== 'owner') return res.status(403).json({ success: false, error: 'You can not do this to this person.' });
        const from = t.seat;
        await pool.query('UPDATE party_members SET seat = NULL, cam = FALSE WHERE room_id = $1 AND seat = $2 AND user_email <> $3', [room.id, to, other ? other.user_email : '']);   // somebody who went away
        await pool.query('UPDATE party_members SET seat = NULL WHERE room_id = $1 AND user_email = $2', [room.id, who]);
        if (other) await pool.query('UPDATE party_members SET seat = $3 WHERE room_id = $1 AND user_email = $2', [room.id, other.user_email, from]);
        await pool.query('UPDATE party_members SET seat = $3 WHERE room_id = $1 AND user_email = $2', [room.id, who, to]);
        return res.json({ success: true, swapped: !!other });
      } else if (act === 'unseat') {
        await pool.query('UPDATE party_members SET seat = NULL, host_muted = FALSE, cam = FALSE WHERE room_id = $1 AND user_email = $2', [room.id, who]);
        setTalk(room.id, who, false);
      } else if (act === 'mute' || act === 'unmute') {
        await pool.query('UPDATE party_members SET host_muted = $3 WHERE room_id = $1 AND user_email = $2', [room.id, who, act === 'mute']);
        setTalk(room.id, who, act === 'unmute' && t.seat !== null);
      } else if (act === 'cam_off' || act === 'cam_allow') {
        // 🎥 owner / helper: turn somebody's camera off (they can not turn it on again until it is allowed)
        await pool.query('UPDATE party_members SET cam_block = $3, cam = CASE WHEN $3 THEN FALSE ELSE cam END WHERE room_id = $1 AND user_email = $2', [room.id, who, act === 'cam_off']);
        if (act === 'cam_off') setTalk(room.id, who, t.seat !== null && !t.host_muted);
      } else if (act === 'kick') {
        await pool.query('DELETE FROM party_members WHERE room_id = $1 AND user_email = $2', [room.id, who]);
        await pool.query('INSERT INTO party_bans (room_id, user_email) VALUES ($1, $2) ON CONFLICT DO NOTHING', [room.id, who]);
        kickFromLk(room.id, who);
      } else if (act === 'helper' || act === 'unhelper') {
        if (m.role !== 'owner') return res.status(403).json({ success: false, error: 'Only the room owner can do this.' });
        await pool.query('UPDATE party_members SET role = $3 WHERE room_id = $1 AND user_email = $2', [room.id, who, act === 'helper' ? 'helper' : 'member']);
      } else return res.status(400).json({ success: false });
      res.json({ success: true });
    } catch (err) { console.error('[party] manage:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // owner: change the name, who can enter, the number of seats, open / closed seats
  app.post('/api/party/rooms/:id/settings', async (req, res) => {
    const e = me(req, res); if (!e) return;
    const b = req.body || {};
    try {
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open' || norm(room.owner_email) !== e) return res.status(403).json({ success: false, error: 'Only the room owner can do this.' });
      const seats = SEAT_CHOICES.includes(parseInt(b.seats, 10)) ? parseInt(b.seats, 10) + 1 : room.seats;   // 💺 (405) + the owner's seat
      const privacy = ['friends', 'public', 'private'].includes(b.privacy) ? b.privacy : room.privacy;
      // 🔐 becoming private needs the right (a room that is already private stays private even if the right ran out)
      if (privacy === 'private' && room.privacy !== 'private' && (!(await access.privateStatus(e)).ok || (await access.settings()).private.switchPrice > 0)) return res.status(403).json({ success: false, code: 'private_locked', message: 'private_locked', error: 'Use “make private” for an open room.' });
      if (privacy === 'private' && room.privacy !== 'private') {
        // the people inside now stay allowed (nobody is pushed out)
        await pool.query(`INSERT INTO party_room_access (room_id, user_email, via) SELECT room_id, user_email, 'inside' FROM party_members WHERE room_id = $1 ON CONFLICT DO NOTHING`, [room.id]);
        if (!room.invite_code) await pool.query('UPDATE party_rooms SET invite_code = $2 WHERE id = $1', [room.id, newCode()]);
      }
      const title = b.title === undefined ? room.title : String(b.title).replace(/\s+/g, ' ').trim().slice(0, 60);
      if (b.title !== undefined) await home.setName(e, title).catch(() => {});      // 🏠 (369) the room's page has the same name
      const free = b.free_seats === undefined ? room.free_seats : !!b.free_seats;
      let amin = b.age_min === undefined ? room.age_min : ageArg(b.age_min), amax = b.age_max === undefined ? room.age_max : ageArg(b.age_max);
      if (amin != null && amax != null && amin > amax) [amin, amax] = [amax, amin];
      await pool.query('UPDATE party_rooms SET seats = $2, privacy = $3, title = $4, free_seats = $5, age_min = $6, age_max = $7, kind = $8, mode = $9 WHERE id = $1',
        [room.id, seats, privacy, title, free, amin, amax, kindOf(b.kind, room.kind), modeOf(b.mode, room.mode)]);
      // (372) 🎥 → 🎙: the room became a voice room — every camera goes off
      if (room.mode === 'video' && modeOf(b.mode, room.mode) !== 'video') {
        const offc = await pool.query('UPDATE party_members SET cam = FALSE WHERE room_id = $1 AND cam RETURNING user_email, seat, host_muted', [room.id]);
        offc.rows.forEach((x) => setTalk(room.id, x.user_email, x.seat !== null && !x.host_muted));
      }
      if (seats < room.seats) {
        const off = await pool.query('UPDATE party_members SET seat = NULL, cam = FALSE WHERE room_id = $1 AND seat >= $2 RETURNING user_email', [room.id, seats]);
        off.rows.forEach((x) => setTalk(room.id, x.user_email, false));
      }
      res.json({ success: true });
    } catch (err) { res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // 🔐 make the room private now, without closing it (the people inside stay). With the right (Level, VIP, days, CamFeed):
  // free. Without it: pay the Admin's price once for this room (Admin › Party Room › Private rooms).
  app.post('/api/party/rooms/:id/make-private', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open') return res.status(404).json({ success: false, closed: true, error: 'This room has ended.' });
      if (norm(room.owner_email) !== e) return res.status(403).json({ success: false, error: 'Only the room owner can do this.' });
      if (room.privacy === 'private') return res.json({ success: true, already: true });
      const turn = async (db) => {
        await db.query(`INSERT INTO party_room_access (room_id, user_email, via) SELECT room_id, user_email, 'inside' FROM party_members WHERE room_id = $1 ON CONFLICT DO NOTHING`, [room.id]);
        await db.query("UPDATE party_rooms SET privacy = 'private', invite_code = COALESCE(invite_code, $2) WHERE id = $1", [room.id, newCode()]);
      };
      // with the right: the small switch price (Admin; 0 = free) · without: the one-time price
      const allowed = (await access.privateStatus(e)).ok;
      const st = await access.settings();
      const price = allowed ? st.private.switchPrice : st.private.roomPrice;
      if (price > 0 && (req.body || {}).pay !== true) return res.status(403).json({ success: false, code: allowed ? 'pay_switch' : 'private_locked', message: allowed ? 'pay_switch' : 'private_locked', price });
      const paid = await access.payRoomOnce(e, room.id, turn, allowed);
      if (paid.code === 'coins') return res.status(402).json({ success: false, code: 'coins', balance: paid.balance, need: paid.need, error: 'Not enough diamonds.' });
      if (paid.code) return res.status(403).json({ success: false, code: 'private_locked', message: 'private_locked' });
      sys(room.id, 'private_on', e);
      res.json({ success: true, paid: paid.price || 0, balance: paid.balance });
    } catch (err) { console.error('[party] make-private:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // 🔐 the private room's link: the owner / a helper gets it (reset = a new link; the old one stops working at once)
  app.post('/api/party/rooms/:id/link', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      let room = await managerOf(req.params.id, e);
      if (!room) return res.status(403).json({ success: false, error: 'Only the room owner can do this.' });
      if (room.privacy !== 'private') return res.status(400).json({ success: false, error: 'This room is not private.' });
      if ((req.body || {}).reset === true || !room.invite_code) {
        await pool.query('UPDATE party_rooms SET invite_code = $2 WHERE id = $1', [room.id, newCode()]);
        room = await roomOf(room.id);
        if ((req.body || {}).reset === true) sys(room.id, 'link_reset', e);
      }
      const site = String(process.env.SITE_URL || 'https://camfeedkh.com').replace(/\/+$/, '');
      res.json({ success: true, code: room.invite_code, url: site + '/party.html?room=' + room.id + '&code=' + room.invite_code });
    } catch (err) { console.error('[party] link:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });
  // 🔐 let people in (the owner / a helper invites them; the app also sends them the room card in a chat)
  app.post('/api/party/rooms/:id/allow', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const room = await managerOf(req.params.id, e);
      if (!room) return res.status(403).json({ success: false, error: 'Only the room owner can do this.' });
      const list = Array.isArray((req.body || {}).emails) ? req.body.emails : [];
      const n = room.privacy === 'private' ? await allow(room.id, list, 'invite', e) : 0;
      res.json({ success: true, added: n });
    } catch (err) { console.error('[party] allow:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  app.post('/api/party/rooms/:id/message', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      const text = String((req.body || {}).text || '').replace(/[​-‍⁠﻿]/g, '').trim().slice(0, 300);
      if (!text) return res.status(400).json({ success: false });
      const m = await memberOf(parseInt(req.params.id, 10) || 0, e);
      if (!m) return res.status(403).json({ success: false, error: 'You are not in this room.' });
      await pool.query("INSERT INTO party_messages (room_id, user_email, kind, text) VALUES ($1, $2, 'text', $3)", [m.room_id, e, text]);
      res.json({ success: true });
    } catch (err) { res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  app.post('/api/party/rooms/:id/report', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const reason = String((req.body || {}).reason || '').trim().slice(0, 200);
      await pool.query('INSERT INTO party_reports (room_id, reporter_email, reason) VALUES ($1, $2, $3)', [parseInt(req.params.id, 10) || 0, e, reason]);
      res.json({ success: true });
    } catch (err) { res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // the actions / emotes the app shows, and how often one person may send them (all from the Admin panel)
  app.get('/api/party/fx', async (req, res) => {
    try {
      await ensure();
      const r = await pool.query('SELECT id, kind, emoji, name_km, name_en, anim, coins FROM party_fx WHERE active = TRUE ORDER BY sort, id');
      res.json(Object.assign({ success: true, actions: r.rows.filter((x) => x.kind === 'action'), emotes: r.rows.filter((x) => x.kind === 'emote') }, await fxGaps()));
    } catch (err) { res.status(500).json({ success: false }); }
  });

  // 😘 send an action to somebody on a seat, or 😊 show an emote on my own seat
  app.post('/api/party/rooms/:id/fx', async (req, res) => {
    const e = me(req, res); if (!e) return;
    const b = req.body || {};
    try {
      await ensure();
      const room = await roomOf(req.params.id);
      if (!room || room.status !== 'open') return res.status(404).json({ success: false, closed: true });
      const f = (await pool.query('SELECT * FROM party_fx WHERE id = $1 AND active = TRUE', [parseInt(b.fx_id, 10) || 0])).rows[0];
      if (!f) return res.status(400).json({ success: false, code: 'fx' });
      const m = await memberOf(room.id, e);
      if (!m) return res.status(403).json({ success: false });
      let to = null;
      if (f.kind === 'emote') {
        if (m.seat === null) return res.status(403).json({ success: false, code: 'seat', error: 'Sit on a seat first.' });
      } else {
        to = norm(b.target_email);
        if (/^1\d{14}$/.test(to)) { try { const mp = await publicIds.toEmails([to]); to = norm(mp.get(to) || to); } catch (x) { /* keep */ } }
        const t = to && to !== e ? await memberOf(room.id, to) : null;
        if (!t || t.seat === null) return res.status(404).json({ success: false, code: 'gone' });
      }
      const gaps = await fxGaps();
      const gap = (f.kind === 'emote' ? gaps.emoteGap : gaps.actionGap) * 1000;
      const k = e + '|' + f.kind, now = Date.now();
      if (gap > 0 && now - (lastFx.get(k) || 0) < gap) return res.status(429).json({ success: false, code: 'wait', wait: Math.ceil((gap - (now - lastFx.get(k))) / 1000) });
      if (f.coins > 0) {
        // a paid one: take the coins (all of it stays with CamFeed)
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['coins:' + e]);
          const have = (await c.query('SELECT COALESCE(SUM(coins), 0)::int AS n FROM coin_ledger WHERE user_email = $1', [e])).rows[0].n;
          if (have < f.coins) { await c.query('ROLLBACK'); c.release(); return res.status(402).json({ success: false, code: 'coins' }); }
          await c.query("INSERT INTO coin_ledger (user_email, coins, kind, note, ref_id, created_by) VALUES ($1, $2, 'fx', $3, $4, $1)", [e, -f.coins, f.kind + ' ' + f.name_en, f.id]);
          await c.query('COMMIT'); c.release();
        } catch (x) { try { await c.query('ROLLBACK'); } catch (y) { /* nothing */ } c.release(); throw x; }
      }
      lastFx.set(k, now);
      if (lastFx.size > 20000) lastFx.clear();
      await pool.query('INSERT INTO party_messages (room_id, user_email, kind, text, to_email, fx_id) VALUES ($1, $2, $3, $4, $5, $6)', [room.id, e, f.kind, f.emoji, to, f.id]);
      res.json({ success: true });
    } catch (err) { console.error('[party] fx:', err.message); res.status(500).json({ success: false }); }
  });

  // ---- 🚫 the room owner's bans + ❤️ the room's followers (only the owner sees the list) -------------------------------------------
  // the person: "target_email" (turned back from the public id by the id layer)
  const targetOf = async (b) => {
    let who = norm(b.target_email || '');
    if (/^1\d{14}$/.test(who)) { try { const mp = await publicIds.toEmails([who]); who = norm(mp.get(who) || who); } catch (e) { /* keep */ } }
    return who;
  };
  // 🙈 (404) hide all my rooms from a person / show them again / the list
  app.get('/api/party/hides', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const r = await pool.query(`SELECT ${userCols}, ph.created_at FROM party_hides ph JOIN users u ON LOWER(u.email) = ph.user_email
        WHERE ph.owner_email = $1 ORDER BY ph.created_at DESC LIMIT 500`, [e]);
      res.json({ success: true, on: hideOn(), hides: r.rows });
    } catch (err) { res.status(500).json({ success: false, error: 'Network problem.' }); }
  });
  app.post('/api/party/hides', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      if (!hideOn()) return res.status(403).json({ success: false, error: 'Not available now.' });
      const who = await targetOf(req.body || {});
      if (!who || who === e) return res.status(400).json({ success: false, error: 'Choose a person.' });
      await pool.query('INSERT INTO party_hides (owner_email, user_email) VALUES ($1, $2) ON CONFLICT DO NOTHING', [e, who]);
      await pool.query('DELETE FROM party_follows WHERE owner_email = $1 AND user_email = $2', [e, who]);   // no "my room opened" for them
      // inside my open room right now: out quietly (their app then shows "the room has ended")
      const open = await pool.query("SELECT id FROM party_rooms WHERE owner_email = $1 AND status = 'open'", [e]);
      for (const o of open.rows) {
        const d = await pool.query('DELETE FROM party_members WHERE room_id = $1 AND user_email = $2 RETURNING user_email', [o.id, who]);
        if (d.rows.length) kickFromLk(o.id, who);
      }
      res.json({ success: true });
    } catch (err) { console.error('[party] hide:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });
  app.post('/api/party/hides/remove', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const who = await targetOf(req.body || {});
      await pool.query('DELETE FROM party_hides WHERE owner_email = $1 AND user_email = $2', [e, who]);
      res.json({ success: true });
    } catch (err) { res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  app.post('/api/party/bans', async (req, res) => {
    const e = me(req, res); if (!e) return;
    const b = req.body || {};
    try {
      await ensure();
      const who = await targetOf(b);
      if (!who || who === e) return res.status(400).json({ success: false, error: 'Choose a person.' });
      const choices = await banChoices();
      const mins = parseInt(b.minutes, 10);
      if (!choices.includes(mins)) return res.status(400).json({ success: false, error: 'Choose how long.' });
      const reason = String(b.reason || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      await pool.query(`INSERT INTO party_owner_bans (owner_email, user_email, until, reason) VALUES ($1, $2, CASE WHEN $3::int = 0 THEN NULL ELSE NOW() + ($3::int || ' minutes')::interval END, $4)
                        ON CONFLICT (owner_email, user_email) DO UPDATE SET until = EXCLUDED.until, reason = EXCLUDED.reason, created_at = NOW()`, [e, who, mins, reason]);
      await pool.query('DELETE FROM party_follows WHERE owner_email = $1 AND user_email = $2', [e, who]);   // no "my room opened" for them
      await putOut(e, who);
      res.json({ success: true });
    } catch (err) { console.error('[party] ban:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });
  app.get('/api/party/bans', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const r = await pool.query(`SELECT ${userCols}, ob.until, ob.reason, ob.created_at FROM party_owner_bans ob JOIN users u ON LOWER(u.email) = ob.user_email
        WHERE ob.owner_email = $1 AND (ob.until IS NULL OR ob.until > NOW()) ORDER BY ob.created_at DESC LIMIT 300`, [e]);
      res.json({ success: true, bans: r.rows, choices: await banChoices() });
    } catch (err) { res.status(500).json({ success: false, error: 'Network problem.' }); }
  });
  app.post('/api/party/bans/remove', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const who = await targetOf(req.body || {});
      await pool.query('DELETE FROM party_owner_bans WHERE owner_email = $1 AND user_email = $2', [e, who]);
      const open = await pool.query("SELECT id FROM party_rooms WHERE owner_email = $1 AND status = 'open'", [e]);
      for (const o of open.rows) await pool.query('DELETE FROM party_bans WHERE room_id = $1 AND user_email = $2', [o.id, who]);
      res.json({ success: true });
    } catch (err) { res.status(500).json({ success: false, error: 'Network problem.' }); }
  });
  // ❤️ who follows my room (newest first, 50 a page); only for the owner
  app.get('/api/party/followers', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const before = req.query.before ? new Date(String(req.query.before)) : null;
      const q = String(req.query.q || '').trim().toLowerCase().slice(0, 60);
      const args = [e, String(STALE_SEC)];
      let where = '';
      if (before && !isNaN(before)) { args.push(before.toISOString()); where += ` AND pf.created_at < $${args.length}`; }
      if (q) { args.push('%' + q + '%'); where += ` AND LOWER(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) LIKE $${args.length}`; }
      const r = await pool.query(`SELECT ${userCols}, pf.created_at AS followed_at,
          EXISTS (SELECT 1 FROM party_members m JOIN party_rooms r ON r.id = m.room_id WHERE r.owner_email = $1 AND r.status = 'open' AND m.user_email = pf.user_email
                  AND m.last_seen >= NOW() - ($2 || ' seconds')::interval) AS in_room,
          EXISTS (SELECT 1 FROM follows f WHERE LOWER(f.follower_email) = $1 AND LOWER(f.following_email) = pf.user_email) AS i_follow
        FROM party_follows pf JOIN users u ON LOWER(u.email) = pf.user_email
        WHERE pf.owner_email = $1
          AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (LOWER(b.blocker_email) = $1 AND LOWER(b.blocked_email) = pf.user_email) OR (LOWER(b.blocker_email) = pf.user_email AND LOWER(b.blocked_email) = $1))
          ${where}
        ORDER BY pf.created_at DESC LIMIT 50`, args);
      let rows = r.rows;
      if (badgesOf && rows.length) {
        const bd = await badgesOf(rows.map((x) => norm(x.email))).catch(() => new Map());
        rows = rows.map((x) => Object.assign({}, x, bd.get(norm(x.email)) || {}));
      }
      res.json({ success: true, followers: rows, total: await followersOf(e) });
    } catch (err) { console.error('[party] followers:', err.message); res.status(500).json({ success: false, error: 'Network problem.' }); }
  });
  // the owner takes somebody off the followers
  app.post('/api/party/followers/remove', async (req, res) => {
    const e = me(req, res); if (!e) return;
    try {
      await ensure();
      const who = await targetOf(req.body || {});
      await pool.query('DELETE FROM party_follows WHERE owner_email = $1 AND user_email = $2', [e, who]);
      res.json({ success: true, total: await followersOf(e) });
    } catch (err) { res.status(500).json({ success: false, error: 'Network problem.' }); }
  });

  // ---- Admin › System › 🎉 Party Room ---------------------------------------------------------------------------------
  app.post('/api/admin/party', async (req, res) => {
    const b = req.body || {};
    try {
      const a = await adminGate(req, res); if (!a) return;
      await ensure();
      if (b.set && typeof b.set === 'object') {
        if (!a.isSuperAdmin) return res.status(403).json({ success: false, error: 'Only a Super Admin can change this.' });
        for (const k of ['url', 'key', 'secret']) {
          if (!Object.prototype.hasOwnProperty.call(b.set, k)) continue;
          const v = String(b.set[k] || '').trim().slice(0, 300);
          if (k === 'secret' && v === '') continue;                 // an empty secret box = keep the saved one
          if (k === 'url' && v && !/^wss?:\/\//.test(v)) return res.status(400).json({ success: false, error: 'The LiveKit URL starts with wss://' });
          await pool.query('INSERT INTO creator_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', ['party:' + k, v]);
        }
        lkCache = null;
        if (audit) audit(a.adminEmail, 'party-settings', 'settings', 'LiveKit settings changed');
      }
      if (b.close) {
        await closeRoom(parseInt(b.close, 10) || 0, a.adminEmail, 'closed by CamFeed');
        await pool.query('UPDATE party_reports SET handled = TRUE WHERE room_id = $1', [parseInt(b.close, 10) || 0]);
        if (audit) audit(a.adminEmail, 'party-close', String(b.close), String(b.reason || '').slice(0, 200));
      }
      if (b.handled) await pool.query('UPDATE party_reports SET handled = TRUE WHERE room_id = $1', [parseInt(b.handled, 10) || 0]);
      // 🚫 CamFeed's ban from every Party Room
      if (b.ban && typeof b.ban === 'object') {
        let who = norm(b.ban.target_email || '');
        if (!who.includes('@') && !/^1\d{14}$/.test(who)) {                   // a phone number or a public id
          const u = await pool.query('SELECT email FROM users WHERE phone = $1 OR phone = $2 LIMIT 1', [who, who.replace(/^0/, '+855')]).catch(() => ({ rows: [] }));
          if (u.rows[0]) who = norm(u.rows[0].email);
        }
        if (/^1\d{14}$/.test(who)) { try { const mp = await publicIds.toEmails([who]); who = norm(mp.get(who) || who); } catch (e) { /* keep */ } }
        const ex = await pool.query('SELECT 1 FROM users WHERE LOWER(email) = $1', [who]);
        if (!ex.rows.length) return res.status(404).json({ success: false, error: 'No account was found.' });
        const mins = Math.max(0, Math.min(parseInt(b.ban.minutes, 10) || 0, 5256000));
        const reason = String(b.ban.reason || '').trim().slice(0, 300);
        await pool.query(`INSERT INTO party_global_bans (user_email, until, reason, by_email) VALUES ($1, CASE WHEN $2::int = 0 THEN NULL ELSE NOW() + ($2::int || ' minutes')::interval END, $3, $4)
                          ON CONFLICT (user_email) DO UPDATE SET until = EXCLUDED.until, reason = EXCLUDED.reason, by_email = EXCLUDED.by_email, created_at = NOW()`, [who, mins, reason, a.adminEmail]);
        const inRooms = await pool.query('DELETE FROM party_members WHERE user_email = $1 RETURNING room_id, role', [who]);
        for (const x of inRooms.rows) { if (x.role === 'owner') await closeRoom(x.room_id, a.adminEmail, 'closed by CamFeed'); else kickFromLk(x.room_id, who); }
        const open = await pool.query("SELECT id FROM party_rooms WHERE owner_email = $1 AND status = 'open'", [who]);
        for (const o of open.rows) await closeRoom(o.id, a.adminEmail, 'closed by CamFeed');
        if (audit) audit(a.adminEmail, 'party-ban', who, (mins ? mins + ' min' : 'for ever') + (reason ? ' · ' + reason : ''));
      }
      if (b.unban) {
        const who = norm(b.unban);
        await pool.query('DELETE FROM party_global_bans WHERE user_email = $1', [who]);
        if (audit) audit(a.adminEmail, 'party-unban', who, '');
      }
      if (Array.isArray(b.banChoices)) {
        if (!a.isSuperAdmin) return res.status(403).json({ success: false, error: 'Only a Super Admin can change this.' });
        const l = [...new Set(b.banChoices.map(Number).filter((x) => Number.isInteger(x) && x >= 0 && x <= 525600))].slice(0, 8);
        if (!l.length) return res.status(400).json({ success: false, error: 'Write at least one time.' });
        await pool.query('INSERT INTO creator_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', ['party:ban_choices', JSON.stringify(l)]);
        if (audit) audit(a.adminEmail, 'party-ban-choices', 'settings', l.join(','));
      }
      if (b.fx && typeof b.fx === 'object') {
        if (!a.isSuperAdmin) return res.status(403).json({ success: false, error: 'Only a Super Admin can change this.' });
        const f = b.fx, kind = f.kind === 'emote' ? 'emote' : 'action';
        const emoji = String(f.emoji || '').trim().slice(0, 16), km = String(f.name_km || '').trim().slice(0, 60), en = String(f.name_en || '').trim().slice(0, 60);
        const anims = kind === 'emote' ? EMOTE_ANIMS : ACTION_ANIMS;
        const anim = anims.includes(f.anim) ? f.anim : anims[0];
        const coins = Math.max(0, Math.min(parseInt(f.coins, 10) || 0, 1000000)), sort = parseInt(f.sort, 10) || 0;
        if (!emoji || !km || !en) return res.status(400).json({ success: false, error: 'Fill in the emoji and both names.' });
        if (f.id) await pool.query('UPDATE party_fx SET emoji = $2, name_km = $3, name_en = $4, anim = $5, coins = $6, active = $7, sort = $8 WHERE id = $1', [parseInt(f.id, 10), emoji, km, en, anim, coins, f.active !== false, sort]);
        else await pool.query('INSERT INTO party_fx (kind, emoji, name_km, name_en, anim, coins, sort) VALUES ($1, $2, $3, $4, $5, $6, $7)', [kind, emoji, km, en, anim, coins, sort || 999]);
        if (audit) audit(a.adminEmail, 'party-fx', String(f.id || 'new'), kind + ' ' + en + (f.active === false ? ' (off)' : ''));
      }
      if (b.gaps && typeof b.gaps === 'object') {
        if (!a.isSuperAdmin) return res.status(403).json({ success: false, error: 'Only a Super Admin can change this.' });
        if (b.gaps.showTimer !== undefined) await pool.query('INSERT INTO creator_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', ['party:show_timer', b.gaps.showTimer ? '1' : '0']);
        if (b.gaps.seatSound !== undefined) await pool.query('INSERT INTO creator_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', ['party:seat_sound', b.gaps.seatSound ? '1' : '0']);
        for (const [k, key] of [['actionGap', 'party:action_gap'], ['emoteGap', 'party:emote_gap']]) {
          if (b.gaps[k] === undefined) continue;
          const v = Number(b.gaps[k]);
          if (!(v >= 0 && v <= 3600)) return res.status(400).json({ success: false, error: 'Seconds must be 0 to 3600.' });
          await pool.query('INSERT INTO creator_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', [key, String(v)]);
        }
      }
      await sweep();
      const c = await lk();
      const rooms = await pool.query(`SELECT r.id, r.title, r.privacy, r.seats, r.created_at, r.owner_email, u.first_name, u.last_name,
          (SELECT COUNT(*) FROM party_members m WHERE m.room_id = r.id) AS people,
          (SELECT COUNT(*) FROM party_reports p WHERE p.room_id = r.id AND p.handled = FALSE) AS reports
        FROM party_rooms r LEFT JOIN users u ON LOWER(u.email) = r.owner_email WHERE r.status = 'open' ORDER BY reports DESC, people DESC LIMIT 200`);
      const reports = await pool.query(`SELECT p.room_id, p.reason, p.created_at, p.reporter_email, r.title, r.status, r.owner_email, p.board_by,
          CASE WHEN p.board_image IS NOT NULL THEN 'data:image/jpeg;base64,' || replace(encode(p.board_image, 'base64'), E'\\n', '') END AS board_pic FROM party_reports p
        LEFT JOIN party_rooms r ON r.id = p.room_id WHERE p.handled = FALSE ORDER BY p.id DESC LIMIT 100`);
      res.json({ success: true, isSuperAdmin: a.isSuperAdmin, ready: lkReady(c),
        settings: { url: c.url, key: c.key, secretSet: !!c.secret },
        rooms: rooms.rows, reports: reports.rows,
        fx: (await pool.query('SELECT * FROM party_fx ORDER BY kind, sort, id')).rows, gaps: await fxGaps(), anims: { action: ACTION_ANIMS, emote: EMOTE_ANIMS },
        banChoices: await banChoices(),
        bans: (await pool.query(`SELECT g.user_email AS target, g.until, g.reason, g.by_email AS by_admin, g.created_at, u.first_name, u.last_name, u.profile_pic
          FROM party_global_bans g LEFT JOIN users u ON LOWER(u.email) = g.user_email WHERE g.until IS NULL OR g.until > NOW() ORDER BY g.created_at DESC LIMIT 200`)).rows,
        ownerBans: (await pool.query(`SELECT ob.owner_email AS owner, ob.user_email AS target, ob.until, ob.reason, ob.created_at FROM party_owner_bans ob
          WHERE ob.until IS NULL OR ob.until > NOW() ORDER BY ob.created_at DESC LIMIT 100`)).rows,
        followCounts: (await pool.query(`SELECT pf.owner_email AS owner, COUNT(*)::int AS n FROM party_follows pf GROUP BY pf.owner_email ORDER BY n DESC LIMIT 100`)).rows });
    } catch (err) { console.error('[party] admin:', err.message); res.status(500).json({ success: false, error: 'Could not load.' }); }
  });

  // 💬 a room card ("PARTY_ROOM:<id>:<title>") sent in a chat by the owner / a helper of a PRIVATE room lets the people who got it in
  async function chatGrant(sender, receivers, text) {
    try {
      const m = /^PARTY_ROOM:(\d{1,10}):/.exec(String(text || ''));
      if (!m) return;
      await ensure();
      const room = await managerOf(parseInt(m[1], 10), sender);
      if (!room || room.privacy !== 'private') { console.log('[party] card: no grant (room', m[1], room ? room.privacy : 'not open / sender is not its owner or helper', ')'); return; }
      const n = await allow(room.id, (receivers || []).filter((x) => norm(x) !== norm(sender)), 'chat', norm(sender));
      console.log('[party] card: room', room.id, 'let in', n, 'of', (receivers || []).length);
    } catch (e) { console.error('[party] chat grant:', e.message); }
  }

  return { closeRoom, chatGrant };
};
