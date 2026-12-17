import {ChangeDetectorRef, Component, ElementRef, OnDestroy, OnInit, ViewChild} from '@angular/core';
import {ActivatedRoute} from '@angular/router';
import {save as showSaveDialog} from '@tauri-apps/plugin-dialog';
import {writeTextFile} from '@tauri-apps/plugin-fs';
import {open as openUrl} from '@tauri-apps/plugin-shell';
import {AdbService} from '../../../core/services/adb.service';
import {extractMessage} from '../../../core/utils/error.utils';
import {readCdpTarget, readLogTarget} from './log-target';
import {CdpEvent} from './cdp';
import {collapseRepeats, matchesQuery, parseQuery, ShownLine} from './console-filter';
import {CdpSession, discoverTarget} from './cdp-session';
import {CURL_TAG, isSecretHeader, LogLine, maskLine, NetworkCall, NetworkTracker, parseLine} from './logcat';
import {
    callsToText, contentType, defaultView, hexDump, highlightJson, JsonNode, manifestUrl, nextRow, parseJson, queryParams, rawText, Side, Token, toCurl, View,
    VIEW_LABEL, viewsFor,
} from './viewers';

const KEEP = 20000;
const KEEP_CALLS = 2000;
const MAX_PENDING = 50000;
const SHOWN = 1000;
const LEVELS = 'VDIWEF';

interface Parsed { len: number; root: JsonNode | null; text: string; tokens?: Token[] }

/**
 * Live log of one app on one device: the requests it makes, and the console or logcat behind them.
 * Android (a TV or a phone) reads logcat; the device and app come from the route's query params
 * (`serial`, `pkg`, `name`), and route data `logsOnly` hides the Network tab for builds that write no
 * request lines. A web TV (Samsung, LG) has route data `feed: 'cdp'` and attaches to the page over the
 * DevTools protocol (`host`, `port`, `name`, `match`), which reports the requests itself.
 */
@Component({
    selector: 'app-log-viewer',
    templateUrl: './log-viewer.component.html',
    styleUrls: ['./log-viewer.component.scss'],
})
export class LogViewerComponent implements OnInit, OnDestroy {
    @ViewChild('scroller') scroller?: ElementRef<HTMLElement>;

    /** A web TV's console has no Verbose, so its list starts at D. */
    get levels(): string[] { return this.feed === 'cdp' ? ['D', 'I', 'W', 'E'] : ['V', 'D', 'I', 'W', 'E']; }
    serial = '';
    pkg = '';
    name = '';
    logsOnly = false;
    feed: 'adb' | 'cdp' = 'adb';
    tab: 'network' | 'log' = 'network';
    level = 'V';
    search = '';
    paused = false;
    showSecrets = false;
    status: 'connecting' | 'live' | 'ended' | 'error' = 'connecting';
    error = '';

    lines: LogLine[] = [];
    calls: NetworkCall[] = [];
    selected: NetworkCall | null = null;
    /** Charles' two tabs under the filter: the summary of a call, and its request and response. */
    detail: 'overview' | 'contents' = 'contents';
    chosen: Record<Side, View | null> = {req: null, res: null};
    copied = '';
    /** What the Save button last did: where the file went, or why it did not. */
    saved = '';
    /** Height of the request list, and of the request pane inside the details, in percent. */
    listPct = 32;
    reqPct = 35;
    readonly label = VIEW_LABEL;
    private trees = new Map<string, Parsed>();
    visibleLines: ShownLine[] = [];
    /** Log tab: fold runs of the same message into one line with a count. */
    collapse = false;
    visibleCalls: NetworkCall[] = [];
    hasCurlLines = false;

    private tracker = new NetworkTracker();
    private pending: string[] = [];
    private pendingCdp: CdpEvent[] = [];
    private cdp?: CdpSession;
    private timer?: ReturnType<typeof setInterval>;

    constructor(private route: ActivatedRoute, private adb: AdbService, private cdr: ChangeDetectorRef) {}

    async ngOnInit(): Promise<void> {
        if (this.route.snapshot.data['feed'] === 'cdp') {
            await this.startCdp();
            return;
        }
        const target = readLogTarget(this.route.snapshot.queryParamMap, this.route.snapshot.data);
        if (!target) {
            this.fail('No device or app selected — open this from the Apps list.');
            return;
        }
        ({serial: this.serial, pkg: this.pkg, name: this.name, logsOnly: this.logsOnly} = target);
        if (this.logsOnly) this.tab = 'log';
        this.timer = setInterval(() => this.flush(), 250);
        try {
            await this.adb.logcatStart(this.serial, this.pkg, l => l === null ? this.ended() : this.push(l));
            this.status = 'live';
        } catch (e) {
            this.fail(extractMessage(e, 'Could not start logcat'));
        }
        this.cdr.detectChanges();
    }

