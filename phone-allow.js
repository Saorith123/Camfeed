// 📱 (398) Phone numbers CamFeed lets sign up WITHOUT the Telegram check (for people who have no Telegram, or whose code never
// arrives). Admin › Users › 📱 Allowed numbers adds a number; the person then signs up with the "Phone number" tab as usual and
// goes straight to their name + password.
//   Safe by design: a number works for 24 hours only (fixed, not a setting), only once (it closes when the account is made),
//   only to make a NEW account — never to reset a password or to take over an account (those still need Telegram).
'use strict';

const HOURS = 24;

module.exports = function installPhoneAllow({ app, pool, adminGate, audit, normalizePhone, phoneTaken }) {
  let ready = null;
  const ensure = () => ready || (ready = pool.query(`CREATE TABLE IF NOT EXISTS phone_allow (
      phone VARCHAR(20) PRIMARY KEY, added_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), used_at TIMESTAMPTZ, used_email TEXT)`)
    .catch((e) => { ready = null; throw e; }));
  setTimeout(() => ensure().catch((e) => console.error('[phone-allow] setup:', e.message)), 8000);

  // is this (normalized, +855…) number open for a sign-up without Telegram right now?
  async function isAllowed(e164) {
    if (!e164) return false;
    try {
      await ensure();
      const r = await pool.query(`SELECT 1 FROM phone_allow WHERE phone = $1 AND used_at IS NULL AND created_at > NOW() - INTERVAL '${HOURS} hours'`, [e164]);
      return r.rows.length > 0;
    } catch (e) { return false; }
  }
  // the account was made: the number closes (it works once)
  async function markUsed(e164, email) {
    if (!e164) return;
    try { await ensure(); await pool.query('UPDATE phone_allow SET used_at = NOW(), used_email = $2 WHERE phone = $1 AND used_at IS NULL', [e164, String(email || '')]); } catch (e) {}
  }

  app.post('/api/admin/phone-allow', async (req, res) => {
    try {
      const a = await adminGate(req, res); if (!a) return;
      await ensure();
      const b = req.body || {}, act = String(b.action || 'list');
      if (act === 'add') {
        const e164 = normalizePhone(b.phone);
        if (!e164) return res.status(400).json({ success: false, error: 'This phone number is not valid. Write it like 012 345 678 (Cambodia), or start with + and the country code.' });
        if (await phoneTaken(pool, e164)) return res.status(409).json({ success: false, error: 'This phone number already has an account.' });
        await pool.query(`INSERT INTO phone_allow (phone, added_by, created_at, used_at, used_email) VALUES ($1, $2, NOW(), NULL, NULL)
          ON CONFLICT (phone) DO UPDATE SET added_by = $2, created_at = NOW(), used_at = NULL, used_email = NULL`, [e164, a.adminEmail]);
        audit(a.adminEmail, 'phone-allow-add', e164, '');
      } else if (act === 'remove') {
        const e164 = String(b.phone || '').trim();
        await pool.query('DELETE FROM phone_allow WHERE phone = $1', [e164]);
        audit(a.adminEmail, 'phone-allow-remove', e164, '');
      }
      const list = (await pool.query(`SELECT phone, added_by, created_at, used_at,
          (used_at IS NULL AND created_at > NOW() - INTERVAL '${HOURS} hours') AS open,
          GREATEST(0, EXTRACT(EPOCH FROM (created_at + INTERVAL '${HOURS} hours' - NOW())))::int AS secs_left
        FROM phone_allow ORDER BY created_at DESC LIMIT 100`)).rows;
      res.json({ success: true, hours: HOURS, list });
    } catch (e) {
      console.error('[phone-allow]', e.message);
      res.status(500).json({ success: false, error: 'Failed' });
    }
  });

  return { isAllowed, markUsed };
};
