import {Component, OnDestroy, OnInit} from '@angular/core';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {Subscription} from 'rxjs';
import {SdbService} from '../../core/services/sdb.service';
import {tizenSerial, TizenDevice, TizenStateService} from '../tizen-state.service';
import {PickerDevice} from '../../shared/components/device-picker/picker-device';
import {scanAndAddTizen} from '../wizard/scan-add';

interface InfoRow {
    label: string;
    value: string;
    icon: string;
    highlight?: boolean;
}

@Component({
    selector: 'app-tizen-info',
    templateUrl: './tizen-info.component.html',
    styleUrls: ['./tizen-info.component.scss'],
})
export class TizenInfoComponent implements OnInit, OnDestroy {

    device: TizenDevice | null = null;
    private devices: TizenDevice[] = [];
    pickerDevices: PickerDevice[] = [];
    info: InfoRow[] = [];
    loading = false;
    error?: Error;
    copySuccess = false;
    private sub?: Subscription;

    constructor(private sdb: SdbService, public state: TizenStateService, private modalService: NgbModal) {}

    ngOnInit(): void {
        this.loadDevices();
        this.sub = this.state.selected$.subscribe(dev => {
            this.device = dev;
            this.info = [];
            this.error = undefined;
            if (dev) this.loadInfo(dev);
        });
    }

    private loadDevices(): void {
        this.devices = this.state.getSavedDevices();
        this.pickerDevices = this.devices.map(d => ({key: tizenSerial(d), name: d.name, address: d.ip, port: d.port}));
    }

    /** The picker's Scan devices: find a TV on the network, add it, redraw the list. */
    async scanForTv(): Promise<void> {
        if (await scanAndAddTizen(this.modalService, this.devices.map(d => d.ip))) this.loadDevices();
    }

    ngOnDestroy(): void {
        this.sub?.unsubscribe();
    }

    async loadInfo(dev: TizenDevice): Promise<void> {
        this.loading = true;
        this.error = undefined;
        const serial = tizenSerial(dev);
        try {
            const basic = await this.sdb.getDeviceInfo(serial).catch(() => null);

            // The same cards as Android TV: the model and the OS stand out, the rest is the TV's name
            // and address.
            this.info = [
                {label: 'Device Name',   value: dev.name,               icon: 'bi-tv'},
                {label: 'Model',         value: basic?.model ?? '',     icon: 'bi-tag-fill', highlight: true},
                {label: 'Tizen Version', value: basic?.osVersion ?? '', icon: 'bi-display',  highlight: true},
                {label: 'IP Address',    value: dev.ip,                 icon: 'bi-router-fill'},
                // What the TV's certificate has to list to take a signed install.
                {label: 'DUID',          value: basic?.['duid'] ?? '',  icon: 'bi-fingerprint'},
            ];

        } catch (e) {
            this.error = e as Error;
        } finally {
            this.loading = false;
        }
    }

    /** A click on a row of the picker: open that TV. */
    pick(key: string): void {
        const device = this.devices.find(d => tizenSerial(d) === key);
        if (device) this.state.select(device);
    }

    async copyDeviceInfo(): Promise<void> {
        // As on Android TV: the two highlighted facts, nothing else.
        const model = this.info.find(i => i.label === 'Model')?.value || '';
        const tizen = this.info.find(i => i.label === 'Tizen Version')?.value || '';
        const text = `Model: ${model}\nTizen Version: ${tizen}`;
        try {
            await navigator.clipboard.writeText(text);
            this.copySuccess = true;
            setTimeout(() => this.copySuccess = false, 2000);
        } catch {}
    }
}
