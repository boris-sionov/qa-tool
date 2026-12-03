import {Component, OnInit, ViewChild} from '@angular/core';
import {Router} from '@angular/router';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {noop} from 'rxjs';
import {extractMessage} from '../../core/utils/error.utils';
import {SdbService} from '../../core/services/sdb.service';
import {MessageDialogComponent} from '../../shared/components/message-dialog/message-dialog.component';
import {tizenSerial, TizenDevice, TizenStateService} from '../tizen-state.service';
import {DeviceListComponent} from '../../shared/components/device-list/device-list.component';
import {ConnectionCheckService} from '../../core/services/connection-check.service';
import {TizenRequirementsService} from '../tizen-requirements.service';
import {TizenWizardComponent} from '../wizard/tizen-wizard.component';
import {ScanDevicesComponent} from '../../shared/components/scan-devices/scan-devices.component';
import {atLeast} from '../../shared/at-least';
import {EditDeviceComponent} from '../../shared/components/edit-device/edit-device.component';

@Component({
    selector: 'app-tizen-devices',
    templateUrl: './tizen-devices.component.html',
    styleUrls: ['./tizen-devices.component.scss'],
})
export class TizenDevicesComponent implements OnInit {
    @ViewChild(DeviceListComponent) list?: DeviceListComponent;
    devices: TizenDevice[] = [];
    busy = false;
    /** The header button whose action is running; it shows a spinner and the other buttons wait. */
    busyBtn: string | null = null;

    constructor(
        public state: TizenStateService,
        private sdb: SdbService,
        private modalService: NgbModal,
        public requirements: TizenRequirementsService,
        private router: Router,
        private checks: ConnectionCheckService,
    ) {}

    ngOnInit(): void {
        this.devices = this.state.getSavedDevices();
    }

    /** Checks the TV for real, shows the verdict and sets the row's dot to match. */
    private async check(dev: TizenDevice): Promise<void> {
        const verdict = await this.checks.tizen(dev);
        this.list?.mark(dev, verdict.status);
        this.checks.show(this.modalService, dev.name, verdict);
    }

    /** What each header button does, by the key the template passes to `act()` (templates cannot take arrow functions). */
    private readonly actions: Record<string, (dev: TizenDevice) => unknown> = {
        add: () => this.openAddWizard(),
        scan: () => this.openScan(),
        requirements: () => this.requirements.open(),
        disconnect: () => this.disconnectAll(),
        'check-one': dev => this.check(dev),
        'disconnect-one': dev => this.sdb.disconnect(tizenSerial(dev)),
        'edit-one': dev => this.editDevice(dev),
        'remove-one': dev => this.removeDevice(dev),
    };

    /** `key` is an action name, plus `:<device>` for a card's own buttons so only that spinner turns. */
    async act(key: string, dev?: TizenDevice): Promise<void> {
        if (this.busyBtn) return;
        this.busyBtn = key;
        try {
            await atLeast(() => this.actions[key.split(':')[0]](dev as TizenDevice));
        } finally {
            this.busyBtn = null;
        }
    }

    /** `sdb disconnect`: frees every TV a local sdb server holds, and says which ones that were. */
    async disconnectAll(): Promise<void> {
        this.busy = true;
        try {
            const {running, devices} = await this.sdb.disconnectAll();
            const message = !running ? 'No sdb server is running on this computer, so nothing was holding a TV.'
                : devices.length === 0 ? 'The sdb server was running but holding no TV.'
                : `Disconnected ${devices.length} ${devices.length === 1 ? 'device' : 'devices'}:\n${devices.join('\n')}`;
            MessageDialogComponent.open(this.modalService, {title: 'Disconnect All', message, positive: 'Close'});
        } catch (e) {
            MessageDialogComponent.open(this.modalService, {
                title: 'Failed to disconnect', message: extractMessage(e, 'Failed to disconnect'), positive: 'Close',
            });
        } finally {
            this.busy = false;
        }
    }

    openAddWizard(): void {
        const ref = this.modalService.open(TizenWizardComponent, {
            size: 'lg', centered: true, scrollable: true,
        });
        ref.result.then(() => {
            this.devices = this.state.getSavedDevices();
        }).catch(noop);
    }

    /** Scan the network; a picked TV opens the add wizard with IP and name filled in. */
    openScan(): void {
        ScanDevicesComponent.open(this.modalService, 'tizen', this.devices.map(d => d.ip))
            .then(({ip, name, ready}) => {
                const ref = this.modalService.open(TizenWizardComponent, {
                    size: 'lg', centered: true, scrollable: true,
                });
                const instance = ref.componentInstance as TizenWizardComponent;
                instance.ip = ip;
                instance.name = name ?? '';
                // SDB already answers, so the enable-developer-mode guide is moot
                if (ready) instance.startStep = 2;
                return ref.result;
            })
            .then(() => this.devices = this.state.getSavedDevices())
            .catch(noop);
    }

    /** A click on a row opens the TV: pick it and go to its apps, as on the Home stage. */
    openDevice(dev: TizenDevice): void {
        this.state.select(dev);
        void this.router.navigate(['/tizen', 'apps']);
    }

    /** Everything saved is filled in; usually only the address changes. The certificate stays as it is unless asked. */
    editDevice(dev: TizenDevice): void {
        EditDeviceComponent.open(this.modalService, {
            name: dev.name,
            ip: dev.ip,
            takenIps: this.devices.filter(d => d !== dev).map(d => d.ip),
            save: async ({name, ip}) => this.state.replaceDevice(dev, {...dev, name, ip}),
            extra: {label: 'Signing certificate', icon: 'bi-shield-check', run: () => this.openCertificate()},
        }).then(() => this.devices = this.state.getSavedDevices()).catch(noop);
    }

    private openCertificate(): void {
        const ref = this.modalService.open(TizenWizardComponent, {size: 'lg', centered: true, scrollable: true});
        (ref.componentInstance as TizenWizardComponent).startStep = 3;
        ref.result.catch(noop);
    }

    async removeDevice(dev: TizenDevice): Promise<void> {
        const confirm = MessageDialogComponent.open(this.modalService, {
            title: 'Remove Device',
            message: `Remove "${dev.name}" (${tizenSerial(dev)})?`,
            positive: 'Remove',
            positiveStyle: 'danger',
            negative: 'Cancel',
            autofocus: 'negative',
        });
        if (!await confirm.result.catch(() => false)) return;
        await this.sdb.disconnect(tizenSerial(dev)).catch(noop);
        this.state.removeDevice(dev);
        this.devices = this.state.getSavedDevices();
    }

    get selectedSerial(): string | null {
        const sel = this.state.selected$.value;
        return sel && tizenSerial(sel);
    }
}
