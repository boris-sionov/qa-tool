// Reverse proxy for FreeTV UAT on the Hisense (VIDAA) TV.
// The VIDAA app is a hosted page, so the token panel cannot be packaged into it. This serves the page
// from this Mac instead: every request goes to the real host, the page's own origin is rewritten to the
// proxy's (so the app's API calls come back here, as on uat-web.freetv.tv) and panel.js is injected into
// index.html. Install the app on the TV with the URL this prints (VIDAA app install, any name).
// Nothing is stored: the page is passed through as it arrives. Only UPSTREAM is ever contacted.
import http from 'http'; import https from 'https'; import fs from 'fs'; import os from 'os';
const UPSTREAM = 'uat-web.freetv.tv', PORT = Number(process.env.PORT || 8770);
const panel = fs.readFileSync(new URL('./panel.js', import.meta.url), 'utf8');
if (/<\/script/i.test(panel)) throw new Error('panel.js must not contain </script');
const log = m => console.log(new Date().toLocaleTimeString('he-IL', { hour12: false }), m);
const isIndex = p => /\/index\.html$/.test(p.split('?')[0]);
const isApi = p => p.startsWith('/api/');   // API answers carry absolute URLs of the real host too (e.g. the live playlistUrl)
const isJs = p => /\.js$/.test(p.split('?')[0]);   // the bundle carries the real host as a build-time default (the live player's playlist call uses it)
// Token seen in a playlist answer: the JWT in the live path. Only its claims are logged, never the token.
const JWT = /\/live(?:dash|hls)\/[^\/"]+\/([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\//g;
const hm = t => new Date(t * 1000).toLocaleTimeString('he-IL', { hour12: false });
function logTokens(url, text) {
  const ch = (url.match(/products\/(\d+)\//) || [])[1]; let m, n = 0;
  while ((m = JWT.exec(text))) {
    try { const c = JSON.parse(Buffer.from(m[2], 'base64url').toString()); n++;
      log('TOKEN channel ' + ch + '  iat ' + hm(c.iat) + '  exp ' + hm(c.exp) + '  ip ' + c.ip + '  ...' + m[3].slice(-6)); } catch (e) {}
  }
  if (!n) log('playlist answer for channel ' + ch + ' holds no JWT in a live path');
}
const hop = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'host']);

http.createServer((req, res) => {
  // Web (a normal browser): the same panel as a bookmarklet. Drag the link to the bookmarks bar, open the
  // site on its own address (not through this proxy), and click the bookmark. It has to be clicked again after
  // a reload; the panel keeps its history in localStorage. Needs this proxy only to show this page.
  if (req.url.split('?')[0] === '/__panel.js') {   // the panel as a script, for a short console one-liner
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'access-control-allow-private-network': 'true' });
    return res.end(fs.readFileSync(new URL('./panel.js', import.meta.url), 'utf8'));
  }
  if (req.url.split('?')[0] === '/__web') {
    const code = fs.readFileSync(new URL('./panel.js', import.meta.url), 'utf8');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    return res.end('<!doctype html><meta charset=utf-8><title>Token panel</title><body style="font:20px sans-serif;padding:40px"><p>Drag this link to the bookmarks bar:</p><p><a style="font-size:28px" href="javascript:' + encodeURIComponent(code) + '">Token panel</a></p><p>Then open the site and click the bookmark.</p>');
  }
  if (!/\.(js|css|png|webp|jpg|svg|woff2?|map)(\?|$)/.test(req.url)) log((req.socket.remoteAddress || '?').replace('::ffff:', '') + ' ' + req.method + ' ' + req.url.slice(0, 110));
  const origin = 'http://' + (req.headers.host || ('localhost:' + PORT));
  const h = {};
  for (const [k, v] of Object.entries(req.headers)) if (!hop.has(k)) h[k] = v;
  h.host = UPSTREAM; if (h.origin) h.origin = 'https://' + UPSTREAM;
  if (h.referer) h.referer = String(h.referer).replace(origin, 'https://' + UPSTREAM);
  if (isIndex(req.url) || isJs(req.url) || isApi(req.url)) h['accept-encoding'] = 'identity';
  const up = https.request({ host: UPSTREAM, path: req.url, method: req.method, headers: h }, r => {
    if (r.statusCode >= 400) log('  -> ' + r.statusCode + ' ' + req.method + ' ' + req.url.slice(0, 110));
    const out = {};
    for (const [k, v] of Object.entries(r.headers)) {
      if (hop.has(k)) continue;
      if (k === 'location') out[k] = String(v).replace('https://' + UPSTREAM, origin);
      else if (k === 'set-cookie') out[k] = [].concat(v).map(c => c.replace(/;\s*domain=[^;]*/i, '').replace(/;\s*secure/i, '').replace(/;\s*samesite=[^;]*/i, ''));
      else if (k === 'content-security-policy' || k === 'strict-transport-security') continue;
      else out[k] = v;
    }
    if (isApi(req.url) && /json/i.test(String(r.headers['content-type'] || ''))) {
      const chunks = []; r.on('data', c => chunks.push(c));
      r.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const body = raw.split('https://' + UPSTREAM).join(origin).split('https:\\/\\/' + UPSTREAM).join(origin.replace('//', '\\/\\/'));
        delete out['content-length']; delete out['etag'];
        if (/\/videos\/playlist/.test(req.url)) logTokens(req.url, raw);
        res.writeHead(r.statusCode, out); res.end(body);
        if (body !== raw) log('  api answer rewritten: ' + req.url.split('?')[0].slice(0, 70));
      });
    } else if (isJs(req.url) && r.statusCode === 200) {
      const chunks = []; r.on('data', c => chunks.push(c));
      r.on('end', () => {
        const js = Buffer.concat(chunks).toString('utf8').split('https://' + UPSTREAM).join(origin);
        delete out['content-length']; delete out['etag']; out['cache-control'] = 'no-store';
        res.writeHead(200, out); res.end(js); log('  js rewritten: ' + req.url.split('?')[0].slice(-40));
      });
    } else if (isIndex(req.url) && r.statusCode === 200) {
      const chunks = []; r.on('data', c => chunks.push(c));
      r.on('end', () => {
        let html = Buffer.concat(chunks).toString('utf8');
        html = html.split('https://' + UPSTREAM).join(origin);
        html = html.replace('<head>', '<head><script>' + panel + '</script>');
        delete out['content-length']; delete out['etag']; out['cache-control'] = 'no-store';
        res.writeHead(200, out); res.end(html); log('index served with panel: ' + req.url);
      });
    } else { res.writeHead(r.statusCode, out); r.pipe(res); }
  });
  up.on('error', e => { log('upstream error ' + req.url.slice(0, 80) + ' ' + e.message); if (!res.headersSent) res.writeHead(502); res.end(); });
  req.pipe(up);
}).listen(PORT, '0.0.0.0', () => {
  const ip = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
  log('proxy for ' + UPSTREAM + ' on port ' + PORT);
  for (const a of ip) log('app URL for the TV: http://' + a + ':' + PORT + '/apps/smarttv/web/index.html');
});