    private async startCdp(): Promise<void> {
        this.feed = 'cdp';
        this.level = 'D';
        const target = readCdpTarget(this.route.snapshot.queryParamMap);
        if (!target) {
            this.fail('No device or app selected — open this from the Apps list.');
            return;
        }
        this.name = target.name;
        this.pkg = `${target.host}:${target.port}`;
        this.timer = setInterval(() => this.flush(), 250);
        try {
            const url = await discoverTarget(target.host, target.port, target.match);
            this.cdp = new CdpSession(url, {event: e => this.pushCdp(e), closed: () => this.ended()});
            await this.cdp.open();
            this.status = 'live';
        } catch (e) {
            this.fail(extractMessage(e, 'Could not attach to the app'));
        }
        this.cdr.detectChanges();
    }

    ngOnDestroy(): void {
        clearInterval(this.timer);
        if (this.feed === 'cdp') this.cdp?.close();
        else this.adb.logcatStop().catch(() => {});
    }

    private pushCdp(e: CdpEvent): void {
        this.pendingCdp.push(e);
        if (this.pendingCdp.length > MAX_PENDING) this.pendingCdp.splice(0, MAX_PENDING / 5);
    }

    private push(line: string): void {
        this.pending.push(line);
        // Paused, the lines wait here; past the cap the oldest go, so a long pause cannot fill memory.
        if (this.pending.length > MAX_PENDING) this.pending.splice(0, MAX_PENDING / 5);
    }

    private ended(): void {
        if (this.status !== 'error') this.status = 'ended';
    }

    private fail(message: string): void {
        this.status = 'error';
        this.error = message;
    }

    private flush(): void {
        if (this.paused || (!this.pending.length && !this.pendingCdp.length)) return;
        const batch = this.pending.splice(0);
        for (const raw of batch) {
            const line = parseLine(raw);
            if (!line) continue;
            this.lines.push(line);
            if (line.tag === CURL_TAG) this.hasCurlLines = true;
            const call = this.tracker.feed(line);
            if (call && !this.calls.includes(call)) this.calls.push(call);
        }
        // A call is queued again each time it changes, so the list redraws as its response arrives.
        for (const e of this.pendingCdp.splice(0)) {
            if ('line' in e) this.lines.push(e.line);
            else if (!this.calls.includes(e.call)) this.calls.push(e.call);
        }
        if (this.lines.length > KEEP) this.lines.splice(0, this.lines.length - KEEP);
        this.dropOldCalls();
        // Follow the newest line only when the reader is already at the bottom; otherwise leave the view alone.
        const el = this.scroller?.nativeElement;
        const atBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        this.refresh();
        this.cdr.detectChanges();
        const now = this.scroller?.nativeElement;
        if (now && atBottom) now.scrollTop = now.scrollHeight;
    }

    /** Keeps the newest KEEP_CALLS requests, and forgets what was parsed for the ones that go. */
    private dropOldCalls(): void {
        if (this.calls.length <= KEEP_CALLS) return;
        for (const c of this.calls.splice(0, this.calls.length - KEEP_CALLS)) {
            this.trees.delete(`${c.id}req`);
            this.trees.delete(`${c.id}res`);
            if (this.selected === c) this.selected = null;
        }
    }

    /** Re-applies the level and search filters. */
    refresh(): void {
        const q = parseQuery(this.search);
        const min = LEVELS.indexOf(this.level);
        const shown = this.lines.filter(l => LEVELS.indexOf(l.level) >= min && matchesQuery(l.raw, q));
        this.visibleLines = (this.collapse ? collapseRepeats(shown) : shown).slice(-SHOWN);
        this.visibleCalls = this.calls.filter(c => matchesQuery(`${c.method} ${c.url} ${c.status}`, q));
    }

    views(c: NetworkCall, side: Side): View[] { return viewsFor(c, side); }

    /** The viewer on show: the one picked, if this message has it, otherwise the default. */
    view(c: NetworkCall, side: Side): View {
        const pick = this.chosen[side];
        return pick && viewsFor(c, side).includes(pick) ? pick : defaultView(c, side);
    }

    body(c: NetworkCall, side: Side): string { return side === 'req' ? c.reqBody : c.resBody; }
    headers(c: NetworkCall, side: Side): [string, string][] { return side === 'req' ? c.reqHeaders : c.resHeaders; }
    query(c: NetworkCall) { return queryParams(c.url); }
    type(c: NetworkCall, side: Side) { return contentType(c, side); }
    hex(c: NetworkCall, side: Side) { return hexDump(this.body(c, side)); }
    raw(c: NetworkCall, side: Side) { return this.showSecrets ? rawText(c, side) : maskLine(rawText(c, side)); }

    /** The JSON of a body, parsed once per length (a response body is still growing while it streams in). */
    json(c: NetworkCall, side: Side): Parsed {
        const body = this.body(c, side);
        const key = `${c.id}${side}`;
        let t = this.trees.get(key);
        if (!t || t.len !== body.length) {
            const r = parseJson(body);
            t = {len: body.length, root: r.ok ? new JsonNode('', r.value, '$') : null, text: r.ok ? JSON.stringify(r.value, null, 2) : body};
            this.trees.set(key, t);
        }
        return t;
    }

