import {Component, OnDestroy, OnInit} from '@angular/core';
import {Subscription} from 'rxjs';
import {VidaaService, VidaaState} from '../../core/services/vidaa.service';
import {PickerDevice} from '../../shared/components/device-picker/picker-device';
import {VidaaDevice, VidaaStateService} from '../vidaa-state.service';

@Component({
    selector: 'app-vidaa-info',
    templateUrl: './vidaa-info.component.html',
    styleUrls: ['./vidaa-info.component.scss'],
})
export class VidaaInfoComponent implements OnInit, OnDestroy {
    state!: VidaaState;
    device: VidaaDevice | null = null;
    pickerDevices: PickerDevice[] = [];
    private subs: Subscription[] = [];

    constructor(private vidaa: VidaaService, private saved: VidaaStateService) {}

    ngOnInit(): void {
        this.pickerDevices = this.saved.getSavedDevices()
            .map(d => ({key: d.ip, name: d.name, address: d.ip, port: d.port, lastConnected: d.lastConnected}));
        this.subs = [
            this.vidaa.state$.subscribe(s => this.state = s),
            this.saved.selected$.subscribe(d => this.device = d),
        ];
    }

    ngOnDestroy(): void {
        this.subs.forEach(s => s.unsubscribe());
    }

    pick(ip: string): void {
        this.saved.select(this.saved.getSavedDevices().find(d => d.ip === ip) ?? null);
    }

    back(): void {
        this.saved.select(null);
    }

    /** DevKit's TV_INFO, when it is about the TV on screen. */
    get devkit(): boolean {
        return this.state.connected && !!this.state.tvInfo
            && (!this.device || this.state.tvInfo['LAN IP'] === this.device.ip);
    }

    get rows(): [string, string][] {
        const saved: [string, string][] = this.device ? [['Name', this.device.name], ['IP', this.device.ip], ['MAC', this.device.mac]] : [];
        const info = this.devkit ? Object.entries(this.state.tvInfo!) : [];
        return [...saved, ...info.map(([k, v]): [string, string] => [k.trim(), String(v)])];
    }

    clearLog(): void {
        this.vidaa.clearLog();
    }
}
