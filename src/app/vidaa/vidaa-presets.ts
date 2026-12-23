import {DEVTOOLS_PORTS, VIDAA_PRESETS, VidaaPreset} from '../shared/brand';

export {DEVTOOLS_PORTS, VIDAA_PRESETS};
export type {VidaaPreset};

/** The preset an installed app came from, matched on URL — names vary between installs. */
export function presetForUrl(url: string): VidaaPreset | undefined {
    const normalized = url.trim().replace(/\/+$/, '');
    return VIDAA_PRESETS.find(p => p.url === normalized);
}

/**
 * For an app installed "with DevTools" (served through this computer's proxy), the FreeTV URL it
 * stands for; otherwise `null`. Recognised by port, since the proxy's LAN address can change.
 */
export function devtoolsUpstream(url: string): {origin: string; url: string; port: number} | null {
    let u: URL;
    try {
        u = new URL(url);
    } catch {
        return null;
    }
    if (u.protocol !== 'http:' || !u.pathname.startsWith('/apps/')) return null;
    const port = Number(u.port);
    const origin = Object.keys(DEVTOOLS_PORTS).find(o => DEVTOOLS_PORTS[o] === port);
    return origin ? {origin, url: origin + u.pathname + u.search, port} : null;
}

const LAUNCHER_MARK = 'qa-devtools-launcher';

/**
 * The app URL for an install "with DevTools": a tiny `data:` page that, each time the app opens,
 * asks this computer's proxy whether the QA tool is there (≈1.5 s at most). If it answers, the
 * build runs through the proxy with DevTools attached; otherwise it runs straight from FreeTV, as
 * a plain install would — so the app keeps working without the Mac. `location.replace` keeps the
 * launcher out of history, so Back still exits the app.
 */
export function devtoolsLauncher(directUrl: string, lanIp: string, port: number): string {
    const u = new URL(directUrl);
    const proxied = `http://${lanIp}:${port}${u.pathname}${u.search}`;
    const ping = `http://${lanIp}:${port}/__qa/ping`;
    const html = `<!doctype html><meta charset=utf-8><body style="background:#0A0615">` +
        `<script>var D=${JSON.stringify(directUrl)},P=${JSON.stringify(proxied)},done=0;` +
        `function go(u){if(done)return;done=1;location.replace(u)}` +
        `try{var x=new XMLHttpRequest();x.open('GET',${JSON.stringify(ping)}+'?t='+Date.now(),true);x.timeout=1500;` +
        `x.onload=function(){go(x.status==204||x.status==200?P:D)};x.onerror=x.ontimeout=function(){go(D)};x.send()}catch(e){go(D)}` +
        `setTimeout(function(){go(D)},2500)</script><!--${LAUNCHER_MARK} ${directUrl}-->`;
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

/** For a launcher install, the FreeTV URL it opens when the Mac is away; otherwise `null`. */
export function launcherTarget(url: string): string | null {
    if (!url.startsWith('data:text/html')) return null;
    let html: string;
    try {
        html = decodeURIComponent(url.slice(url.indexOf(',') + 1));
    } catch {
        return null;
    }
    const m = html.match(new RegExp(`<!--${LAUNCHER_MARK} (\\S+)-->`));
    return m ? m[1] : null;
}
