import {Injectable} from '@angular/core';
import {Subject} from 'rxjs';
import {AppleTvService, AtvDevice} from './apple-tv.service';
import {extractMessage} from '../core/utils/error.utils';

/** How often devicectl is asked which Apple TVs are paired and connected. */
const POLL_MS = 5000;

/**
 * The Apple TVs paired with this Mac (in Xcode), polled while the Apple TV section is open, and the
 * one the Apps and Info pages show: only the one QA picked, while it is still paired.
 */
@Injectable({providedIn: 'root'})
export class AppleTvStateService {
    /** `null` until devicectl has answered once. */
    devices: AtvDevice[] | null = null;
    /** devicectl itself failed — usually no Xcode. */
    error: string | null = null;
    /** Fires after every poll and every change of selection. */
    readonly changed$ = new Subject<void>();
    private selected: string | null = null;
    private timer?: ReturnType<typeof setInterval>;
    /** Calls to devicectl in flight; one can take 30 s, far longer than the poll interval. */
    private running = 0;

    constructor(private service: AppleTvService) {}

    start(): void {
        if (this.timer) return;
        void this.refresh();
        // A slow devicectl must not pile up `xcrun` processes: the tick is skipped while one is still asking.
        this.timer = setInterval(() => { if (!this.running) void this.refresh(); }, POLL_MS);
    }

    stop(): void {
        clearInterval(this.timer);
        this.timer = undefined;
    }

    async refresh(): Promise<void> {
        this.running++;
        try {
            this.devices = await this.service.listDevices();
            this.error = null;
            if (this.selected && !this.devices.some(d => d.udid === this.selected)) this.selected = null;
        } catch (e) {
            this.error = extractMessage(e, 'Xcode did not answer');
        } finally {
            this.running--;
        }
        this.changed$.next();
    }

    get current(): AtvDevice | null {
        return (this.devices ?? []).find(d => d.udid === this.selected) ?? null;
    }

    select(udid: string | null): void {
        this.selected = udid;
        this.changed$.next();
    }
}
