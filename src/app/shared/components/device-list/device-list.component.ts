import {Component, EventEmitter, Input, OnChanges, Output, SimpleChanges} from '@angular/core';
import {ReachabilityService} from '../../../core/services/reachability.service';
import {orderDevices} from '../device-picker/picker-device';
import {SpinnerComponent} from '../spinner/spinner.component';
import {StatusDotComponent} from '../status-dot/status-dot.component';

export interface ListedDevice {
    name: string;
    ip: string;
    port: number;
    /** When it was last seen connected (ms since epoch). */
    lastConnected?: number;
}

/** What the list says about a device's connection; no entry means "nothing known yet". */
export type DeviceStatus = 'checking' | 'connected' | 'unauthorized' | 'failed';

export const serialOf = (d: ListedDevice): string => `${d.ip}:${d.port}`;

/**
 * The saved devices of a Manage page, one compact row each: status dot, name, address. A click on a
 * row emits `pick` (the page opens the device). On hover a row shows its own actions: Edit (the Edit
 * dialog, through `edit`), Check connection, Disconnect and Delete. Without `statuses` the list asks whether each
 * device's port answers.
 */
@Component({
    selector: 'app-device-list',
    standalone: true,
    imports: [SpinnerComponent, StatusDotComponent],
    templateUrl: './device-list.component.html',
    styleUrls: ['./device-list.component.scss'],
})
export class DeviceListComponent implements OnChanges {
    @Input() devices: ListedDevice[] = [];
    /** Status by `ip:port`. Without it the list probes the ports itself. */
    @Input() statuses?: Record<string, DeviceStatus>;
    /** Serial (`ip:port`) of the picked device, if any. */
    @Input() selected: string | null = null;
    /** The page's running action key; a row's buttons show a spinner for `<action>:<ip>` and wait for the rest. */
    @Input() busy: string | null = null;
    @Input() disconnectTitle = 'Disconnect';
    @Output() pick = new EventEmitter<ListedDevice>();
    @Output() edit = new EventEmitter<ListedDevice>();
    @Output() check = new EventEmitter<ListedDevice>();
    /** VIDAA: make the TV show a pairing PIN again. */
    @Output() pair = new EventEmitter<ListedDevice>();
    @Output() disconnect = new EventEmitter<ListedDevice>();
    @Output() remove = new EventEmitter<ListedDevice>();

    readonly serialOf = serialOf;
    private probed: Record<string, DeviceStatus> = {};
    /** What a Check connection found; it wins over the probe until the list is refreshed. */
    private checked: Record<string, DeviceStatus> = {};
    private signature = '';
    private seq = 0;

    constructor(private reach: ReachabilityService) {}

    /** Connected first, then the most recently connected. */
    get ordered(): ListedDevice[] {
        return orderDevices(this.devices, d => this.statusOf(d) === 'connected', d => d.lastConnected);
    }

    statusOf(d: ListedDevice): DeviceStatus | undefined {
        return this.checked[serialOf(d)] ?? (this.statuses ?? this.probed)[serialOf(d)];
    }

    /** Shows the result of a connection check on the device's dot. */
    mark(d: ListedDevice, status: DeviceStatus): void {
        this.checked = {...this.checked, [serialOf(d)]: status};
    }

    ngOnChanges(changes: SimpleChanges): void {
        if (changes['statuses']) this.checked = {}; // a fresh scan knows better than an older check
        if (!changes['devices'] || this.statuses) return;
        // A page may pass a fresh array every cycle; only a changed set of devices is probed again.
        const signature = this.devices.map(serialOf).join(',');
        if (signature === this.signature) return;
        this.signature = signature;
        void this.probe();
    }

    private async probe(): Promise<void> {
        const seq = ++this.seq;
        this.probed = {};
        const result = await this.reach.statuses(this.devices.map(d => ({key: serialOf(d), host: d.ip, port: d.port})));
        // The list changed while the probe ran: this answer is for devices that are no longer shown.
        if (seq === this.seq) this.probed = result;
    }
}
