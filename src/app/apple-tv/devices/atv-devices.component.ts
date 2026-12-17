import {Component, OnDestroy, OnInit, ViewChild} from '@angular/core';
import {ActivatedRoute, Router} from '@angular/router';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {Subscription} from 'rxjs';
import {AppleTvStateService} from '../apple-tv-state.service';
import {AtvDevice, atvLabel} from '../apple-tv.service';
import {AtvPairDialogComponent} from '../pair-dialog/atv-pair-dialog.component';
import {DeviceListComponent, DeviceStatus, ListedDevice, serialOf} from '../../shared/components/device-list/device-list.component';
import {ManageHeaderComponent} from '../../shared/components/manage-header/manage-header.component';
import {EmptyStateComponent} from '../../shared/components/empty-state/empty-state.component';
import {SharedModule} from '../../shared/shared.module';
import {ExternalLinkDirective} from '../../shared/directives/external-link.directive';
import {ConnectionCheckService} from '../../core/services/connection-check.service';
import {atLeast} from '../../shared/at-least';

/** The Apple TVs paired with this Mac in Xcode. There is nothing to edit or delete here: the pairing is Xcode's. */
@Component({
    selector: 'app-atv-devices',
    standalone: true,
    imports: [ManageHeaderComponent, DeviceListComponent, EmptyStateComponent, SharedModule, ExternalLinkDirective],
    templateUrl: './atv-devices.component.html',
    styleUrls: ['../../android-tv/devices/android-tv-devices.component.scss'],
})
export class AtvDevicesComponent implements OnInit, OnDestroy {
    rows: ListedDevice[] = [];
    statuses: Record<string, DeviceStatus> = {};
    /** Which row's check is running (`check-one:<row address>`), so only that spinner turns. */
    busyBtn: string | null = null;
    @ViewChild(DeviceListComponent) list?: DeviceListComponent;
    private byRow = new Map<string, AtvDevice>();
    private sub?: Subscription;

    constructor(public state: AppleTvStateService, private modalService: NgbModal, private router: Router, private route: ActivatedRoute,
                private checks: ConnectionCheckService) {}

    ngOnInit(): void {
        this.sub = this.state.changed$.subscribe(() => this.redraw());
        this.redraw();
    }

    ngOnDestroy(): void {
        this.sub?.unsubscribe();
    }

    get xcodeError(): Error | null {
        return this.state.error && this.state.devices === null ? new Error(this.state.error) : null;
    }

    get subtitle(): string {
        const n = this.state.devices?.length;
        return n === undefined ? 'Looking for Apple TVs…' : `${n} paired with this Mac`;
    }

    // shortcut: ListedDevice needs ip/port; an Apple TV has a UDID, so `ip` carries the model line and port is 0. Give ListedDevice a key field if a third tool-driven platform appears.
    private redraw(): void {
        this.byRow.clear();
        this.statuses = {};
        this.rows = (this.state.devices ?? []).map(d => {
            const row: ListedDevice = {name: d.name, ip: atvLabel(d), port: 0};
            this.byRow.set(serialOf(row), d);
            this.statuses[serialOf(row)] = d.connected ? 'connected' : 'failed';
            return row;
        });
    }

    act(key: string): void {
        if (key === 'add') this.openPairing();
    }

    openPairing(): void {
        const ref = this.modalService.open(AtvPairDialogComponent, {centered: true});
        ref.result.then((tv: AtvDevice) => this.open(tv), () => undefined);
    }

    /** Asks the TV for real, shows the verdict and sets the row's dot to match. */
    async check(row: ListedDevice): Promise<void> {
        const tv = this.byRow.get(serialOf(row));
        if (!tv || this.busyBtn) return;
        this.busyBtn = 'check-one:' + row.ip;
        try {
            const verdict = await atLeast(() => this.checks.appleTv(tv));
            this.list?.mark(row, verdict.status);
            this.checks.show(this.modalService, tv.name, verdict);
        } finally {
            this.busyBtn = null;
        }
    }

    openRow(row: ListedDevice): void {
        const tv = this.byRow.get(serialOf(row));
        if (tv) this.open(tv);
    }

    private open(tv: AtvDevice): void {
        this.state.select(tv.udid);
        void this.router.navigate(['../apps'], {relativeTo: this.route});
    }
}
