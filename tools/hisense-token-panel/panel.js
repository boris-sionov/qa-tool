(function () {
  try {
    if (window.__tkpanel_on) return;   // never run twice in the same page
    window.__tkpanel_on = true;
    var chan = '';                 // channel id of the last playlist request (any channel)
    var KEY = '__tkpanel_v1';
    var MAXLOG = 14, STALL_MS = 8000;

    var st = null;
    try { st = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
    if (!st || !st.log) st = { log: [], last: null };
    function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} }

    function p2(n) { return (n < 10 ? '0' : '') + n; }
    function hms(ms) { var d = new Date(ms); return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()); }
    function dhms(ms) { var d = new Date(ms); return p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + ' ' + hms(ms); }
    function dur(ms) { var s = Math.round(Math.abs(ms) / 1000); if (s < 60) return s + 's'; var m = Math.floor(s / 60); if (m < 60) return m + 'm' + p2(s % 60) + 's'; return Math.floor(m / 60) + 'h' + p2(m % 60) + 'm'; }
    function tail(t) { return t ? '...' + t.slice(-8) : '-'; }
    function onChannel() { return true; }   // the Hisense panel is always on screen, whatever the page
    function decode(tok) {
      try {
        var b = tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        while (b.length % 4) b += '=';
        return JSON.parse(atob(b));
      } catch (e) { return null; }
    }
    function clock(ms) {                  // 11:59:42, with a leading - once it is negative
      var neg = ms < 0, s = Math.floor(Math.abs(ms) / 1000);
      return (neg ? '-' : '') + p2(Math.floor(s / 3600)) + ':' + p2(Math.floor(s / 60) % 60) + ':' + p2(s % 60);
    }
    function countdown(tok, now, label) {   // big live line under a token
      var p = decode(tok); if (!p || !p.exp) return;
      var left = p.exp * 1000 - now;
      line(label + (left > 0 ? 'EXPIRES IN  ' : 'EXPIRED  ') + clock(left) + '   (exp ' + dhms(p.exp * 1000) + ')',
        { fontSize: '40px', fontWeight: 'bold', lineHeight: '1.2', color: left <= 0 ? '#FF6B6B' : left < 600000 ? '#FFB347' : '#4ADE80', margin: '2px 0' });
    }
    function expInfo(tok, now) {          // "expires in 3h10m" / "EXPIRED 2h ago"
      var p = decode(tok); if (!p || !p.exp) return { txt: 'exp unknown', expired: false };
      var left = p.exp * 1000 - now;
      return { txt: 'exp ' + dhms(p.exp * 1000) + (left > 0 ? ' (in ' + dur(left) + ')' : ' (EXPIRED ' + dur(left) + ' ago)'), expired: left <= 0 };
    }
    var ensureLoop = function () {};
    function log(m, bad) {
      st.log.unshift({ t: Date.now(), m: m, bad: !!bad });
      if (st.log.length > MAXLOG) st.log.length = MAXLOG;
      save(); render(); ensureLoop();
    }

    var cur = { tok: null, p: null, since: 0, expLogged: false, n: 0, e: 0 };
    var pending = null;
    var online = navigator.onLine !== false, onlineSince = Date.now();
    var segs = 0, errs = 0, lastReq = 0, stallLogged = false, compact = false;
    var saved = st.last ? { tok: st.last.tok, at: st.last.at } : null;   // token kept from before this app start
    var startAt = Date.now(), verdict12 = null, lastErr = '';
    window.addEventListener('error', function (e) { lastErr = String(e && e.message); });
    // Diagnostics for a TV where the page does not start: recent failed requests and errors.
    var diag = [];
    function note(m) { diag.push(hms(Date.now()) + ' ' + m); if (diag.length > 7) diag.shift(); }
    function clean(u) { return String(u).replace(/\/live(dash|hls)\/[^\/]+\/[^\/]+\//, '/live$1/<x>/<jwt>/').slice(0, 100); }
    window.addEventListener('unhandledrejection', function (e) { var r = e && e.reason; note('reject: ' + String(r && (r.message || r.code || r)).slice(0, 110)); });
    try { var xo = XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open = function (m, u) { var x = this, url = clean(u), raw = u; x.addEventListener('loadend', function () { if (x.status === 0 || x.status >= 400) note('XHR ' + x.status + ' ' + url); else if (/\/videos\/playlist/.test(String(raw))) { try { fromPlaylist(raw, (x.responseType === '' || x.responseType === 'text') ? x.responseText : JSON.stringify(x.response)); } catch (e) {} } }); return xo.apply(this, arguments); }; } catch (e) {}
    try { var fo = window.fetch; if (fo) window.fetch = function (u) { var url = clean(u && u.url || u); var raw = u && u.url || u; return fo.apply(this, arguments).then(function (r) { if (!r.ok) note('fetch ' + r.status + ' ' + url); else if (/\/videos\/playlist/.test(String(raw))) { try { r.clone().text().then(function (t) { fromPlaylist(raw, t); }); } catch (e) {} } return r; }, function (e) { note('fetch FAIL ' + url + ' ' + (e && e.message)); throw e; }); }; } catch (e) {}

    var PL = /\/live(?:dash|hls)\/[^\/"\\]+\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\//;
    function fromPlaylist(u, text) {
      try {
        if (!/\/videos\/playlist/.test(String(u))) return;
        var c = /products\/(\d+)\//.exec(String(u)); var m = PL.exec(String(text).replace(/\\\//g, '/'));
        if (m) onTok(m[1], 200, c && c[1]);
      } catch (e) {}
    }
    function onTok(tok, status, ch) {
      var now = Date.now();
      if (ch && ch !== chan) { if (chan) log('CHANNEL ' + chan + ' -> ' + ch); chan = ch; }
      segs++; lastReq = now; stallLogged = false; ensureLoop();
      var isErr = (status === 0 || status >= 400);
      if (isErr) errs++;
      if (pending && pending.onAt) {
        var same = tok === pending.before;
        log('NETWORK SWITCH: token ' + (same ? 'SAME' : 'CHANGED') + ' (' + tail(pending.before) + ' -> ' + tail(tok) + ')', !same);
        pending = null;
      }
      if (tok === cur.tok) { cur.n++; if (isErr) { cur.e++; cur.errAt = now; cur.errSt = status; } return; }
      var p = decode(tok), prev = st.last;
      var first = cur.tok === null;
      cur = { tok: tok, p: p, since: now, expLogged: false, n: 1, e: isErr ? 1 : 0, errAt: isErr ? now : 0, errSt: isErr ? status : null };
      if (prev && prev.tok === tok) {
        if (first) {
          var e1 = expInfo(tok, now);
          verdict12 = 'SAME token as before (' + tail(tok) + ', ' + e1.txt + ')';
          log((saved && saved.tok === tok ? 'AFTER APP RESTART / RE-ENTRY: ' : 'RE-ENTRY: ') + 'token SAME ' + tail(tok) + ' - ' + e1.txt, e1.expired);
        }
      } else if (prev) {
        var eo = expInfo(prev.tok, now), ipTxt = (p && prev.ip !== p.ip) ? '  ip ' + prev.ip + ' -> ' + p.ip : '';
        verdict12 = 'CHANGED ' + tail(prev.tok) + ' -> ' + tail(tok) + ' (old token ' + eo.txt + ')';
        log('Token CHANGED ' + tail(prev.tok) + ' -> ' + tail(tok) + ipTxt + ' | old token ' + eo.txt, true);
      } else log('First token ' + tail(tok));
      st.last = { tok: tok, ip: p && p.ip, at: now }; save();
    }

    var usePoll = false, seen = 0;
    var T0 = 0; try { T0 = performance.now(); } catch (e) {}
    function scan(es) {
      // requests made before this script started (a late injection replays the buffer) only tell us
      // which token is in use now: report the last one once, not every token the page went through
      var oldTok = null, oldSt;
      for (var i = 0; i < es.length; i++) {
        var m = /\/live(?:dash|hls)\/[^\/]+\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\//.exec(es[i].name);
        if (!m) continue;
        if (T0 && es[i].startTime < T0 - 100) { oldTok = m[1]; oldSt = es[i].responseStatus; segs++; }
        else onTok(m[1], es[i].responseStatus);
      }
      if (oldTok) onTok(oldTok, oldSt);
    }
    try { performance.setResourceTimingBufferSize(20000); } catch (e) {}
    try {
      var po = new PerformanceObserver(function (list) { scan(list.getEntries()); });
      try { po.observe({ type: 'resource', buffered: true }); } catch (e1) { po.observe({ entryTypes: ['resource'] }); }
    } catch (e) { usePoll = true; log('No PerformanceObserver - polling instead'); }

    function goOffline() {
      if (!online) return;
      online = false; onlineSince = Date.now();
      if (!pending) pending = { offAt: Date.now(), before: cur.tok || (st.last && st.last.tok) || null };
      log('DISCONNECT - network is offline' + '', true);
    }
    function goOnline() {
      if (online) return;
      var was = Date.now() - onlineSince;
      online = true; onlineSince = Date.now();
      if (pending) pending.onAt = Date.now();
      log('Network is back after ' + dur(was) + ' - waiting for the first segment');
    }
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    window.addEventListener('hashchange', function () {
      render();
    });
    window.addEventListener('keydown', function (e) { if (e.keyCode === 48) { compact = !compact; render(); } });

    var el = null;
    function line(txt, css) {
      var d = document.createElement('div'); d.textContent = txt;
      if (css) for (var k in css) d.style[k] = css[k];
      el.appendChild(d); return d;
    }
    function render() {
      if (!el) return;
      el.style.display = 'block';
      var z = Math.min(1, (window.innerWidth || 1920) / 1900);   // a laptop window: shrink the panel instead of covering the page
      el.style.zoom = z; el.style.width = Math.min(1800, ((window.innerWidth || 1920) - 40) / z) + 'px';
      var now = Date.now(), p = cur.p;
      el.style.borderColor = online ? '#4ADE80' : '#FF6B6B';
      el.innerHTML = '';
      if (compact) {
        line('TOKEN ' + tail(cur.tok) + (cur.tok && cur.p && cur.p.exp ? '  ' + clock(cur.p.exp * 1000 - Date.now()) + ' left' : '') + '  ip=' + (p ? p.ip : '-') + '  ' + (online ? 'ONLINE' : 'OFFLINE') + '  seg ' + segs + ' err ' + errs + '   (press 0 for the full panel)');
        return;
      }
      line('TOKEN PANEL  ch ' + (chan || '?') + '   ' + dhms(now) + '   app started ' + hms(startAt) + '   (press 0 = small bar)', { color: '#9CC4FF' });
      line('NET: ' + (online ? 'ONLINE' : 'OFFLINE') + ' for ' + dur(now - onlineSince) + '    segments ' + segs + '   errors ' + errs + '   last segment ' + (lastReq ? dur(now - lastReq) + ' ago' : '-'));
      if (cur.tok) {
        var ei = expInfo(cur.tok, now);
        line('CURRENT TOKEN since ' + hms(cur.since) + '   ip=' + (p ? p.ip : '?') + '   iat=' + (p ? dhms(p.iat * 1000) : '?') + '   ' + ei.txt, { color: ei.expired ? '#FF9B9B' : '#FFFFFF', fontWeight: 'bold' });
        countdown(cur.tok, now, '');
        line('segments with this token: ' + cur.n + '   errors: ' + cur.e + (cur.e ? '   last error ' + hms(cur.errAt) + ' status ' + cur.errSt : ''), { fontSize: '18px', color: cur.e ? '#FF9B9B' : '#B8C4D6' });
        line(cur.tok, { fontSize: '26px', lineHeight: '1.2', wordBreak: 'break-all', color: '#FFE45C', margin: '4px 0 6px' });
        if (p) { var c = []; for (var k in p) if (k !== 'exp' && k !== 'iat' && k !== 'ip') c.push(k + '=' + p[k]); line(c.join('   '), { fontSize: '16px', color: '#B8C4D6', wordBreak: 'break-all' }); }
      } else line('CURRENT TOKEN: none seen yet', { fontWeight: 'bold' });
      if (saved && saved.tok && saved.tok !== cur.tok) {
        var es = expInfo(saved.tok, now), sp = decode(saved.tok);
        line('SAVED FROM BEFORE (seen ' + dhms(saved.at) + ')  ip=' + (sp ? sp.ip : '?') + '  ' + es.txt, { color: es.expired ? '#FF9B9B' : '#FFFFFF', fontWeight: 'bold', marginTop: '4px' });
        countdown(saved.tok, now, 'SAVED TOKEN ');
        line(saved.tok, { fontSize: '20px', lineHeight: '1.2', wordBreak: 'break-all', color: '#BFA93F' });
      }
      if (verdict12) line('LAST VERDICT: ' + verdict12, { color: '#FFB347', fontWeight: 'bold', marginTop: '4px' });
      if (pending) line('DISCONNECT ' + (pending.onAt ? 'ended - waiting for the first segment' : 'in progress'), { color: '#FF9B9B' });
      line('------------------------------------------------------------', { color: '#667' });
      line('page: ' + String(location.href).slice(0, 150) + (lastErr ? '   JS error: ' + lastErr : ''), { fontSize: '15px', color: '#9CC4FF', wordBreak: 'break-all' });
      for (var di = 0; di < diag.length; di++) line(diag[di], { fontSize: '15px', color: '#FFB35C' });
      for (var i = 0; i < st.log.length; i++) line((st.log[i].bad ? '! ' : '  ') + dhms(st.log[i].t) + '  ' + st.log[i].m, { color: st.log[i].bad ? '#FF9B9B' : '#FFFFFF', fontSize: '19px' });
    }

    function mount() {
      el = document.createElement('div');
      el.style.cssText = 'position:fixed;left:20px;top:20px;width:1800px;max-height:1040px;overflow:hidden;box-sizing:border-box;padding:12px 18px;background:rgba(0,0,0,.82);color:#fff;font:22px/1.3 monospace;border:4px solid #4ADE80;border-radius:10px;z-index:2147483647;pointer-events:none;direction:ltr;text-align:left;white-space:pre-wrap;display:none';
      document.documentElement.appendChild(el);
      var m = 'App started';
      if (saved && saved.tok) { var e2 = expInfo(saved.tok, Date.now()); m += ' - saved token ' + tail(saved.tok) + ', ' + e2.txt; }
      log(m, saved && saved.tok && expInfo(saved.tok, Date.now()).expired);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();

    var lastTick = 0;
    function tick() {
      var t0 = Date.now();
      if (lastTick && t0 - lastTick > 5000) log('Page was frozen for ' + dur(t0 - lastTick) + ' (TV standby or app in background?)', true);
      lastTick = t0;
      if (navigator.onLine === false) goOffline(); else if (navigator.onLine === true) goOnline();
      var now = Date.now();
      if (lastReq && !stallLogged && now - lastReq > STALL_MS && online) {
        stallLogged = true; log('No segment requests for ' + dur(now - lastReq), true);
      }
      if (cur.tok && cur.p && cur.p.exp && !cur.expLogged && now > cur.p.exp * 1000) {
        cur.expLogged = true; log('TOKEN EXPIRED (' + dhms(cur.p.exp * 1000) + ') and it is still the one in use', true);
      }
      if (usePoll) { var all = performance.getEntriesByType('resource'); if (all.length > seen) { scan(all.slice(seen)); seen = all.length; } }
      render();
    }
    // Several independent clocks: the app may clear or starve timers, so one setInterval is not enough.
    var lastLoop = 0, gen = 0, lastRun = 0;
    function startLoop(g) {
      function loop() {
        if (g !== gen) return;
        var n = Date.now(); lastLoop = n;
        if (n - lastRun >= 1000) { lastRun = n; try { tick(); } catch (e) {} }
        try { requestAnimationFrame(loop); } catch (e) { try { setTimeout(loop, 250); } catch (e2) {} }
      }
      try { requestAnimationFrame(loop); } catch (e) { try { setTimeout(loop, 250); } catch (e2) {} }
    }
    ensureLoop = function () { if (Date.now() - lastLoop > 3000) { gen++; lastLoop = Date.now(); startLoop(gen); } };
    try { setInterval(function () { lastRun = Date.now(); try { tick(); } catch (e) {} }, 1000); } catch (e) {}
    window.addEventListener('load', function () { try { setInterval(function () { try { tick(); } catch (e) {} }, 1000); } catch (e) {} ensureLoop(); });
    ensureLoop();
    // Desktop browser: opening a channel must not switch to full screen (a full-screen page hides this panel).
    // Every fullscreen request the page makes is dropped and logged. A TV app never uses it, so TVs are left alone.
    try {
      if (!/Tizen|Web0S|webOS|VIDAA|Hisense|SmartTV|Android/i.test(navigator.userAgent)) {
        ['requestFullscreen', 'webkitRequestFullscreen', 'mozRequestFullScreen', 'msRequestFullscreen'].forEach(function (n) {
          if (!Element.prototype[n]) return;
          Element.prototype[n] = function () { try { log('Full screen request blocked (' + (this.tagName || '?') + ')'); } catch (e) {} return Promise.resolve(); };
        });
      }
    } catch (e) {}
  } catch (e) { /* never break the app */ }
})();
