import {ChangeDetectorRef, Component, ElementRef, OnDestroy, ViewChild} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {save as showSaveDialog} from '@tauri-apps/plugin-dialog';
import {writeTextFile} from '@tauri-apps/plugin-fs';
import {AdbService} from '../../../core/services/adb.service';
import {extractMessage} from '../../../core/utils/error.utils';
import {parseLine} from '../log-viewer/logcat';

const SHOWN = 500;

/** What to keep when a recorded log is saved. */
export interface LogFilter {
    /** Parts of process names, in any case; empty keeps every process. */
    processes: string[];
    /** `default` drops Debug and Info, `error` keeps only Error and Fault. */
    minLevel: 'all' | 'default' | 'error';
    /** A text the line has to contain, in any case. */
    text: string;
    /** Starts of `<subsystem>:<category>`, in any case; empty keeps every part of the system. */
    topics: string[];
}

/** One choice of which part of the system to keep (everything, the network, …). */
export interface LogView {
    label: string;
    /** Empty means everything. */
    topics: string[];
}

/** One choice of which processes to keep. */
export interface LogScope {
    label: string;
    /** Empty means every process. */
    processes: string[];
}

/** Where the lines come from; `null` means the stream ended. */
export interface LogSource {
    start(onLine: (line: string | null) => void): Promise<void>;
    /** Ends the collection and discards it. */
    stop(): Promise<void>;
    /**
     * For a source that records and has no live lines (Apple TV): ends the recording and writes the
     * log to `path` itself, keeping what `filter` lets through, so a long session never has to cross
     * into the page. Resolves with how many lines were kept of how many.
     */
    finish?(path: string, filter: LogFilter): Promise<{kept: number; total: number}>;
}

/** Collects the whole log of a TV or a phone for one bug: clear it, let QA reproduce, then save everything that came in. */
@Component({
    selector: 'app-collect-logs',
    templateUrl: './collect-logs.component.html',
    styleUrls: ['./collect-logs.component.scss'],
})
export class CollectLogsComponent implements OnDestroy {
    @ViewChild('scroller') scroller?: ElementRef<HTMLElement>;

    serial = '';
    deviceName = '';
    /** What the device is called in the dialog's text: 'TV' or 'phone'. */
    kind: 'TV' | 'phone' = 'TV';
    /** Another device's log (Apple TV); without one, adb logcat of `serial`, cleared first. */
    source?: LogSource;
    /** Whether starting clears the device's log; a source that only streams new lines does not. */
    clearsLog = true;
    /** Middle part of the saved file's name. */
    fileTag = 'logcat';
    /** For a recording source: which processes the saved file may hold. The first is the default. */
    scopes: LogScope[] = [];
    scope = 0;
    /** For a recording source: which part of the system to keep (the network, …). The first is the default. */
    views: LogView[] = [];
    view = 0;
    /** What the saved file keeps by level, and the text a line has to contain. */
    level: LogFilter['minLevel'] = 'all';
    text = '';
    /** How much the last save kept, for the page that opened the dialog to tell QA. */
    saved?: {kept: number; total: number};
    phase: 'ask' | 'live' = 'ask';
    /** The source has been asked to start and has not answered yet (an Apple TV's first recording can take a minute). */
    starting = false;
    error = '';
    saving = false;
    count = 0;
    shown: {raw: string; level: string}[] = [];

    // shortcut: every line is kept in memory so the saved file is complete — fine for a bug session of minutes, not hours.
    private all: string[] = [];
    private dirty = false;
    private timer?: ReturnType<typeof setInterval>;

    constructor(public modal: NgbActiveModal, private adb: AdbService, private cdr: ChangeDetectorRef) {}

    ngOnDestroy(): void {
        clearInterval(this.timer);
        this.logSource.stop().catch(() => {});
    }

    private get logSource(): LogSource {
        return this.source ?? {start: l => this.adb.logcatStart(this.serial, '', l, true), stop: () => this.adb.logcatStop()};
    }

    async start(): Promise<void> {
        this.error = '';
        this.phase = 'live';
        this.starting = true;
        this.timer = setInterval(() => this.flush(), 250);
        try {
            await this.logSource.start(l => {
                if (l === null) this.error ||= `The log stream ended — the ${this.kind} may have gone offline.`;
                else { this.all.push(l); this.dirty = true; }
            });
        } catch (e) {
            clearInterval(this.timer);
            this.error = extractMessage(e, 'Could not start collecting logs');
            this.phase = 'ask';
        } finally {
            this.starting = false;
        }
        this.cdr.detectChanges();
    }

    private flush(): void {
        if (!this.dirty) return;
        this.dirty = false;
        const el = this.scroller?.nativeElement;
        const atBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        this.count = this.all.length;
        this.shown = this.all.slice(-SHOWN).map(raw => ({raw, level: parseLine(raw)?.level ?? ''}));
        this.cdr.detectChanges();
        const now = this.scroller?.nativeElement;
        if (now && atBottom) now.scrollTop = now.scrollHeight;
    }

    /** What the controls say to keep. */
    filter(): LogFilter {
        return {processes: this.scopes[this.scope]?.processes ?? [], minLevel: this.level, text: this.text.trim(),
            topics: this.views[this.view]?.topics ?? []};
    }

    pickScope(event: Event): void {
        this.scope = Number((event.target as HTMLSelectElement).value);
    }

    pickView(event: Event): void {
        this.view = Number((event.target as HTMLSelectElement).value);
    }

    pickLevel(event: Event): void {
        this.level = (event.target as HTMLSelectElement).value as LogFilter['minLevel'];
    }

    typeText(event: Event): void {
        this.text = (event.target as HTMLInputElement).value;
    }

    /** Ends the collection and asks where to save it; cancelling the save keeps the collection running. */
    async finish(): Promise<void> {
        this.error = '';
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
        const path = await showSaveDialog({defaultPath: `${this.deviceName || (this.kind === 'TV' ? 'android-tv' : 'phone')}_${this.fileTag}_${stamp}.txt`});
        if (!path) return;
        this.saving = true;
        try {
            if (this.source?.finish) this.saved = await this.source.finish(path, this.filter());
            else await writeTextFile(path, this.all.join('\n') + '\n');
            this.modal.close(path);
        } catch (e) {
            this.error = extractMessage(e, 'Could not save the log');
            this.saving = false;
        }
    }
}
