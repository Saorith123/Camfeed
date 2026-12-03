// 🎙️ Speak → Khmer text: the phone / website records a short voice (WAV, 16 kHz, one channel), Gemini writes it as Khmer text, and
// the text is put into the box where the person writes (a post, a comment, a chat message). The person checks it before sending.
// The voice is only turned into text here: it is never kept (not in the database, not in storage).
// Admin › 🧩 App features: speech.who = off / team (Admins + the e-mails in speech.team, for testing first) / all,
// speech.perDay (uses a day per person), speech.maxSec (longest voice), speech.words (CamFeed's own words, so they are written right).
'use strict';

module.exports = function installSpeech({ app, pool, appCfg, superAdmins }) {
  const norm = (e) => String(e || '').trim().toLowerCase();
  let ready = null;
  const ensure = () => ready || (ready = pool.query(`CREATE TABLE IF NOT EXISTS speech_use (user_email TEXT NOT NULL, day DATE NOT NULL, n INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_email, day))`).catch((e) => { ready = null; throw e; }));
  const DEF = { who: 'team', team: [], perDay: 30, maxSec: 60, words: ['CamFeed', 'Party Room', 'Story', 'Live', 'iPhone', 'Samsung', 'Facebook', 'TikTok', 'Telegram', 'ABA', 'ACLEDA', 'Wing'] };
  const cfg = () => Object.assign({}, DEF, ((appCfg.cfg() || {}).speech) || {});
  const KH_DAY = "(NOW() AT TIME ZONE 'Asia/Phnom_Penh')::date";
  // (367) "speak and it writes as you go": the phone sends the voice in small pieces (cut where the person pauses) with one
  // session id — the whole session counts as ONE use of the day, and the text written so far is given as context
  const sessions = new Map();   // sid → { e, at, n }
  setInterval(() => { const t = Date.now(); for (const [k, v] of sessions) if (t - v.at > 15 * 60 * 1000) sessions.delete(k); }, 60 * 1000).unref();

  async function allowed(email) {
    const c = cfg();
    if (c.who === 'all') return true;
    if (c.who !== 'team') return false;
    const e = norm(email);
    if ((superAdmins || []).map(norm).includes(e) || (c.team || []).map(norm).includes(e)) return true;
    const r = await pool.query("SELECT 1 FROM users WHERE LOWER(email) = $1 AND role IN ('admin', 'super_admin')", [e]).catch(() => ({ rows: [] }));
    return r.rows.length > 0;
  }

  // may I use it (the 🎙️ button is shown only then), and how long may I speak
  app.get('/api/speech/km', async (req, res) => {
    const e = norm(req.authEmail); if (!e) return res.status(401).json({ success: false });
    try { const c = cfg(); res.json({ success: true, on: await allowed(e), maxSec: c.maxSec }); }
    catch (err) { res.json({ success: true, on: false }); }
  });

  app.post('/api/speech/km', async (req, res) => {
    const e = norm(req.authEmail); if (!e) return res.status(401).json({ success: false });
    try {
      await ensure();
      const c = cfg();
      if (!(await allowed(e))) return res.status(403).json({ success: false, code: 'off', message: 'off', error: 'Voice typing is not on for you yet.' });
      const key = process.env.GEMINI_API_KEY;
      if (!key) return res.status(503).json({ success: false, code: 'nokey', message: 'nokey', error: 'Voice typing is not ready.' });
      const raw = String((req.body || {}).audio || '').replace(/^data:audio\/[a-z0-9.+-]+;base64,/i, '');
      if (!/^[A-Za-z0-9+/=]+$/.test(raw)) return res.status(400).json({ success: false, code: 'bad', message: 'bad', error: 'Bad sound.' });
      const buf = Buffer.from(raw, 'base64');
      // a WAV file: "RIFF....WAVE"; 16 kHz × 16 bit × 1 channel = 32 000 bytes a second
      if (buf.length < 3200 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return res.status(400).json({ success: false, code: 'bad', message: 'bad', error: 'Bad sound.' });
      const rate = buf.readUInt32LE(28) || 32000;                       // bytes a second (from the WAV header)
      if (buf.length / rate > c.maxSec + 3) return res.status(413).json({ success: false, code: 'long', message: 'long', max: c.maxSec, error: 'The voice is too long.' });
      const sid = /^[A-Za-z0-9_-]{8,40}$/.test(String((req.body || {}).sid || '')) ? String(req.body.sid) : '';
      const prev = String((req.body || {}).prev || '').replace(/[\u0000-\u001f]/g, ' ').slice(-300);
      const ss = sid ? sessions.get(sid) : null;
      if (ss && ss.e !== e) return res.status(400).json({ success: false, code: 'bad', message: 'bad', error: 'Bad sound.' });
      if (ss && ss.n >= 60) return res.status(413).json({ success: false, code: 'long', message: 'long', max: c.maxSec, error: 'The voice is too long.' });
      // the day's uses (counted before asking Gemini, so many taps at once can not go over) — a piece of a session already counted is free
      const u = ss ? { rows: [{ n: 0 }] } : await pool.query(`INSERT INTO speech_use (user_email, day, n) VALUES ($1, ${KH_DAY}, 1)
                                  ON CONFLICT (user_email, day) DO UPDATE SET n = speech_use.n + 1 RETURNING n`, [e]);
      if (sid) { if (ss) { ss.n++; ss.at = Date.now(); } else sessions.set(sid, { e, at: Date.now(), n: 1 }); }
      if (u.rows[0].n > c.perDay) return res.status(429).json({ success: false, code: 'limit', message: 'limit', max: c.perDay, error: 'You used voice typing many times today.' });
      const words = (c.words || []).slice(0, 200).join(', ');
      const prompt = [
        'Write down exactly what is said in this recording, as text, in the language that is spoken (usually Khmer).',
        'Rules:',
        '- Khmer speech is written in Khmer script. Do not translate anything. Do not add, explain or summarise.',
        '- Write every number with the digits 0-9 (never Khmer digits ០-៩).',
        '- English words, brand names and app names that are said in English stay in English letters.',
        '- Put "។" at the end of a Khmer sentence and "?" after a question. No other decoration.',
        '- If a part can not be heard clearly, leave it out instead of guessing.',
        words ? '- These words may be said; write them exactly like this: ' + words + '.' : '',
        prev ? '- This recording continues a longer speech. What was already written before it (for context only — do NOT write it again): "' + prev.replace(/"/g, "'") + '". Write only what is said in THIS recording; it may start or end in the middle of a sentence (then no "។" at its end).' : '',
        'Answer only with JSON: {"text": "..."} (an empty text when nothing is said).',
      ].filter(Boolean).join('\n');
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 45000);
      let out = null;
      try {
        out = await require('./gemini').generate(key, {
          contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: 'audio/wav', data: raw } }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0 },
        }, ctl.signal);
      } finally { clearTimeout(tm); }
      if (!out || !out.ok) {
        if (!ss && sid) sessions.delete(sid);
        if (!ss) await pool.query(`UPDATE speech_use SET n = GREATEST(0, n - 1) WHERE user_email = $1 AND day = ${KH_DAY}`, [e]).catch(() => {});   // not counted when Google failed
        return res.status(503).json({ success: false, code: 'busy', message: 'busy', error: 'Please try again in a moment.' });
      }
      const txt = (((((out.data || {}).candidates || [])[0] || {}).content || {}).parts || []).map((p) => p.text || '').join('');
      let text = '';
      try { text = String((JSON.parse(txt) || {}).text || ''); } catch (x) { text = txt.replace(/^\s*\{?\s*"?text"?\s*:\s*"?|"?\s*\}?\s*$/g, ''); }
      text = text.replace(/[០-៩]/g, (d) => String(d.charCodeAt(0) - 0x17E0)).replace(/\s+/g, ' ').trim().slice(0, 4000);
      if (!text) return res.json({ success: true, text: '', empty: true });
      res.json({ success: true, text, left: ss ? undefined : Math.max(0, c.perDay - u.rows[0].n) });
    } catch (err) {
      console.error('[speech]', err.message);
      res.status(500).json({ success: false, code: 'busy', message: 'busy', error: 'Please try again in a moment.' });
    }
  });
};
