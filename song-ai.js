// 🤖🎵 (395) The AI listens to the sounds of videos and marks the real songs, so they show in the 🎉 Party Room music list
// ("ចម្រៀង / Music"). Talk, film scenes and noise stay out. A few sounds at a time, in the background:
//   ffmpeg cuts ~30 s of the sound (small, mono) → Gemini hears it → "SONG" / "TALK" / "OTHER".
// CamFeed (Admin › Sounds › 🎵 Song) always has the last word: the AI never changes a sound an Admin chose.
// Admin › Features › aiSongs turns it off. Needs GEMINI_API_KEY (the same key as the post keywords).
'use strict';

const fs = require('fs'), os = require('os'), path = require('path');
const { execFile } = require('child_process');

module.exports = function songAi({ pool, appConfig }) {
  let busy = false, ready = null, lastError = '';
  const ensure = () => ready || (ready = pool.query('ALTER TABLE sounds ADD COLUMN IF NOT EXISTS is_song BOOLEAN NOT NULL DEFAULT FALSE')
    .then(() => pool.query('ALTER TABLE sounds ADD COLUMN IF NOT EXISTS song_ai TEXT'))      // what the AI heard: song / talk / other / fail
    .then(() => pool.query('ALTER TABLE sounds ADD COLUMN IF NOT EXISTS song_by TEXT'))      // who decided is_song: 'admin' / 'ai'
    .catch((e) => { ready = null; throw e; }));
  const on = () => { try { return appConfig.cfg().features.aiSongs !== false; } catch (e) { return true; } };
  let bin = 'ffmpeg'; try { bin = require('ffmpeg-static') || 'ffmpeg'; } catch (e) {}

  // ~30 s from second 3, mono 16 kHz, small (about 120 KB)
  function cut(url) {
    const out = path.join(os.tmpdir(), 'camfeed-song-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7) + '.m4a');
    return new Promise((ok) => execFile(bin, ['-y', '-ss', '3', '-t', '30', '-i', url, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'aac', '-b:a', '32k', out],
      { timeout: 90000, maxBuffer: 1024 * 1024 * 4 }, (e) => {
        if (e || !fs.existsSync(out)) { try { fs.unlinkSync(out); } catch (x) {} return ok(null); }
        const b = fs.readFileSync(out); try { fs.unlinkSync(out); } catch (x) {}
        ok(b.length > 2000 ? b : null);
      }));
  }

  async function hear(buf) {
    const key = process.env.GEMINI_API_KEY; if (!key) { lastError = 'GEMINI_API_KEY is missing'; return null; }
    const { generate } = require('./gemini');
    const body = { contents: [{ role: 'user', parts: [
      { text: 'Listen to this audio clip from a social media video. Answer with ONE word only:\n' +
              'SONG = mostly music: a song with singing, or instrumental music.\n' +
              'TALK = mostly people talking (speech, a film or drama scene, a vlog, news, comedy).\n' +
              'OTHER = mostly noise, silence or nature sounds.' },
      { inline_data: { mime_type: 'audio/mp4', data: buf.toString('base64') } },
    ] }], generationConfig: { temperature: 0, maxOutputTokens: 256 } };   // room for models that think first
    const r = await generate(key, body, null, { background: true });
    if (!r.ok) { lastError = 'Gemini ' + r.status + ' ' + String((r.data && r.data.error && r.data.error.message) || '').slice(0, 120); return null; }
    const c = ((r.data && r.data.candidates) || [])[0];
    const t = String(((c && c.content && c.content.parts) || []).map((p) => p.text || '').join(' ')).toUpperCase();
    return /SONG/.test(t) ? 'song' : /TALK/.test(t) ? 'talk' : /OTHER/.test(t) ? 'other' : 'fail';   // an unclear answer: not asked again
  }

  async function tick() {
    if (busy || !on() || !process.env.GEMINI_API_KEY) return;
    busy = true;
    try {
      await ensure();
      // the sounds people can find (used / saved), newest first; each one is heard once
      const rows = (await pool.query(`SELECT s.id, s.audio_url FROM sounds s
        WHERE s.post_id IS NOT NULL AND s.active = TRUE AND s.song_ai IS NULL AND s.audio_url IS NOT NULL
          AND (s.uses > 0 OR EXISTS (SELECT 1 FROM saved_sounds x WHERE x.sound_id = s.id) OR s.created_at > NOW() - INTERVAL '3 days')
        ORDER BY s.id DESC LIMIT 4`)).rows;
      for (const s of rows) {
        const buf = await cut(s.audio_url);
        const what = buf ? await hear(buf) : 'fail';
        if (!what) break;                                   // Gemini busy / no key: try again later (nothing is written)
        await pool.query('UPDATE sounds SET song_ai = $2 WHERE id = $1', [s.id, what]);
        // a song → 🎵 on (unless an Admin decided this sound himself)
        if (what === 'song') await pool.query("UPDATE sounds SET is_song = TRUE, song_by = 'ai' WHERE id = $1 AND COALESCE(song_by, '') <> 'admin'", [s.id]);
        console.log('[song-ai] sound', s.id, '→', what);
      }
    } catch (e) { lastError = e.message; console.error('[song-ai]', e.message); }
    finally { busy = false; }
  }
  const t = setInterval(tick, 2 * 60 * 1000); if (t.unref) t.unref();
  setTimeout(tick, 60 * 1000);
  return { tick, status: () => ({ on: on(), key: !!process.env.GEMINI_API_KEY, lastError }) };
};
