import {LogLine, NetworkCall} from './logcat';

/** What the viewer takes in from a DevTools session: a call that started or changed, or a console line. */
export type CdpEvent = {call: NetworkCall} | {line: LogLine};

/** What one DevTools message turns into, and the request whose response body should be fetched next. */
export interface CdpResult {
    events: CdpEvent[];
    body?: string;
}

const MAX_BODY = 2_000_000;
/** Media is never worth reading: segments and images would fill the list's memory and say nothing. */
const SKIP_BODY = /^(image|video|audio|font)\/|octet-stream|mp2t|mp4/i;

const pad = (n: number, len = 2) => String(n).padStart(len, '0');

/** `MM-DD HH:MM:SS.mmm`, the shape logcat uses, so the viewer shows both feeds the same way. */
export function logTime(ms: number): string {
    const d = new Date(ms);
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function headersOf(h: Record<string, unknown> | undefined): [string, string][] {
    return Object.entries(h ?? {}).map(([k, v]) => [k, String(v)]);
}

const LEVEL: Record<string, string> = {
    log: 'I', info: 'I', dir: 'I', table: 'I', debug: 'D', trace: 'D', warning: 'W', warn: 'W', error: 'E', assert: 'E',
};

function lineOf(ms: number, level: string, tag: string, msg: string): LogLine {
    const time = logTime(ms);
    return {raw: `${time}  ${level}  ${tag}: ${msg}`, time, tid: '0', level, tag, msg};
}

interface RemoteObject {
    type?: string;
    subtype?: string;
    value?: unknown;
    unserializableValue?: string;
    description?: string;
    preview?: { subtype?: string; overflow?: boolean; properties?: { name: string; type: string; value?: string }[] };
}

/** One console argument as text: a primitive as it is, an object by its preview (`{a: 1, b: "x"}`), else its description. */
export function argText(a: RemoteObject): string {
    if ('value' in a && a.value !== undefined) return typeof a.value === 'string' ? a.value : JSON.stringify(a.value);
    if (a.unserializableValue) return a.unserializableValue;
    const p = a.preview?.properties;
    if (p?.length) {
        const val = (x: { type: string; value?: string }) => (x.type === 'string' ? JSON.stringify(x.value) : x.value ?? x.type);
        const more = a.preview?.overflow ? ', …' : '';
        return a.preview?.subtype === 'array'
            ? `[${p.map(val).join(', ')}${more}]`
            : `${a.description ?? 'Object'} {${p.map(x => `${x.name}: ${val(x)}`).join(', ')}${more}}`;
    }
    return a.description ?? a.type ?? '';
}

/** Text of a response body: UTF-8 when it decodes, otherwise a note with its size. */
function decodeBody(body: string, base64: boolean): string {
    let text = body;
    if (base64) {
        try {
            const bin = atob(body);
            text = new TextDecoder('utf-8', {fatal: true}).decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
        } catch {
            return `(binary body, ${Math.floor(body.length * 3 / 4)} bytes)`;
        }
    }
    return text.length > MAX_BODY ? text.slice(0, MAX_BODY) : text;
}

/**
 * Turns the DevTools protocol's Network, Runtime and Log events of one page into what the viewer
 * shows: the request list and the console lines. Pure — the WebSocket lives in `CdpSession`.
 */
export class CdpTranslator {
    private open = new Map<string, { call: NetworkCall; t0: number; mime: string }>();
    private nextId = 1;

    handle(method: string, p: any): CdpResult {
        switch (method) {
            case 'Network.requestWillBeSent': return this.requestStarted(p);
            case 'Network.responseReceived': return this.responseReceived(p);
            case 'Network.loadingFinished': return this.loadingFinished(p);
            case 'Network.loadingFailed': return this.loadingFailed(p);
            case 'Network.requestWillBeSentExtraInfo': return this.requestHeaders(p);
            case 'Network.responseReceivedExtraInfo': return this.responseHeaders(p);
            case 'Runtime.consoleAPICalled': {
                const msg = (p.args ?? []).map(argText).join(' ');
                return {events: [{line: lineOf(p.timestamp ?? Date.now(), LEVEL[p.type] ?? 'I', 'console', msg)}]};
            }
            case 'Runtime.exceptionThrown': {
                const d = p.exceptionDetails ?? {};
                const where = d.url ? ` (${d.url}:${(d.lineNumber ?? 0) + 1})` : '';
                return {events: [{line: lineOf(p.timestamp ?? Date.now(), 'E', 'exception', `${d.exception?.description ?? d.text ?? 'Uncaught'}${where}`)}]};
            }
            case 'Log.entryAdded': {
                const e = p.entry ?? {};
                const level = e.level === 'error' ? 'E' : e.level === 'warning' ? 'W' : e.level === 'verbose' ? 'D' : 'I';
                return {events: [{line: lineOf(e.timestamp ?? Date.now(), level, e.source ?? 'browser', `${e.text ?? ''}${e.url ? ` (${e.url})` : ''}`)}]};
            }
            default: return {events: []};
        }
    }

    /** The body fetched for `requestId` arrived (or could not be read: pass `null`). */
    bodyArrived(requestId: string, body: string | null, base64: boolean): CdpResult {
        const entry = this.open.get(requestId);
        if (!entry) return {events: []};
        this.open.delete(requestId);
        if (body !== null) entry.call.resBody = decodeBody(body, base64);
        return {events: [{call: entry.call}]};
    }

    private requestStarted(p: any): CdpResult {
        const r = p.request ?? {};
        if (String(r.url ?? '').startsWith('data:')) return {events: []};
        const events: CdpEvent[] = [];
        const prev = this.open.get(p.requestId);
        // A redirect reuses the request id: the earlier hop is finished with the redirect's response.
        if (prev && p.redirectResponse) {
            this.fill(prev.call, p.redirectResponse, p.timestamp - prev.t0);
            events.push({call: prev.call});
        }
        const call: NetworkCall = {
            id: this.nextId++, time: logTime((p.wallTime ?? Date.now() / 1000) * 1000), method: r.method ?? 'GET', url: r.url ?? '',
            reqHeaders: headersOf(r.headers), reqBody: r.postData ?? '', status: null, ms: null, resHeaders: [], resBody: '',
        };
        this.open.set(p.requestId, {call, t0: p.timestamp, mime: ''});
        events.push({call});
        return {events};
    }

    private responseReceived(p: any): CdpResult {
        const entry = this.open.get(p.requestId);
        if (!entry) return {events: []};
        entry.mime = p.response?.mimeType ?? '';
        this.fill(entry.call, p.response ?? {}, p.timestamp - entry.t0);
        return {events: [{call: entry.call}]};
    }

    private loadingFinished(p: any): CdpResult {
        const entry = this.open.get(p.requestId);
        if (!entry) return {events: []};
        entry.call.ms = Math.max(0, Math.round((p.timestamp - entry.t0) * 1000));
        if (SKIP_BODY.test(entry.mime)) {
            this.open.delete(p.requestId);
            return {events: [{call: entry.call}]};
        }
        return {events: [{call: entry.call}], body: p.requestId};
    }

    private loadingFailed(p: any): CdpResult {
        const entry = this.open.get(p.requestId);
        if (!entry) return {events: []};
        this.open.delete(p.requestId);
        entry.call.status = 0;
        entry.call.ms = Math.max(0, Math.round((p.timestamp - entry.t0) * 1000));
        entry.call.resBody = p.canceled ? 'Canceled' : p.errorText || 'Failed';
        return {events: [{call: entry.call}]};
    }

    /** The headers as they went on the wire: `requestWillBeSent` leaves out the cookies and what the browser adds. */
    private requestHeaders(p: any): CdpResult {
        const entry = this.open.get(p.requestId);
        if (!entry || !p.headers) return {events: []};
        entry.call.reqHeaders = headersOf(p.headers).filter(h => !h[0].startsWith(':'));
        return {events: [{call: entry.call}]};
    }

    /** The response headers with `Set-Cookie`; taken only for the response the call already has (a redirect hop has its own). */
    private responseHeaders(p: any): CdpResult {
        const entry = this.open.get(p.requestId);
        if (!entry || !p.headers || entry.call.status !== p.statusCode) return {events: []};
        entry.call.resHeaders = headersOf(p.headers).filter(h => !h[0].startsWith(':'));
        return {events: [{call: entry.call}]};
    }

    private fill(call: NetworkCall, res: { status?: number; headers?: Record<string, unknown> }, seconds: number): void {
        call.status = res.status ?? null;
        call.resHeaders = headersOf(res.headers);
        call.ms = Math.max(0, Math.round(seconds * 1000));
    }
}

export interface CdpTargetInfo {
    id?: string;
    type?: string;
    url?: string;
    title?: string;
    /** webOS puts the app id here (`tv.freetv.portal.preprod`); the page URL does not carry it. */
    description?: string;
    webSocketDebuggerUrl?: string;
}

/**
 * The WebSocket address of the page to attach to, from a `/json` target list. A TV's list names itself
 * `localhost`, which is the TV, so that host becomes the TV's address; a target with no address of its
 * own gets the standard `/devtools/page/<id>` path. `match` picks among several pages by URL, title or description;
 * with `strict`, a page that does not match is not taken in its place (the launcher is not the app).
 */
export function pickTarget(targets: CdpTargetInfo[], host: string, port: number, match = '', strict = false): string | null {
    const pages = targets.filter(t => (t.type ?? 'page') === 'page' && (t.webSocketDebuggerUrl || t.id) && !/^(devtools|about):/.test(t.url ?? ''));
    const m = match.trim().toLowerCase();
    const found = m ? pages.find(t => `${t.url ?? ''} ${t.title ?? ''} ${t.description ?? ''}`.toLowerCase().includes(m)) : undefined;
    const pick = found ?? (m && strict ? undefined : pages[0]);
    if (!pick) return null;
    if (!pick.webSocketDebuggerUrl) return `ws://${host}:${port}/devtools/page/${pick.id}`;
    return pick.webSocketDebuggerUrl.replace(/^(wss?:\/\/)(localhost|127\.0\.0\.1)(?=[:/])/, `$1${host}`);
}
