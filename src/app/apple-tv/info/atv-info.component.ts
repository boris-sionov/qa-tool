import {Component, OnDestroy, OnInit} from '@angular/core';
import {NgClass} from '@angular/common';
import {NgbTooltip} from '@ng-bootstrap/ng-bootstrap';
import {Subscription} from 'rxjs';
import {AppleTvStateService} from '../apple-tv-state.service';
import {AppleTvService, AtvDevice, atvLabel} from '../apple-tv.service';
import {SharedModule} from '../../shared/shared.module';
import {PickerDevice} from '../../shared/components/device-picker/picker-device';
import {DeviceStatus} from '../../shared/components/device-list/device-list.component';
import {extractMessage} from '../../core/utils/error.utils';

interface InfoItem {
    label: string;
    value: string;
    icon: string;
    highlight?: boolean;
}

/** Name, model, tvOS, serial and UDID of the open Apple TV (`devicectl device info details`). */
@Component({
    selector: 'app-atv-info',
    standalone: true,
    imports: [SharedModule, NgClass, NgbTooltip],
    templateUrl: './atv-info.component.html',
    styleUrls: ['../../android-tv/info/android-tv-info.component.scss'],
})
export class AtvInfoComponent implements OnInit, OnDestroy {
    info: InfoItem[] = [];
    error: Error | null = null;
    loading = false;
    copySuccess = false;
    pickerDevices: PickerDevice[] = [];
    pickerStatuses: Record<string, DeviceStatus> = {};
    private loadedFor: string | null = null;
    private sub?: Subscription;

    constructor(public state: AppleTvStateService, private atv: AppleTvService) {}

    ngOnInit(): void {
        this.sub = this.state.changed$.subscribe(() => this.follow());
        this.follow();
    }

    ngOnDestroy(): void {
        this.sub?.unsubscribe();
    }

    get device(): AtvDevice | null {
        return this.state.current;
    }

    get chipStatus(): DeviceStatus {
        return this.device?.connected ? 'connected' : 'failed';
    }

    private follow(): void {
        this.pickerDevices = (this.state.devices ?? []).map(d => ({key: d.udid, name: d.name, address: atvLabel(d)}));
        this.pickerStatuses = Object.fromEntries((this.state.devices ?? []).map(d => [d.udid, d.connected ? 'connected' : 'failed']));
        const tv = this.device;
        if (!tv) {
            this.loadedFor = null;
        } else if (this.loadedFor !== tv.udid) {
            this.loadedFor = tv.udid;
            void this.load();
        }
    }

    async load(): Promise<void> {
        const udid = this.loadedFor;
        if (!udid) return;
        this.loading = true;
        this.error = null;
        try {
            const i = await this.atv.info(udid);
            if (udid !== this.loadedFor) return;
            this.info = [
                {label: 'Device Name', value: i.name, icon: 'bi-tv'},
                {label: 'Model', value: i.model, icon: 'bi-cpu', highlight: true},
                {label: 'tvOS Version', value: `${i.osVersion} (${i.osBuild})`, icon: 'bi-apple', highlight: true},
                {label: 'Serial Number', value: i.serial, icon: 'bi-upc'},
                {label: 'UDID', value: i.udid, icon: 'bi-fingerprint'},
            ];
            // The call woke an idle TV; the list still says it is not reachable until asked again.
            if (!this.device?.connected) void this.state.refresh();
        } catch (e) {
            if (udid === this.loadedFor) this.error = new Error(extractMessage(e, 'Failed to load device info'));
        } finally {
            this.loading = false;
        }
    }

    async copyDeviceInfo(): Promise<void> {
        const value = (label: string) => this.info.find(i => i.label === label)?.value ?? '';
        try {
            await navigator.clipboard.writeText(`Model: ${value('Model')}\ntvOS Version: ${value('tvOS Version')}`);
            this.copySuccess = true;
            setTimeout(() => this.copySuccess = false, 2000);
        } catch (err) {
            console.error('Failed to copy:', err);
        }
    }
}
