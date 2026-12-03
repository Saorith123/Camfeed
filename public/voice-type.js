// 🎙️ Speak → Khmer text on the website: when a writing box is in use (a post, a comment, a chat message), a small 🎙️ button
// appears at its right. Tap → speak → ✓: the voice goes to CamFeed, comes back as Khmer text and is put where the cursor is.
// The person checks the text before sending. Shown only to the people CamFeed turned it on for (Admin › App features).
(function () {
  'use strict';
  var BOXES = /^(postContent|commentSheetInput|modalPostCommentInput-\d+|commentInput-\d+|messageTextInput|editPostContentTextarea|chatIn)$/;
  var km = function () { try { return (localStorage.getItem('camfeed_lang') || 'km') !== 'en'; } catch (e) { return true; } };
  var T = function (k, e) { return km() ? k : e; };
  var allowed = null, maxSec = 60, target = null, hideT = null;

  var css = '.cfv-btn{position:fixed;z-index:2147483000;width:34px;height:34px;border-radius:50%;border:none;background:#1877f2;color:#fff;font-size:17px;box-shadow:0 2px 8px rgba(0,0,0,.25);cursor:pointer;display:none;align-items:center;justify-content:center;padding:0}'
    + '.cfv-veil{position:fixed;inset:0;z-index:2147483001;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center}'
    + '.cfv-sheet{background:#fff;color:#1c1e21;width:100%;max-width:480px;border-radius:18px 18px 0 0;padding:18px 18px calc(18px + env(safe-area-inset-bottom,0px));text-align:center;font-family:inherit}'
    + '.cfv-bars{display:flex;gap:3px;align-items:center;justify-content:center;height:46px;margin:12px 0}.cfv-bars i{width:4px;border-radius:2px;background:#1877f2;height:6px;transition:height .08s}'
    + '.cfv-row{display:flex;gap:10px;justify-content:center;margin-top:10px}.cfv-row button{border:none;border-radius:22px;padding:10px 20px;font-weight:700;font-size:15px;cursor:pointer}'
    + '.cfv-ok{background:#1877f2;color:#fff}.cfv-no{background:#e4e6eb;color:#050505}.cfv-sub{color:#65676b;font-size:13px;margin-top:4px}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'cfv-btn'; btn.textContent = '🎙️'; btn.setAttribute('aria-label', 'voice');
  btn.addEventListener('mousedown', function (e) { e.preventDefault(); });            // keep the box focused
  btn.addEventListener('click', function () { if (target) record(target); });
  document.addEventListener('DOMContentLoaded', function () { document.body.appendChild(btn); });
  if (document.body) document.body.appendChild(btn);

  function check() {
    if (allowed !== null) return Promise.resolve(allowed);
    return fetch('/api/speech/km', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (d) { allowed = !!(d && d.on); maxSec = (d && d.maxSec) || 60; return allowed; }).catch(function () { allowed = false; return false; });
  }
  function place() {
    if (!target) return;
    var r = target.getBoundingClientRect();
    if (!r.width) { btn.style.display = 'none'; return; }
    btn.style.left = Math.max(4, r.right - 40) + 'px';
    btn.style.top = Math.max(4, r.top + Math.min(r.height, 44) / 2 - 17) + 'px';
    btn.style.display = 'flex';
  }
  document.addEventListener('focusin', function (e) {
    var el = e.target;
    if (!el || !el.id || !BOXES.test(el.id) || el.disabled) return;
    clearTimeout(hideT);
    check().then(function (ok) { if (!ok) return; target = el; place(); });
  });
  document.addEventListener('focusout', function () { hideT = setTimeout(function () { if (!document.querySelector('.cfv-veil')) { btn.style.display = 'none'; } }, 250); });
  window.addEventListener('scroll', place, true); window.addEventListener('resize', place);

  function insert(el, text) {
    var v = el.value || '', a = el.selectionStart == null ? v.length : el.selectionStart, b = el.selectionEnd == null ? v.length : el.selectionEnd;
    var before = v.slice(0, a), after = v.slice(b);
    var add = (before && !/\s$/.test(before) ? ' ' : '') + text + (after && !/^\s/.test(after) ? ' ' : '');
    el.value = before + add + after;
    var pos = (before + add).length; try { el.setSelectionRange(pos, pos); } catch (e) {}
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.focus();
  }

  // 16 kHz, one channel, 16-bit WAV (what CamFeed's voice-to-text reads)
  function wav(chunks, inRate) {
    var len = chunks.reduce(function (n, c) { return n + c.length; }, 0), all = new Float32Array(len), o = 0;
    chunks.forEach(function (c) { all.set(c, o); o += c.length; });
    var ratio = inRate / 16000, n = Math.floor(len / ratio), pcm = new Int16Array(n);
    for (var i = 0; i < n; i++) {
      var s0 = Math.floor(i * ratio), s1 = Math.min(len, Math.floor((i + 1) * ratio)), sum = 0;
      for (var j = s0; j < s1; j++) sum += all[j];
      var v = s1 > s0 ? sum / (s1 - s0) : 0; v = Math.max(-1, Math.min(1, v)); pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    var buf = new ArrayBuffer(44 + pcm.length * 2), d = new DataView(buf);
    function str(p, s) { for (var k = 0; k < s.length; k++) d.setUint8(p + k, s.charCodeAt(k)); }
    str(0, 'RIFF'); d.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE'); str(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
    d.setUint32(24, 16000, true); d.setUint32(28, 32000, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); str(36, 'data'); d.setUint32(40, pcm.length * 2, true);
    new Int16Array(buf, 44).set(pcm);
    var bytes = new Uint8Array(buf), bin = '';
    for (var q = 0; q < bytes.length; q += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(q, q + 0x8000));
    return btoa(bin);
  }

  // (367) it writes AS YOU SPEAK: the voice is cut into small pieces where you pause (or every 7 s), each piece goes to CamFeed
  // in turn with the text written so far, and the words appear in the sheet while you go on speaking. ✓ puts it all in the box.
  function record(el) {
    var veil = document.createElement('div'); veil.className = 'cfv-veil';
    var sh = document.createElement('div'); sh.className = 'cfv-sheet'; veil.appendChild(sh);
    var title = document.createElement('div'); title.style.cssText = 'font-weight:800;font-size:17px'; title.textContent = T('🎙️ និយាយបណ្ដើរ យើងសរសេរបណ្ដើរ', '🎙️ Speak — we write as you go');
    var live = document.createElement('div'); live.style.cssText = 'min-height:56px;max-height:30vh;overflow:auto;text-align:left;font-size:17px;line-height:1.6;margin:12px 2px 0;color:#1c1e21;white-space:pre-wrap';
    var ph = T('ចាប់ផ្ដើមនិយាយ…', 'Start speaking…'); live.textContent = ph; live.style.color = '#8a8d91';
    var bars = document.createElement('div'); bars.className = 'cfv-bars'; for (var i = 0; i < 24; i++) bars.appendChild(document.createElement('i'));
    var sub = document.createElement('div'); sub.className = 'cfv-sub'; sub.textContent = T('កំពុងស្ដាប់…', 'Listening…');
    var row = document.createElement('div'); row.className = 'cfv-row';
    var no = document.createElement('button'); no.className = 'cfv-no'; no.textContent = '✕ ' + T('បោះបង់', 'Cancel');
    var ok = document.createElement('button'); ok.className = 'cfv-ok'; ok.textContent = '✓ ' + T('រួចហើយ', 'Done');
    row.appendChild(no); row.appendChild(ok); sh.appendChild(title); sh.appendChild(live); sh.appendChild(bars); sh.appendChild(sub); sh.appendChild(row);
    document.body.appendChild(veil); btn.style.display = 'none';
    var stream = null, ctx = null, proc = null, rate = 48000, t0 = Date.now(), heard = 0, quietSince = 0, done = false, tick = null, closed = false;
    var seg = [], segLen = 0, segVoice = false, text = '', queue = Promise.resolve(), pending = 0, stopMsg = '';
    var sid = 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    function show() { if (text) { live.textContent = text; live.style.color = '#1c1e21'; live.scrollTop = live.scrollHeight; } }
    function stopAudio() { clearInterval(tick); try { proc && proc.disconnect(); } catch (e) {} if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); try { ctx && ctx.close(); } catch (e) {} }
    function close() { if (closed) return; closed = true; done = true; stopAudio(); veil.remove(); }
    no.onclick = close;
    // one piece → CamFeed (in turn, so the words stay in order)
    function cut() {
      if (!segVoice || !seg.length) { seg = []; segLen = 0; segVoice = false; return; }
      var data = wav(seg, rate); seg = []; segLen = 0; segVoice = false; pending++;
      queue = queue.then(function () {
        if (closed || stopMsg) return;
        return fetch('/api/speech/km', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audio: data, sid: sid, prev: text.slice(-300) }) })
          .then(function (r) { return r.json(); }).then(function (d) {
            if (d && d.success) { if (d.text) { text = text ? text + ' ' + d.text : d.text; show(); } }
            else if (d && (d.code === 'limit' || d.code === 'off')) stopMsg = d.code === 'limit' ? T('ថ្ងៃនេះអ្នកប្រើគ្រប់ចំនួនហើយ', 'You used it enough times today') : T('សូមព្យាយាមម្ដងទៀតបន្តិចទៀត', 'Please try again in a moment');
          }).catch(function () {});
      }).then(function () { pending--; if (!closed) sub.textContent = done ? (pending ? T('កំពុងសរសេរ…', 'Writing…') : '') : sub.textContent; });
    }
    function finish() {
      if (done) return; done = true; stopAudio(); cut();
      title.textContent = T('កំពុងសរសេរចុងក្រោយ…', 'Finishing…'); ok.disabled = true; bars.style.opacity = '.3'; sub.textContent = pending ? T('កំពុងសរសេរ…', 'Writing…') : '';
      queue.then(function () {
        if (closed) return; closed = true; veil.remove();
        if (text) insert(el, text);
        else alertMsg(stopMsg || T('ស្ដាប់មិនឮច្បាស់ទេ សូមនិយាយម្ដងទៀត', 'Could not hear it. Please try again'));
      });
    }
    ok.onclick = finish;
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }).then(function (s) {
      if (done) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
      stream = s; ctx = new (window.AudioContext || window.webkitAudioContext)(); rate = ctx.sampleRate;
      var src = ctx.createMediaStreamSource(s); proc = ctx.createScriptProcessor(4096, 1, 1);
      proc.onaudioprocess = function (ev) {
        if (done) return;
        var x = ev.inputBuffer.getChannelData(0); seg.push(new Float32Array(x)); segLen += x.length;
        var sum = 0; for (var k = 0; k < x.length; k += 16) sum += x[k] * x[k]; var lvl = Math.min(1, Math.sqrt(sum / (x.length / 16)) * 6);
        var b = bars.children; for (var m = 0; m < b.length; m++) b[m].style.height = (6 + 38 * lvl * (0.5 + Math.random() * 0.5)) + 'px';
        var now = Date.now();
        if (lvl > 0.12) { heard = now; quietSince = 0; segVoice = true; } else if (heard && !quietSince) quietSince = now;
        var segSec = segLen / rate;
        // a piece ends at a short pause (0.6 s) after at least 1.5 s, or at 7 s
        if ((segSec >= 1.5 && quietSince && now - quietSince >= 600) || segSec >= 7) cut();
        if (stopMsg) finish();
      };
      src.connect(proc); proc.connect(ctx.destination);
      tick = setInterval(function () {
        var sec = Math.floor((Date.now() - t0) / 1000); sub.textContent = T('កំពុងស្ដាប់… ', 'Listening… ') + sec + ' / ' + maxSec;
        if (sec >= maxSec || (quietSince && Date.now() - quietSince > 3000)) finish();   // stops by itself after 3 s of quiet
      }, 250);
    }).catch(function () { close(); alertMsg(T('សូមអនុញ្ញាតមីក្រូហ្វូនក្នុង browser', 'Please allow the microphone in your browser')); });
  }
  function alertMsg(s) {
    var t = document.createElement('div'); t.textContent = s;
    t.style.cssText = 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:rgba(17,17,17,.92);color:#fff;padding:10px 16px;border-radius:20px;font-size:14px;z-index:2147483002;max-width:90vw;text-align:center';
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 3000);
  }
})();
