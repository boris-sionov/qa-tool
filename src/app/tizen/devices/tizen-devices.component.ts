import {Component, OnInit} from '@angular/core';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {noop} from 'rxjs';
import {extractMessage} from '../../core/utils/error.utils';
import {SdbService} from '../../core/services/sdb.service';
import {MessageDialogComponent} from '../../shared/components/message-dialog/message-dialog.component';
import {tizenSerial, TizenDevice, TizenStateService} from '../tizen-state.service';
import {TizenRequirementsService} from '../tizen-requirements.service';
import {TizenWizardComponent} from '../wizard/tizen-wizard.component';
import {ScanDevicesComponent} from '../../shared/components/scan-devices/scan-devices.component';

@Component({
    selector: 'app-tizen-devices',
    templateUrl: './tizen-devices.component.html',
    styleUrls: ['./tizen-devices.component.scss'],
})
export class TizenDevicesComponent implements OnInit {
    devices: TizenDevice[] = [];
    busy = false;

    constructor(
        public state: TizenStateService,
        private sdb: SdbService,
        private modalService: NgbModal,
        public requirements: TizenRequirementsService,
    ) {}

    ngOnInit(): void {
        this.devices = this.state.getSavedDevices();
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

    selectDevice(dev: TizenDevice): void {
        this.state.select(dev);
        this.sdb.connect(tizenSerial(dev)).catch(noop);
    }

    editDevice(dev: TizenDevice): void {
        const ref = this.modalService.open(TizenWizardComponent, {
            size: 'lg', centered: true, scrollable: true,
        });
        const instance = ref.componentInstance as TizenWizardComponent;
        instance.name = dev.name;
        instance.ip = dev.ip;
        ref.result.then(() => {
            this.devices = this.state.getSavedDevices();
        }).catch(noop);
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

    isSelected(dev: TizenDevice): boolean {
        const selected = this.state.selected$.value;
        return !!selected && selected.ip === dev.ip && selected.port === dev.port;
    }
}
