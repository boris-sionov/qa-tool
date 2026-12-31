import {Component, OnInit, ViewChild} from '@angular/core';
import {Router} from '@angular/router';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {open as showOpenDialog, save as showSaveDialog} from '@tauri-apps/plugin-dialog';
import {noop} from 'rxjs';
import {ConnectionCheckService} from '../../core/services/connection-check.service';
import {errorMessage, VidaaService} from '../../core/services/vidaa.service';
import {atLeast} from '../../shared/at-least';
import {DeviceListComponent, serialOf} from '../../shared/components/device-list/device-list.component';
import {EditDeviceComponent} from '../../shared/components/edit-device/edit-device.component';
import {MessageDialogComponent} from '../../shared/components/message-dialog/message-dialog.component';
import {VIDAA_PORT, VidaaDevice, VidaaStateService} from '../vidaa-state.service';
import {addVidaa, scanAndAddVidaa} from '../wizard/scan-add';

@Component({
    selector: 'app-vidaa-devices',
    templateUrl: './vidaa-devices.component.html',
    styleUrls: ['../../tizen/devices/tizen-devices.component.scss'],
})
export class VidaaDevicesComponent implements OnInit {
    @ViewChild(DeviceListComponent) list?: DeviceListComponent;
    devices: VidaaDevice[] = [];
    /** The button whose action is running; it shows a spinner and the other buttons wait. */
    busyBtn: string | null = null;

    constructor(
        public state: VidaaStateService,
        private vidaa: VidaaService,
        private modals: NgbModal,
        private router: Router,
        private checks: ConnectionCheckService,
    ) {}

    ngOnInit(): void {
        this.redraw();
    }

    get selectedSerial(): string | null {
        const sel = this.state.selected$.value;
        return sel && serialOf(sel);
    }

    private redraw(): void {
        this.devices = this.state.getSavedDevices();
    }

    private readonly actions: Record<string, (dev: VidaaDevice) => unknown> = {
        add: () => this.openAddWizard(),
        scan: () => scanAndAddVidaa(this.modals, this.devices.map(d => d.ip)).then(() => this.redraw()),
        certificate: () => addVidaa(this.modals, {step: 4, certificateOnly: true}),
        export: () => this.exportFile(),
        import: () => this.importFile(),
        'remove-all': () => this.removeAll(),
        'check-one': dev => this.check(dev),
        'pair-one': dev => this.pairAgain(dev),
        'remove-one': dev => this.removeDevice(dev),
    };

    /** `key` is an action name, plus `:<device>` for a row's own buttons so only that spinner turns. */
    async act(key: string, dev?: VidaaDevice): Promise<void> {
        if (this.busyBtn) return;
        this.busyBtn = key;
        try {
            await atLeast(() => this.actions[key.split(':')[0]](dev as VidaaDevice));
        } finally {
            this.busyBtn = null;
        }
    }

    openAddWizard(): void {
        void addVidaa(this.modals).then(() => this.redraw());
    }

    /** Straight to the PIN; without a certificate on this computer it is asked for first. */
    private async pairAgain({name, ip, mac}: VidaaDevice): Promise<void> {
        const step = this.state.certPath && this.state.keyPath ? 5 : 4;
        await addVidaa(this.modals, {name, ip, mac, step, pairOnly: true});
        this.redraw();
    }

    openDevice(dev: VidaaDevice): void {
        this.state.select(dev);
        void this.router.navigate(['/vidaa', 'apps']);
    }

    editDevice(dev: VidaaDevice): void {
        EditDeviceComponent.open(this.modals, {
            name: dev.name,
            ip: dev.ip,
            takenIps: this.devices.filter(d => d !== dev).map(d => d.ip),
            save: async ({name, ip}) => this.state.replaceDevice(dev, {...dev, name, ip}),
        }).then(() => this.redraw()).catch(noop);
    }

    private async check(dev: VidaaDevice): Promise<void> {
        const verdict = await this.checks.vidaa(dev, this.state.mqttSettings(dev));
        this.list?.mark(dev, verdict.status);
        this.checks.show(this.modals, dev.name, verdict);
    }

    private async exportFile(): Promise<void> {
        const {certPath, keyPath} = this.state;
        if (!certPath || !keyPath || !this.devices.length) {
            this.tell('Nothing to export', 'Add a TV first: the file holds the saved TVs and the certificate.');
            return;
        }
        if (!await this.confirm('Export connection',
            'The file holds the client certificate, its private key and the TV pairings. Anyone who has it can control these TVs. Keep it private; never put it in git or a shared chat.',
            'Export')) return;
        const path = await showSaveDialog({defaultPath: 'vidaa-connection.json', filters: [{name: 'VIDAA connection', extensions: ['json']}]});
        if (!path) return;
        try {
            const tvs = this.devices.map(({name, ip, mac}) => ({name, ip, mac}));
            await this.vidaa.exportConnection(path, certPath, keyPath, tvs);
            this.tell('Connection exported', path);
        } catch (e) {
            this.tell('Export failed', errorMessage(e));
        }
    }

    async importFile(): Promise<void> {
        const path = await showOpenDialog({title: 'VIDAA connection file', filters: [{name: 'VIDAA connection', extensions: ['json']}]});
        if (typeof path !== 'string') return;
        try {
            const {certPath, keyPath, tvs} = await this.vidaa.importConnection(path);
            this.state.setCertificate(certPath, keyPath);
            for (const tv of tvs) this.state.saveDevice({...tv, port: VIDAA_PORT});
            this.redraw();
            this.tell('Connection imported', `${tvs.length} ${tvs.length === 1 ? 'TV' : 'TVs'} ready, no pairing needed.`);
        } catch (e) {
            this.tell('Import failed', errorMessage(e));
        }
    }

    private async removeDevice(dev: VidaaDevice): Promise<void> {
        if (!await this.confirm('Remove Device', `Remove "${dev.name}" (${dev.ip})?`, 'Remove')) return;
        this.state.removeDevice(dev);
        this.redraw();
    }

    private async removeAll(): Promise<void> {
        if (!await this.confirm('Delete all', `Remove all ${this.devices.length} saved TVs?`, 'Delete all')) return;
        this.state.removeAll();
        this.redraw();
    }

    private confirm(title: string, message: string, positive: string): Promise<boolean> {
        return MessageDialogComponent.open(this.modals, {
            title, message, positive, positiveStyle: 'danger', negative: 'Cancel', autofocus: 'negative',
        }).result.catch(() => false);
    }

    private tell(title: string, message: string): void {
        MessageDialogComponent.open(this.modals, {title, message, positive: 'Close'});
    }
}
