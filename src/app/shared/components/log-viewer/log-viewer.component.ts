import {ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild} from '@angular/core';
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
import {CallKind, CURL_TAG, isSecretHeader, LogLine, maskLine, NetworkCall, NetworkTracker, parseLine} from './logcat';
import {
    callsToText, contentType, defaultView, hexDump, highlightJson, JsonNode, manifestUrl, nextRow, parseJson, queryParams, rawText, Side, Token, toCurl, View,
    VIEW_LABEL, viewsFor,
} from './viewers';

import {
    cellText, Column, ColumnKey, COLUMNS, gridTemplate, hostOf, menuPosition, nextSort, pathOf, resizedWidth, sizeOf, sortCalls, Sort, startOf,
} from './network-table';

const KEEP = 20000;
const KEEP_CALLS = 2000;
const MAX_PENDING = 50000;
const SHOWN = 1000;
const LEVELS = 'VDIWEF';

/** The right-click menu on a request: where it is drawn, the call it is for, and the column that was clicked. */
interface RowMenu { x: number; y: number; call: NetworkCall; col: ColumnKey }
const MENU_W = 230;
const MENU_H = 330;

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
    /** Network tab of a web TV: show one group of requests. */
    kind: CallKind | 'all' = 'all';
    readonly kinds: [CallKind | 'all', string][] =
        [['all', 'All'], ['api', 'API'], ['media', 'Media'], ['images', 'Images'], ['analytics', 'Analytics'], ['other', 'Other']];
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
    /** The columns with their widths, which the reader drags; and the header the list is sorted by, if any. */
    columns: Column[] = COLUMNS.map(c => ({...c}));
    sort: Sort | null = null;
    menu: RowMenu | null = null;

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
        const follow = atBottom && !(this.tab === 'network' && this.sort);
        this.refresh();
        this.cdr.detectChanges();
        const now = this.scroller?.nativeElement;
        if (now && follow) now.scrollTop = now.scrollHeight;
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
        this.visibleCalls = sortCalls(this.calls.filter(c => (this.kind === 'all' || c.kind === this.kind) && matchesQuery(`${c.method} ${c.url} ${c.status}`, q)), this.sort);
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
        const row = this.scroller?.nativeElement.querySelectorAll<HTMLElement>('.call')[i];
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

    reloadApp(): void {
        this.clear();
        this.cdp?.reload();
    }

    text(line: LogLine): string {
        return this.showSecrets ? line.raw : maskLine(line.raw);
    }

    header(name: string, value: string): string {
        return !this.showSecrets && isSecretHeader(name) ? '••••' : value;
    }

    host(c: NetworkCall): string { return hostOf(c); }
    path(c: NetworkCall): string { return pathOf(c); }
    start(c: NetworkCall): string { return startOf(c); }
    size(c: NetworkCall): string { return sizeOf(c); }

    get grid(): string { return gridTemplate(this.columns.map(c => c.width)); }
    get tableWidth(): number { return this.columns.reduce((sum, c) => sum + c.width, 0); }

    /** A click on a header: ascending, descending, then back to the order the requests came in. */
    sortBy(key: ColumnKey): void {
        this.sort = nextSort(this.sort, key);
        this.refresh();
    }

    ariaSort(key: ColumnKey): 'ascending' | 'descending' | 'none' {
        return this.sort?.key !== key ? 'none' : this.sort.dir === 'asc' ? 'ascending' : 'descending';
    }

    /** Drags the right border of a column; the table gets wider or narrower and scrolls sideways when it must. */
    resize(event: PointerEvent, col: Column): void {
        event.preventDefault();
        event.stopPropagation();
        const x0 = event.clientX;
        const w0 = col.width;
        const move = (e: PointerEvent) => {
            col.width = resizedWidth(w0, e.clientX - x0, col.min);
            this.cdr.detectChanges();
        };
        const up = () => {
            document.removeEventListener('pointermove', move);
            document.removeEventListener('pointerup', up);
        };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
    }

    /** Right-click on a request: selects it, as Charles does, and opens its menu at the pointer. */
    openMenu(c: NetworkCall, event: MouseEvent): void {
        event.preventDefault();
        const col = ((event.target as HTMLElement).closest('[data-col]') as HTMLElement | null)?.dataset['col'] as ColumnKey | undefined;
        this.selected = c;
        const at = menuPosition(event.clientX, event.clientY, MENU_W, MENU_H, window.innerWidth, window.innerHeight);
        this.menu = {...at, call: c, col: col ?? 'path'};
    }

    @HostListener('document:click')
    @HostListener('document:keydown.escape')
    @HostListener('window:blur')
    @HostListener('window:resize')
    closeMenu(): void { this.menu = null; }

    /** A right-click anywhere else closes the menu; the request rows, which handle theirs, have already prevented the default. */
    @HostListener('document:contextmenu', ['$event'])
    closeMenuOnOtherRightClick(e: MouseEvent): void { if (!e.defaultPrevented) this.menu = null; }

    /** Runs a menu entry and closes the menu. */
    act(what: 'url' | 'curl' | 'cell' | 'saveReq' | 'saveRes' | 'focus' | 'ignore' | 'manifest' | 'delete'): void {
        const m = this.menu;
        this.menu = null;
        if (!m) return;
        const c = m.call;
        switch (what) {
            case 'url': this.copy(c.url, 'URL copied'); break;
            case 'curl': this.copyCurl(c); break;
            case 'cell': this.copy(cellText(c, m.col), 'Copied'); break;
            case 'saveReq': this.saveBody(c, 'req'); break;
            case 'saveRes': this.saveBody(c, 'res'); break;
            case 'focus': this.search = this.host(c); this.refresh(); break;
            case 'ignore': this.ignoreHost(c); break;
            case 'manifest': this.openManifest(c); break;
            case 'delete': this.remove(c); break;
        }
    }

    /** Hides the call's host, with the same `-word` the filter box already understands. */
    private ignoreHost(c: NetworkCall): void {
        const host = this.host(c);
        if (!host) return;
        const word = `-${host}`;
        if (!this.search.split(/\s+/).includes(word)) this.search = `${this.search} ${word}`.trim();
        this.refresh();
    }

    /** Takes one request out of the list (and out of what Save log writes). */
    private remove(c: NetworkCall): void {
        this.calls = this.calls.filter(x => x !== c);
        this.trees.delete(`${c.id}req`);
        this.trees.delete(`${c.id}res`);
        if (this.selected === c) this.selected = null;
        this.refresh();
    }

    /** Save Request / Save Response: the body of the message, as it was logged, to a file the reader names. */
    private async saveBody(c: NetworkCall, side: Side): Promise<void> {
        const body = this.body(c, side);
        const who = (this.host(c) || 'request').replace(/[^\w.-]+/g, '_');
        try {
            const path = await showSaveDialog({defaultPath: `${who}_${side === 'req' ? 'request' : 'response'}_${c.id}.txt`});
            if (!path) return;
            await writeTextFile(path, this.showSecrets ? body : body.split('\n').map(maskLine).join('\n'));
            this.saved = `Saved to ${path}`;
        } catch (e) {
            this.saved = extractMessage(e, 'Could not save the file');
        }
        this.cdr.detectChanges();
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
