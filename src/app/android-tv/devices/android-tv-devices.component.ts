import {Component, OnInit} from '@angular/core';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {noop} from 'rxjs';
import {AdbService} from '../../core/services/adb.service';
import {AdbStateService, deviceSerial, SavedDevice} from '../adb-state.service';
import {MessageDialogComponent} from '../../shared/components/message-dialog/message-dialog.component';
import {AndroidTvWizardComponent} from '../wizard/android-tv-wizard.component';
import {ScanDevicesComponent} from '../../shared/components/scan-devices/scan-devices.component';

@Component({
    selector: 'app-android-tv-devices',
    templateUrl: './android-tv-devices.component.html',
    styleUrls: ['./android-tv-devices.component.scss'],
})
export class AndroidTvDevicesComponent implements OnInit {

    devices: SavedDevice[] = [];

    constructor(public state: AdbStateService, private adb: AdbService, private modalService: NgbModal) {}

    ngOnInit(): void {
        this.devices = this.state.getSavedDevices();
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

    editDevice(dev: SavedDevice): void {
        const ref = this.modalService.open(AndroidTvWizardComponent, {
            size: 'lg', centered: true, scrollable: true,
        });
        const instance = ref.componentInstance as AndroidTvWizardComponent;
        instance.editMode = true;
        instance.name = dev.name;
        instance.ip = dev.ip;
        instance.editIp = dev.ip;
        ref.result.then(() => {
            this.devices = this.state.getSavedDevices();
        }).catch(noop);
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
