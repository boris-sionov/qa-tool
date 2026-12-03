import {Component, OnInit} from '@angular/core';
import {AdbService} from '../../../core/services/adb.service';
import {SpinnerComponent} from '../spinner/spinner.component';

/** This computer's address in the platform bar, so QA can see which network the TVs must be on. */
@Component({
    selector: 'app-host-ip',
    standalone: true,
    imports: [SpinnerComponent],
    template: `<span class="host-ip" title="This computer's address"><i class="bi bi-pc-display"></i>{{ ip ?? 'Offline' }}
      <button type="button" class="refresh" (click)="refresh()" [disabled]="loading" title="Check if the address changed" aria-label="Refresh address">
        @if (loading) { <app-spinner size="sm" tone="inherit"></app-spinner> } @else { <i class="bi bi-arrow-clockwise"></i> }
      </button></span>`,
    styles: [`
      .host-ip { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: #A8B8CC; white-space: nowrap; }
      .refresh { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0;
        background: none; border: 0; border-radius: 6px; color: inherit; cursor: pointer; }
      .refresh:hover:not(:disabled) { background: rgba(255, 255, 255, .08); color: #fff; }
    `],
})
export class HostIpComponent implements OnInit {
    ip: string | null = null;
    loading = false;

    constructor(private adb: AdbService) {}

    ngOnInit(): Promise<void> {
        return this.refresh();
    }

    async refresh(): Promise<void> {
        this.loading = true;
        // The lookup is instant; keep the spinner up long enough to be seen.
        [this.ip] = await Promise.all([this.adb.localIp().catch(() => null), new Promise(r => setTimeout(r, 700))]);
        this.loading = false;
    }
}
