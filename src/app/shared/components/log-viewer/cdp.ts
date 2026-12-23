import {CallKind, LogLine, NetworkCall} from './logcat';

/** What the viewer takes in from a DevTools session: a call that started or changed, or a console line. */
export type CdpEvent = {call: NetworkCall} | {line: LogLine};

/** What one DevTools message turns into, and the request whose response body should be fetched next. */
export interface CdpResult {
    events: CdpEvent[];
    body?: string;
}

const MAX_BODY = 10_000_000;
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

export interface RemoteObject {
    objectId?: string;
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

interface CallFrame { functionName?: string; url?: string; lineNumber?: number; columnNumber?: number }
interface StackTrace { callFrames?: CallFrame[] }

const MAX_FRAMES = 12;

/** `    at fn (url:line:col)`, one per frame, as DevTools writes a stack (its line and column numbers start at 1). */
export function stackLines(st: StackTrace | undefined): string[] {
    return (st?.callFrames ?? []).slice(0, MAX_FRAMES).map(f =>
        `    at ${f.functionName || '(anonymous)'} (${f.url || '<anonymous>'}:${(f.lineNumber ?? 0) + 1}:${(f.columnNumber ?? 0) + 1})`);
}

const FORMAT = /%([sdifoOjc%])/g;

/**
 * The text of one console call. A first argument with `%s %d %i %f %o %O %j %c` is a format string, as in the
 * browser: each specifier takes the next argument (`%c` takes one and prints nothing), the rest follow after a space.
 */
export function consoleText(args: RemoteObject[]): string {
    const first = args[0];
    if (!first) return '';
    if (first.type !== 'string' || typeof first.value !== 'string' || !/%[sdifoOjc]/.test(first.value)) return args.map(argText).join(' ');
    let next = 1;
    const out = first.value.replace(FORMAT, (m, c: string) => {
        if (c === '%') return '%';
        if (next >= args.length) return m;
        const a = args[next++];
        if (c === 'c') return '';
        if (c === 'd' || c === 'i' || c === 'f') {
            const n = typeof a.value === 'number' ? a.value : Number(argText(a));
            return Number.isNaN(n) ? 'NaN' : String(c === 'i' ? Math.trunc(n) : n);
        }
        return argText(a);
    });
    return [out, ...args.slice(next).map(argText)].join(' ');
}

const ANALYTICS = /(^|\.)(sentry\.io|youboranqs01\.com|npaw\.com|litix\.io)$/i;
const MEDIA_PATH = /\.(ism|isml|livx|mpd|m3u8|m4s|mp4|ts)(\/|$)/i;

/** Which of the type filter's groups a request is in, from its address and the DevTools resource type. */
export function callKind(url: string, type = ''): CallKind {
    let host = '', path = url;
    try { ({hostname: host, pathname: path} = new URL(url)); } catch { /* not a full address */ }
    if (ANALYTICS.test(host)) return 'analytics';
    if (type === 'Media' || MEDIA_PATH.test(path)) return 'media';
    if (type === 'Image') return 'images';
    return type === 'XHR' || type === 'Fetch' || type === 'Preflight' || path.startsWith('/api/') ? 'api' : 'other';
}

/** Most of an object a console line shows. */
const MAX_OBJECT = 20_000;
const STRINGIFY = `function () {
    const seen = new WeakSet();
    return JSON.stringify(this, (k, v) => {
        if (v && typeof v === 'object') { if (seen.has(v)) return '[repeated]'; seen.add(v); }
        return v;
    });
}`;

/**
 * Replaces each plain object or array among a console call's arguments with its whole JSON, asked of
 * the page through `send`. One that cannot be read (gone, too slow, nothing to show) keeps its preview.
 */
export async function expandArgs(args: RemoteObject[], send: (method: string, params: object) => Promise<any>): Promise<void> {
    await Promise.all(args.map(async a => {
        if (a.type !== 'object' || !a.objectId || (a.subtype && a.subtype !== 'array')) return;
        const reply = await send('Runtime.callFunctionOn', {objectId: a.objectId, functionDeclaration: STRINGIFY, returnByValue: true});
        const text = reply?.result?.result?.value;
        if (typeof text !== 'string' || text === '{}') return;
        a.value = text.length > MAX_OBJECT ? `${text.slice(0, MAX_OBJECT)}…` : text;
    }));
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
    /** How deep `console.group` has gone: what is logged inside is indented. */
    private groups = 0;

    handle(method: string, p: any): CdpResult {
        switch (method) {
            case 'Network.requestWillBeSent': return this.requestStarted(p);
            case 'Network.responseReceived': return this.responseReceived(p);
            case 'Network.loadingFinished': return this.loadingFinished(p);
            case 'Network.loadingFailed': return this.loadingFailed(p);
            case 'Network.requestWillBeSentExtraInfo': return this.requestHeaders(p);
            case 'Network.responseReceivedExtraInfo': return this.responseHeaders(p);
            case 'Runtime.consoleAPICalled': return this.console(p);
            case 'Runtime.exceptionThrown': return this.exception(p);
            case 'Log.entryAdded': {
                const e = p.entry ?? {};
                const level = e.level === 'error' ? 'E' : e.level === 'warning' ? 'W' : e.level === 'verbose' ? 'D' : 'I';
                return {events: [{line: lineOf(e.timestamp ?? Date.now(), level, e.source ?? 'browser', `${e.text ?? ''}${e.url ? ` (${e.url})` : ''}`)}]};
            }
            default: return {events: []};
        }
    }

    private console(p: any): CdpResult {
        const ms = p.timestamp ?? Date.now();
        const type: string = p.type ?? 'log';
        if (type === 'clear') return {events: []};
        if (type === 'endGroup') {
            this.groups = Math.max(0, this.groups - 1);
            return {events: []};
        }
        const indent = '  '.repeat(this.groups);
        const level = LEVEL[type] ?? 'I';
        let text = consoleText(p.args ?? []);
        if (type === 'assert') text = `Assertion failed${text ? ': ' + text : ''}`;
        if (type === 'trace') text = text || 'console.trace';
        const group = type === 'startGroup' || type === 'startGroupCollapsed';
        if (group) text = `▾ ${text || 'console.group'}`;
        const lines = [lineOf(ms, level, 'console', indent + text)];
        if (type === 'error' || type === 'trace' || type === 'assert') {
            for (const f of stackLines(p.stackTrace)) lines.push(lineOf(ms, level, 'console', indent + f));
        }
        if (group) this.groups++;
        return {events: lines.map(line => ({line}))};
    }

    /** The error's own text (it carries its stack), one row a line, with where it was thrown on the first. */
    private exception(p: any): CdpResult {
        const d = p.exceptionDetails ?? {};
        const ms = p.timestamp ?? Date.now();
        const ex = d.exception ?? {};
        const own: string = ex.description ?? (ex.value !== undefined ? `Uncaught ${JSON.stringify(ex.value)}` : d.text ?? 'Uncaught');
        const [head, ...rest] = own.split('\n');
        const where = d.url ? ` (${d.url}:${(d.lineNumber ?? 0) + 1})` : '';
        const extra = rest.length ? rest : stackLines(d.stackTrace);
        return {events: [lineOf(ms, 'E', 'exception', head + where), ...extra.map(t => lineOf(ms, 'E', 'exception', t))].map(line => ({line}))};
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
            kind: callKind(r.url ?? '', p.type),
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
        if (p.encodedDataLength > 0) entry.call.bytes = p.encodedDataLength;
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
