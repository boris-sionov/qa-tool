import {fetch as tauriFetch} from '@tauri-apps/plugin-http';
import {CdpEvent, CdpTargetInfo, CdpTranslator, expandArgs, pickTarget} from './cdp';

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/**
 * The WebSocket address of the page to attach to, read from the TV's DevTools `/json` list. The app
 * may still be starting (Samsung's debug launch restarts it), so an empty or unreachable list is
 * retried for about `attempts` seconds. Goes through the Tauri HTTP plugin: the TV sends no CORS headers.
 */
export async function discoverTarget(host: string, port: number, match: string, attempts = 8): Promise<string> {
    let last = 'the app did not show up in the TV\'s DevTools list';
    for (let i = 0; i < attempts; i++) {
        try {
            const resp = await tauriFetch(`http://${host}:${port}/json`, {method: 'GET'});
            if (resp.ok) {
                // The app's own page is waited for; only on the last tries is any page taken (a hosted app's URL may not name it).
                const url = pickTarget(await resp.json() as CdpTargetInfo[], host, port, match, i < attempts - 3);
                if (url) return url;
            } else {
                last = `DevTools answered HTTP ${resp.status}`;
            }
        } catch (e) {
            last = `could not reach ${host}:${port} (${e instanceof Error ? e.message : e})`;
        }
        await sleep(1000);
    }
    throw new Error(`Could not attach: ${last}. Only a sideloaded development build can be inspected, and it has to be running.`);
}

export interface CdpHandlers {
    event(e: CdpEvent): void;
    /** The page went away: the app was closed or restarted, or the TV dropped the connection. */
    closed(): void;
}

/**
 * One DevTools session to one page: turns on Network, Runtime and Log and passes what they report to
 * `handlers.event`. A browser WebSocket, as the old stress test used; the TV is on the LAN over ws://.
 */
export class CdpSession {
    private ws?: WebSocket;
    private nextId = 1;
    private tr = new CdpTranslator();
    private waiting = new Map<number, (result: any) => void>();
    private done = false;
    /** Console messages wait here for their objects to be read, so they stay in order. */
    private consoleQueue: Promise<void> = Promise.resolve();

    constructor(private url: string, private handlers: CdpHandlers) {}

    open(timeoutMs = 8000): Promise<void> {
        return new Promise((resolve, reject) => {
            const ws = this.ws = new WebSocket(this.url);
            const timer = setTimeout(() => { ws.close(); reject(new Error('The TV did not answer the DevTools connection.')); }, timeoutMs);
            ws.onopen = () => {
                clearTimeout(timer);
                for (const m of ['Network.enable', 'Runtime.enable', 'Log.enable']) this.send(m);
                resolve();
            };
            ws.onerror = () => { clearTimeout(timer); reject(new Error('The DevTools connection to the TV failed.')); };
            ws.onmessage = ev => this.message(ev.data as string);
            ws.onclose = () => {
                clearTimeout(timer);
                if (!this.done) { this.done = true; this.handlers.closed(); }
            };
        });
    }

    close(): void {
        this.done = true;
        this.ws?.close();
    }

    /** Forgets the requests in flight, so one that finishes after Clear does not come back. */
    forget(): void {
        this.tr = new CdpTranslator();
    }

    /** Reloads the app's page, so what it does on startup is listed too. */
    reload(): void {
        this.send('Page.reload');
    }

    private send(method: string, params: object = {}): number {
        const id = this.nextId++;
        this.ws?.send(JSON.stringify({id, method, params}));
        return id;
    }

    private message(data: string): void {
        let msg: any;
        try { msg = JSON.parse(data); } catch { return; }
        if (msg.id !== undefined) {
            this.waiting.get(msg.id)?.(msg);
            this.waiting.delete(msg.id);
            return;
        }
        if (!msg.method) return;
        const params = msg.params ?? {};
        if (msg.method === 'Runtime.consoleAPICalled') {
            const tr = this.tr;
            this.consoleQueue = this.consoleQueue.then(async () => {
                await expandArgs(params.args ?? [], (m, p) => this.ask(m, p));
                if (tr === this.tr) tr.handle(msg.method, params).events.forEach(e => this.handlers.event(e));
            });
            return;
        }
        const r = this.tr.handle(msg.method, params);
        r.events.forEach(e => this.handlers.event(e));
        if (r.body) this.fetchBody(r.body);
    }

    /** Sends a command and resolves with the TV's answer, or `null` when none comes. */
    private ask(method: string, params: object, timeoutMs = 2000): Promise<any> {
        return new Promise(resolve => {
            const id = this.send(method, params);
            const timer = setTimeout(() => { this.waiting.delete(id); resolve(null); }, timeoutMs);
            this.waiting.set(id, msg => { clearTimeout(timer); resolve(msg); });
        });
    }

    /** A body can be gone by the time it is asked for (the TV keeps few), which leaves the call without one. */
    private fetchBody(requestId: string): void {
        const tr = this.tr;
        this.ask('Network.getResponseBody', {requestId}, 30_000).then(msg => {
            if (!msg) return;
            if (tr !== this.tr) return;
            const res = msg.result;
            tr.bodyArrived(requestId, res ? res.body : null, !!res?.base64Encoded).events.forEach(e => this.handlers.event(e));
        });
    }
}
