// 🧪 Google Play closed test: who really uses the Android app, and since when.
//   Google needs 12 testers opted in for 14 days in a row, but it does not show the day each one joined.
//   Here: every signed-in call from the Android app marks "this person used the app today" (once a day, cheap),
//   and the Admin pastes the testers' Gmail list from Play Console → each line shows: account found?, first day
//   in the app, last day, days used in the last 14, and the day they reach 14 days.
//   (It is our own picture of app use — Google's opt-in list is still the one that counts.)
module.exports = function installPlaytest({ app, pool, adminGate, audit }) {
  const norm = (e) => String(e || '').trim().toLowerCase();
  let ready = null;
  const ensure = () => ready || (ready = (async () => {
    await pool.query(`CREATE TABLE IF NOT EXISTS app_days (email VARCHAR(255) NOT NULL, day DATE NOT NULL, platform VARCHAR(8) NOT NULL DEFAULT 'android',
      build INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (email, day, platform))`);
    await pool.query('CREATE INDEX IF NOT EXISTS app_days_day_idx ON app_days (day)');
    await pool.query(`CREATE TABLE IF NOT EXISTS play_testers (email VARCHAR(255) PRIMARY KEY, note VARCHAR(120) DEFAULT '', added_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    // the Play Gmail is often not the CamFeed login (many sign in with a phone number): the tester's CamFeed account, linked by hand
    await pool.query('ALTER TABLE play_testers ADD COLUMN IF NOT EXISTS linked VARCHAR(255)');
    await pool.query("ALTER TABLE play_testers ADD COLUMN IF NOT EXISTS link_key VARCHAR(40) DEFAULT ''");
  })().catch((e) => { ready = null; throw e; }));
  setTimeout(() => ensure().catch((e) => console.error('[playtest] setup:', e.message)), 9000);

  // once a day per person and phone kind (kept in memory, so most calls cost nothing)
  const seen = new Map();
  const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);   // Cambodia
  app.use('/api', (req, res, next) => {
    try {
      const who = norm(req.authEmail), plat = String(req.headers['x-camfeed-app'] || '').toLowerCase();
      if (who && (plat === 'android' || plat === 'ios')) {
        const d = today(), key = who + '|' + plat, build = parseInt(req.headers['x-camfeed-build'], 10) || 0;
        const was = seen.get(key);
        if (!was || was.d !== d || (build && build > was.b)) {
          seen.set(key, { d, b: build });
          if (seen.size > 50000) seen.clear();
          ensure().then(() => pool.query(`INSERT INTO app_days (email, day, platform, build) VALUES ($1, $2, $3, $4)
            ON CONFLICT (email, day, platform) DO UPDATE SET build = GREATEST(app_days.build, EXCLUDED.build)`, [who, d, plat, build])).catch(() => {});
        }
      }
    } catch (e) { /* never in the way */ }
    next();
  });
  // keep 120 days
  setInterval(() => { pool.query("DELETE FROM app_days WHERE day < CURRENT_DATE - 120").catch(() => {}); }, 24 * 3600e3);

  app.post('/api/admin/playtest', async (req, res) => {
    try {
      const a = await adminGate(req, res); if (!a) return;
      await ensure();
      const b = req.body || {};
      if (b.action === 'save') {                                   // the Gmail list from Play Console — one per line, optionally "gmail  ID-15 / phone / CamFeed e-mail"
        const rows = [];
        for (const line of String(b.emails || '').split(/\n/)) {
          const parts = line.trim().split(/[\s,;]+/).filter(Boolean); if (!parts.length) continue;
          const g = norm(parts[0]); if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(g) || rows.find((r) => r.g === g)) continue;
          rows.push({ g, key: String(parts[1] || '').slice(0, 40) });
        }
        const list = rows.slice(0, 200).map((r) => r.g);
        await pool.query('DELETE FROM play_testers WHERE NOT (email = ANY($1::text[]))', [list]);
        for (const r of rows.slice(0, 200)) {
          let linked = null;
          const k = r.key, digits = k.replace(/\D/g, '');
          if (/^\d{15}$/.test(k)) linked = ((await pool.query('SELECT LOWER(email) AS e FROM users WHERE public_id = $1', [k])).rows[0] || {}).e || null;
          else if (/@/.test(k)) linked = ((await pool.query('SELECT LOWER(email) AS e FROM users WHERE LOWER(email) = LOWER($1)', [k])).rows[0] || {}).e || null;
          else if (digits.length >= 8) linked = ((await pool.query("SELECT LOWER(email) AS e FROM users WHERE RIGHT(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 8) = $1 OR RIGHT(regexp_replace(email, '\\D', '', 'g'), 8) = $1 LIMIT 1", [digits.slice(-8)])).rows[0] || {}).e || null;
          await pool.query('INSERT INTO play_testers (email, linked, link_key) VALUES ($1, $2, $3) ON CONFLICT (email) DO UPDATE SET linked = EXCLUDED.linked, link_key = EXCLUDED.link_key', [r.g, linked, k]);
        }
        if (audit) audit(a.adminEmail, 'playtest_list', '', list.length + ' testers');
      }
      const testers = (await pool.query('SELECT email, added_at, linked, link_key FROM play_testers ORDER BY added_at, email')).rows;
      testers.forEach((t) => { t.acc = t.linked || t.email; });   // the CamFeed account to look at
      const emails = testers.map((t) => t.acc);
      const users = (await pool.query('SELECT LOWER(email) AS e, first_name, last_name FROM users WHERE LOWER(email) = ANY($1::text[])', [emails])).rows;
      const days = (await pool.query(`SELECT email, MIN(day) AS first_day, MAX(day) AS last_day, MAX(build) AS build,
          COUNT(DISTINCT day) FILTER (WHERE day > CURRENT_DATE - 14) AS d14, COUNT(DISTINCT day) AS all_days
        FROM app_days WHERE platform = 'android' AND email = ANY($1::text[]) GROUP BY email`, [emails])).rows;
      const td = today();
      const out = testers.map((t) => {
        const u = users.find((x) => x.e === t.acc), d = days.find((x) => x.email === t.acc);
        const first = d ? String(d.first_day instanceof Date ? d.first_day.toISOString() : d.first_day).slice(0, 10) : null;
        const ready = first ? new Date(new Date(first + 'T00:00:00Z').getTime() + 14 * 864e5).toISOString().slice(0, 10) : null;
        return { email: t.email, link_key: t.link_key || '', linked: !!t.linked, added_at: t.added_at, account: !!u, name: u ? ((u.first_name || '') + ' ' + (u.last_name || '')).trim() : '',
          first_day: first, last_day: d ? String(d.last_day instanceof Date ? d.last_day.toISOString() : d.last_day).slice(0, 10) : null,
          build: d ? d.build : 0, d14: d ? Number(d.d14) : 0, all_days: d ? Number(d.all_days) : 0, ready_day: ready, ready: !!(ready && ready <= td) };
      });
      // everyone who used the Android app lately (to find testers who are not on the list yet)
      const recent = (await pool.query(`SELECT d.email, MIN(d.day) AS first_day, MAX(d.day) AS last_day, MAX(d.build) AS build, COUNT(DISTINCT d.day) AS n,
          MAX(u.public_id) AS pid, MAX(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, ''))) AS name
        FROM app_days d LEFT JOIN users u ON LOWER(u.email) = d.email WHERE d.platform = 'android' AND d.day > CURRENT_DATE - 30 GROUP BY d.email ORDER BY MIN(d.day) LIMIT 300`)).rows;
      res.json({ success: true, today: td, testers: out, ready: out.filter((x) => x.ready).length, androidUsers30: recent.length,
        recent: recent.map((r) => ({ email: r.email, first_day: String(r.first_day instanceof Date ? r.first_day.toISOString() : r.first_day).slice(0, 10), last_day: String(r.last_day instanceof Date ? r.last_day.toISOString() : r.last_day).slice(0, 10), build: r.build, n: Number(r.n), listed: emails.includes(r.email), pid: r.pid || '', name: r.name || '' })) });
    } catch (e) { console.error('[playtest]', e.message); if (!res.headersSent) res.status(500).json({ success: false, error: 'Failed' }); }
  });
  return { ensure };
};
