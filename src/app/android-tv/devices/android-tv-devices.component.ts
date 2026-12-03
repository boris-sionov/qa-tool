import {Component, OnInit, ViewChild} from '@angular/core';
import {Router} from '@angular/router';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {noop} from 'rxjs';
import {DeviceListComponent} from '../../shared/components/device-list/device-list.component';
import {ConnectionCheckService} from '../../core/services/connection-check.service';
import {AdbService} from '../../core/services/adb.service';
import {AdbStateService, deviceSerial, SavedDevice} from '../adb-state.service';
import {MessageDialogComponent} from '../../shared/components/message-dialog/message-dialog.component';
import {AndroidTvWizardComponent} from '../wizard/android-tv-wizard.component';
import {ScanDevicesComponent} from '../../shared/components/scan-devices/scan-devices.component';
import {atLeast} from '../../shared/at-least';
import {EditDeviceComponent} from '../../shared/components/edit-device/edit-device.component';

@Component({
    selector: 'app-android-tv-devices',
    templateUrl: './android-tv-devices.component.html',
    styleUrls: ['./android-tv-devices.component.scss'],
})
export class AndroidTvDevicesComponent implements OnInit {

    @ViewChild(DeviceListComponent) list?: DeviceListComponent;
    devices: SavedDevice[] = [];
    /** The header button whose action is running; it shows a spinner and the other buttons wait. */
    busyBtn: string | null = null;

    constructor(public state: AdbStateService, private adb: AdbService, private modalService: NgbModal, private router: Router,
                private checks: ConnectionCheckService) {}

    ngOnInit(): void {
        this.devices = this.state.getSavedDevices();
    }

    /** Checks the TV for real, shows the verdict and sets the row's dot to match. */
    private async check(dev: SavedDevice): Promise<void> {
        const verdict = await this.checks.androidTv(dev);
        this.list?.mark(dev, verdict.status);
        this.checks.show(this.modalService, dev.name, verdict);
    }

    /** What each header button does, by the key the template passes to `act()` (templates cannot take arrow functions). */
    private readonly actions: Record<string, (dev: SavedDevice) => unknown> = {
        add: () => this.openAddWizard(),
        scan: () => this.openScan(),
        disconnect: () => this.disconnectAll(),
        delete: () => this.removeAll(),
        'check-one': dev => this.check(dev),
        'disconnect-one': dev => this.disconnectOne(dev),
        'edit-one': dev => this.editDevice(dev),
        'remove-one': dev => this.removeDevice(dev),
    };

    /** `key` is an action name, plus `:<device>` for a card's own buttons so only that spinner turns. */
    async act(key: string, dev?: SavedDevice): Promise<void> {
        if (this.busyBtn) return;
        this.busyBtn = key;
        try {
            await atLeast(() => this.actions[key.split(':')[0]](dev as SavedDevice));
        } finally {
            this.busyBtn = null;
        }
    }

    async disconnectOne(dev: SavedDevice): Promise<void> {
        await this.adb.disconnect(deviceSerial(dev)).catch(noop);
        await this.state.scan();
    }

    /** Drops adb's connection to every saved TV, then re-checks them so the dots on the other pages are right. */
    async disconnectAll(): Promise<void> {
        await Promise.all(this.devices.map(d => this.adb.disconnect(deviceSerial(d)).catch(noop)));
        await this.state.scan();
    }

    openAddWizard(): void {
        const ref = this.modalService.open(AndroidTvWizardComponent, {
            size: 'lg', centered: true, scrollable: true,
        });
        ref.result.then(() => {
            this.devices = this.state.getSavedDevices();
        }).catch(noop);
    }

    /** Scan the network; a picked TV opens the add wizard on its form step with the IP filled in. */
    openScan(): void {
        ScanDevicesComponent.open(this.modalService, 'android-tv', this.devices.map(d => d.ip))
            .then(({ip, name}) => {
                const ref = this.modalService.open(AndroidTvWizardComponent, {
                    size: 'lg', centered: true, scrollable: true,
                });
                const instance = ref.componentInstance as AndroidTvWizardComponent;
                instance.ip = ip;
                instance.name = name ?? '';
                instance.currentStep = 2; // ADB already answers, so the enable-ADB guide is moot
                return ref.result;
            })
            .then(() => this.devices = this.state.getSavedDevices())
            .catch(noop);
    }

    /** Saves the new name / address in place. A new address drops adb's hold on the old one and re-checks the TVs. */
    private async replace(dev: SavedDevice, name: string, ip: string): Promise<void> {
        this.state.replaceDevice(dev, {...dev, name, ip});
        this.devices = this.state.getSavedDevices();
        if (ip !== dev.ip) {
            await this.adb.disconnect(deviceSerial(dev)).catch(noop); // the old address is no longer this TV
            void this.state.scan();
        }
    }

    /** A click on a row opens the TV: pick it and go to its apps, as on the Home stage. */
    openDevice(dev: SavedDevice): void {
        this.state.select(dev);
        void this.router.navigate(['/android-tv', 'apps']);
    }

    /** Everything saved is filled in; usually only the address changes, and no connection is needed for that. */
    editDevice(dev: SavedDevice): void {
        EditDeviceComponent.open(this.modalService, {
            name: dev.name,
            ip: dev.ip,
            takenIps: this.devices.filter(d => d !== dev).map(d => d.ip),
            save: ({name, ip}) => this.replace(dev, name, ip),
        }).then(() => this.devices = this.state.getSavedDevices()).catch(noop);
    }

    async removeDevice(dev: SavedDevice): Promise<void> {
        const confirm = MessageDialogComponent.open(this.modalService, {
            title: 'Remove Device',
            message: `Remove "${dev.name}" (${dev.ip})?`,
            positive: 'Remove', positiveStyle: 'danger', negative: 'Cancel', autofocus: 'negative',
        });
        if (!await confirm.result.catch(() => false)) return;
        await this.adb.disconnect(deviceSerial(dev)).catch(noop);
        this.state.removeDevice(dev);
        this.devices = this.state.getSavedDevices();
    }

    async removeAll(): Promise<void> {
        const saved = this.state.getSavedDevices();
        const confirm = MessageDialogComponent.open(this.modalService, {
            title: 'Delete All Devices',
            message: `Remove all ${saved.length} saved ${saved.length === 1 ? 'device' : 'devices'}? This cannot be undone.`,
            positive: 'Delete All', positiveStyle: 'danger', negative: 'Cancel', autofocus: 'negative',
        });
        if (!await confirm.result.catch(() => false)) return;
        await Promise.all(saved.map(d => this.adb.disconnect(deviceSerial(d)).catch(noop)));
        this.state.removeAllDevices();
        this.devices = [];
    }

    get selectedSerial(): string | null {
        const sel = this.state.selected$.value;
        return sel && deviceSerial(sel);
    }
}
