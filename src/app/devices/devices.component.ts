import {Component, Inject, Optional, ViewChild} from '@angular/core';
import {DeviceManagerService} from "../core/services";
import {Observable} from "rxjs";
import {map} from "rxjs/operators";
import {Router} from "@angular/router";
import {Device, NewDevice} from "../types";
import {AsyncPipe} from "@angular/common";
import {NgbModal, NgbTooltipModule} from "@ng-bootstrap/ng-bootstrap";
import {AddDeviceModule} from "../add-device/add-device.module";
import {LgComponent} from "../lg/lg.component";
import {RemoveConfirmation, RemoveDeviceComponent} from "../remove-device/remove-device.component";
import {SharedModule} from "../shared/shared.module";
import {ScanDevicesComponent} from "../shared/components/scan-devices/scan-devices.component";
import {MessageDialogComponent} from "../shared/components/message-dialog/message-dialog.component";
import {EditDeviceComponent} from "../shared/components/edit-device/edit-device.component";
import {atLeast} from "../shared/at-least";
import {noop} from "rxjs";
import {ConnectionCheckService} from "../core/services/connection-check.service";
import {ListedDevice} from "../shared/components/device-list/device-list.component";
import {DeviceListComponent} from "../shared/components/device-list/device-list.component";
import {ManageHeaderComponent} from "../shared/components/manage-header/manage-header.component";

@Component({
    selector: 'app-devices',
    standalone: true,
    imports: [
        AsyncPipe,
        AddDeviceModule,
        NgbTooltipModule,
        SharedModule,
        DeviceListComponent,
        ManageHeaderComponent,
    ],
    templateUrl: './devices.component.html',
    styleUrl: './devices.component.scss'
})
export class DevicesComponent {
    @ViewChild(DeviceListComponent) list?: DeviceListComponent;
    public devices$: Observable<Device[] | null>;
    /** The saved TVs as the rows of `<app-device-list>`; a field, so `| async` keeps one subscription. */
    readonly rows$: Observable<ListedDevice[]>;
    private saved: Device[] = [];

    /** The header button whose action is running; it shows a spinner and the other buttons wait. */
    busyBtn: string | null = null;

    /** What each header button does, by the key the template passes to `act()` (templates cannot take arrow functions). */
    private readonly actions: Record<string, (arg: any) => unknown> = {
        add: () => this.addDevice(),
        scan: (devices: Device[] | null) => this.scanDevices(devices),
        disconnect: (devices: Device[] | null) => this.disconnectAll(devices),
        delete: (devices: Device[] | null) => this.deleteAll(devices),
        'check-one': (device: Device) => this.check(device),
        'disconnect-one': (device: Device) => this.deviceManager.disconnect(device.name),
        'edit-one': (device: Device) => this.editDevice(device),
        'remove-one': (device: Device) => this.deleteDevice(device),
    };

    /** `arg` is the saved list for the header buttons, one device for a card's own; `:<name>` in `key` picks its spinner. */
    async act(key: string, arg: Device[] | Device | null = null) {
        if (this.busyBtn) return;
        this.busyBtn = key;
        try {
            await atLeast(() => this.actions[key.split(':')[0]](arg));
        } finally {
            this.busyBtn = null;
        }
    }

    constructor(
        @Optional() @Inject(LgComponent) public lg: LgComponent,
        public deviceManager: DeviceManagerService,
        private modals: NgbModal,
        private router: Router,
        private checks: ConnectionCheckService,
    ) {
        this.devices$ = deviceManager.devices$;
        this.rows$ = deviceManager.devices$.pipe(map(list => {
            this.saved = list ?? [];
            return this.saved.map(d => ({name: d.name, ip: d.host, port: d.port}));
        }));
    }

    /** Checks the TV for real, shows the verdict and sets the row's dot to match. */
    private async check(device: Device) {
        const verdict = await this.checks.lg(device);
        this.list?.mark({name: device.name, ip: device.host, port: device.port}, verdict.status);
        this.checks.show(this.modals, device.name, verdict);
    }

    /** The saved TV behind a row. */
    deviceOf(row: ListedDevice): Device {
        return this.saved.find(d => d.name === row.name)!;
    }

    /** A click on a row opens the TV: pick it and go to its apps, as on the Home stage. */
    openDevice(row: ListedDevice): void {
        this.deviceManager.select(row.name);
        void this.router.navigate(['/lg', 'apps']);
    }

    editByRow(row: ListedDevice): void {
        void this.editDevice(this.deviceOf(row));
    }

    async deleteDevice(device: Device) {
        let answer: RemoveConfirmation;
        try {
            let a = await RemoveDeviceComponent.confirm(this.modals, device);
            if (!a) {
                return;
            }
            answer = a;
        } catch (e) {
            return;
        }
        await this.deviceManager.removeDevice(device.name, answer.deleteSshKey);
    }

    /** Closes the SSH connection the app keeps open to each saved TV. */
    async disconnectAll(devices: Device[] | null) {
        await Promise.all((devices ?? []).map(d => this.deviceManager.disconnect(d.name).catch(noop)));
    }

    /** Removes every saved TV. Their SSH keys stay on disk: the single-device dialog is where a key is deleted. */
    async deleteAll(devices: Device[] | null) {
        const saved = devices ?? [];
        const confirm = MessageDialogComponent.open(this.modals, {
            title: 'Delete All Devices',
            message: `Remove all ${saved.length} saved ${saved.length === 1 ? 'device' : 'devices'}? This cannot be undone.`,
            positive: 'Delete All', positiveStyle: 'danger', negative: 'Cancel', autofocus: 'negative',
        });
        if (!await confirm.result.catch(() => false)) return;
        for (const d of saved) await this.deviceManager.removeDevice(d.name, false);
    }

    /** The same dialog as on the other platforms; LG's own editor (passphrase included) sits inside it. */
    async editDevice(old: Device) {
        await EditDeviceComponent.open(this.modals, {
            name: old.name,
            ip: old.host,
            lgDevice: old,
            save: async (device: NewDevice) => {
                if (old.name !== device.name) await this.deviceManager.removeDevice(old.name, false);
                await this.deviceManager.addDevice(device);
            },
        }).catch(noop);
    }

    addDevice() {
        this.lg?.openSetupDevice(true);
    }

    /** Scan the network; a picked TV opens the add wizard with its address filled in. */
    async scanDevices(saved: Device[] | null) {
        const scanned = await ScanDevicesComponent.open(this.modals, 'webos', (saved ?? []).map(d => d.host))
            .catch(noop);
        if (scanned) this.lg?.openSetupDevice(true, scanned);
    }
}