    /** The coloured pieces of the formatted JSON, made the first time the JSON Text tab is shown. */
    tokens(c: NetworkCall, side: Side): Token[] {
        const t = this.json(c, side);
        return t.tokens ??= highlightJson(t.text);
    }

    async copy(text: string, what = 'Copied'): Promise<void> {
        try {
            await navigator.clipboard.writeText(text);
            this.copied = what;
            setTimeout(() => { this.copied = ''; this.cdr.detectChanges(); }, 1200);
        } catch {
            this.copied = 'Copy failed';
        }
        this.cdr.detectChanges();
    }

    /** A click selects the row and, since WebKit does not focus a button on click, focuses it, so the arrow keys carry on from it. */
    pick(c: NetworkCall, event: Event): void {
        this.selected = c;
        (event.currentTarget as HTMLElement).focus({preventScroll: true});
    }

    /** Up / Down on the request list move to the previous / next request instead of scrolling the list. */
    onRowKey(event: KeyboardEvent): void {
        const i = nextRow(event.key, this.selected ? this.visibleCalls.indexOf(this.selected) : -1, this.visibleCalls.length);
        if (i === null) return;
        event.preventDefault();
        this.selected = this.visibleCalls[i];
        const row = this.scroller?.nativeElement.querySelectorAll<HTMLElement>('.row')[i];
        row?.focus({preventScroll: true});
        row?.scrollIntoView({block: 'nearest'});
    }

    /** Saves what the open tab lists, all of it, not only what the filter leaves: the log lines, or every request. */
    async save(): Promise<void> {
        const network = this.tab === 'network';
        const text = network
            ? callsToText(this.calls, this.showSecrets)
            : this.lines.map(l => this.text(l)).join('\n') + '\n';
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
        const who = (this.name || 'app').replace(/[^\w.-]+/g, '_');
        try {
            const path = await showSaveDialog({defaultPath: `${who}_${network ? 'network' : 'log'}_${stamp}.txt`});
            if (!path) return;
            await writeTextFile(path, text);
            this.saved = `Saved to ${path}`;
        } catch (e) {
            this.saved = extractMessage(e, 'Could not save the log');
        }
        this.cdr.detectChanges();
    }

    get nothingToSave(): boolean { return this.tab === 'network' ? !this.calls.length : !this.lines.length; }

    manifestOf(c: NetworkCall): string | null { return manifestUrl(c); }

    openManifest(c: NetworkCall): void {
        const url = manifestUrl(c);
        if (url) openUrl(url).catch(() => this.copy(url, 'Could not open it: URL copied'));
    }

    copyCurl(c: NetworkCall): void { this.copy(toCurl(c), 'cURL copied'); }

    /** The text of whatever viewer is open, for the Copy button beside its tabs. */
    viewText(c: NetworkCall, side: Side): string {
        switch (this.view(c, side)) {
            case 'headers': return this.headers(c, side).map(h => `${h[0]}: ${h[1]}`).join('\n');
            case 'query': return this.query(c).map(q => `${q[0]}=${q[1]}`).join('\n');
            case 'json': case 'jsontext': return this.json(c, side).text;
            case 'hex': return this.hex(c, side);
            case 'raw': return rawText(c, side);
            default: return this.body(c, side);
        }
    }

    clear(): void {
        this.trees.clear();
        this.lines = [];
        this.calls = [];
        this.selected = null;
        this.tracker = new NetworkTracker();
        this.cdp?.forget();
        this.refresh();
    }

    text(line: LogLine): string {
        return this.showSecrets ? line.raw : maskLine(line.raw);
    }

    header(name: string, value: string): string {
        return !this.showSecrets && isSecretHeader(name) ? '••••' : value;
    }

    private url(c: NetworkCall): URL | null {
        try { return new URL(c.url); } catch { return null; }
    }

    host(c: NetworkCall): string { return this.url(c)?.host ?? ''; }

    path(c: NetworkCall): string {
        const u = this.url(c);
        return u ? u.pathname + u.search : c.url;
    }

    /** `HH:MM:SS` of the call, from logcat's `MM-DD HH:MM:SS.mmm`. */
    start(c: NetworkCall): string { return c.time.split(' ')[1]?.split('.')[0] ?? c.time; }

    size(c: NetworkCall): string {
        const n = c.resBody.length;
        return !c.status ? '' : n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
    }

    /** Drags a splitter: the pointer's height inside `box` becomes that pane's share, kept between 15 and 80 percent. */
    drag(event: PointerEvent, which: 'listPct' | 'reqPct', box: HTMLElement): void {
        event.preventDefault();
        const rect = box.getBoundingClientRect();
        const move = (e: PointerEvent) => {
            this[which] = Math.min(80, Math.max(15, ((e.clientY - rect.top) / rect.height) * 100));
            this.cdr.detectChanges();
        };
        const up = () => {
            document.removeEventListener('pointermove', move);
            document.removeEventListener('pointerup', up);
        };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
    }
}
