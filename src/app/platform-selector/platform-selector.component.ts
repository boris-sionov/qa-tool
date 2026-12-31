import {AppConfig} from '../../environments/environment';
import {Component, OnDestroy, OnInit} from '@angular/core';
import {Subscription} from 'rxjs';
import {Router} from '@angular/router';
import {APP_VERSION} from '../core/build-info';
import {Release, UpdateService} from '../core/services/update.service';
import {SemVer} from 'semver';
import {AdbStateService, deviceSerial} from '../android-tv/adb-state.service';
import {TizenStateService, tizenSerial} from '../tizen/tizen-state.service';
import {PhoneStateService} from '../android-phone/phone-state.service';
import {AppleTvStateService} from '../apple-tv/apple-tv-state.service';
import {atvLabel} from '../apple-tv/apple-tv.service';
import {VidaaStateService} from '../vidaa/vidaa-state.service';
import {DeviceManagerService} from '../core/services/device-manager.service';
import {ReachabilityService} from '../core/services/reachability.service';
import {PickerDevice} from '../shared/components/device-picker/picker-device';
import {DeviceStatus} from '../shared/components/device-list/device-list.component';
import {AVAILABLE_PLATFORMS, PlatformId, PlatformInfo} from '../shared/platforms';

type Icon = 'apps' | 'info' | 'tv' | 'usb';

interface Action {
    label: string;
    hint: string;
    icon: Icon;
    path: string;
}

/** What the stage offers for a platform; its name, logo and colours come from `PLATFORMS`. */
interface Stage {
    /** The big button: opens the apps page. */
    primary: {label: string; icon: Icon};
    actions: Action[];
    /** Shown instead of a saved-device list. */
    note?: string;
}

const manage: Action = {label: 'Manage devices', hint: 'Scan, add or remove a TV', icon: 'tv', path: 'devices'};
const open = {label: 'Choose a device', icon: 'apps' as Icon};

const STAGES: Record<PlatformId, Stage> = {
    'android-tv': {primary: open, actions: [manage, {label: 'Device info', hint: 'Model, build, storage', icon: 'info', path: 'info'}]},
    lg: {primary: open, actions: [manage, {label: 'Device info', hint: 'webOS, model, year', icon: 'info', path: 'info'}]},
    tizen: {primary: open, actions: [manage, {label: 'Device info', hint: 'Tizen, model, year', icon: 'info', path: 'info'}]},
    vidaa: {primary: open, actions: [manage, {label: 'Device info', hint: 'TV info and DevKit log', icon: 'info', path: 'info'}]},
    'android-phone': {
        primary: open,
        actions: [
            {label: 'Phones', hint: 'Phones connected by USB', icon: 'usb', path: 'devices'},
            {label: 'Phone info', hint: 'Model, Android, battery', icon: 'info', path: 'info'},
        ],
    },
    'apple-tv': {
        primary: open,
        actions: [
            {label: 'Manage devices', hint: 'Apple TVs paired in Xcode', icon: 'tv', path: 'devices'},
            {label: 'Device info', hint: 'Model, tvOS, serial', icon: 'info', path: 'info'},
        ],
    },
};

@Component({
    selector: 'app-platform-selector',
    templateUrl: './platform-selector.component.html',
    styleUrls: ['./platform-selector.component.scss']
})
export class PlatformSelectorComponent implements OnInit, OnDestroy {
    readonly appName = AppConfig.appName;
    readonly appVersion = APP_VERSION;
    readonly minimal = AppConfig.minimal;
    /** Android Phone is left out of QA Tool Lite. */
    /** The platform shown on the stage; none means the overview. */
    current: PlatformInfo | null = null;
    readonly platforms = AVAILABLE_PLATFORMS;
    update: { release: Release, version: SemVer } | null = null;

    constructor(private router: Router, private updates: UpdateService,
                private adb: AdbStateService, private tizen: TizenStateService,
                private phones: PhoneStateService, private appleTvs: AppleTvStateService, private lg: DeviceManagerService,
                private reach: ReachabilityService, private vidaa: VidaaStateService) {
    }

    ngOnInit(): void {
        this.updates.availableUpdate().then(u => this.update = u);
    }

    ngOnDestroy(): void {
        this.liveSub?.unsubscribe();
    }

    get stage(): Stage {
        return STAGES[this.current!.id];
    }

    select(p: PlatformInfo | null): void {
        this.current = p;
        this.loadDevices();
    }

    /** Saved devices of the current platform. Android TV, Samsung, LG and VIDAA keep a list the home page can read, Apple TV lists what Xcode has paired; phones are plugged in, not saved. */
    devices: PickerDevice[] | null = null;
    /** The dot of each saved device: whether its port answers. */
    statuses: Record<string, DeviceStatus> = {};
    private liveSub?: Subscription;
    private probeSeq = 0;

    private loadDevices(): void {
        this.liveSub?.unsubscribe();
        this.liveSub = undefined;
        switch (this.current?.id) {
            case 'android-tv':
                this.show(this.adb.getSavedDevices().map(d => ({key: deviceSerial(d), name: d.name, address: d.ip, port: d.port})));
                break;
            case 'tizen':
                this.show(this.tizen.getSavedDevices().map(d => ({key: tizenSerial(d), name: d.name, address: d.ip, port: d.port})));
                break;
            case 'vidaa':
                this.show(this.vidaa.getSavedDevices().map(d => ({key: d.ip, name: d.name, address: d.ip, port: d.port})));
                break;
            case 'lg':
                this.liveSub = this.lg.pickerDevices$.subscribe(list => this.show(list));
                break;
            case 'apple-tv':
                // The list is Xcode's, so ask devicectl now (the section's own polling starts only once it is open).
                this.liveSub = this.appleTvs.changed$.subscribe(() => this.showAppleTvs());
                this.showAppleTvs();
                void this.appleTvs.refresh();
                break;
            default: this.devices = null;
        }
    }

    /** The paired Apple TVs: a dot from devicectl's own answer, no port to probe. */
    private showAppleTvs(): void {
        const tvs = this.appleTvs.devices;
        this.probeSeq++;
        this.devices = tvs && tvs.map(d => ({key: d.udid, name: d.name, address: atvLabel(d)}));
        this.statuses = Object.fromEntries((tvs ?? []).map(d => [d.udid, d.connected ? 'connected' : 'failed' as DeviceStatus]));
    }

    private show(list: PickerDevice[]): void {
        this.devices = list;
        this.statuses = {};
        const seq = ++this.probeSeq;
        const targets = list.filter(d => d.port).map(d => ({key: d.key, host: d.address, port: d.port!}));
        // The platform changed while the probe ran: its answer is for devices no longer shown.
        void this.reach.statuses(targets).then(result => { if (seq === this.probeSeq) this.statuses = result; });
    }

    /** The big button: open the platform's apps page with no device picked, so QA chooses from the list. */
    chooseDevice(): void {
        switch (this.current!.id) {
            case 'android-tv': this.adb.select(null); break;
            case 'tizen': this.tizen.select(null); break;
            case 'lg': this.lg.select(null); break;
            case 'vidaa': this.vidaa.select(null); break;
            case 'android-phone': this.phones.select(null); break;
            case 'apple-tv': this.appleTvs.select(null); break;
        }
        this.open('apps');
    }

    /** A saved device on the stage: pick it and open its apps. */
    openDevice(key: string): void {
        switch (this.current!.id) {
            case 'android-tv': this.adb.select(this.adb.getSavedDevices().find(d => deviceSerial(d) === key) ?? null); break;
            case 'tizen': this.tizen.select(this.tizen.getSavedDevices().find(d => tizenSerial(d) === key) ?? null); break;
            case 'lg': this.lg.select(key); break;
            case 'vidaa': this.vidaa.select(this.vidaa.getSavedDevices().find(d => d.ip === key) ?? null); break;
            case 'apple-tv': this.appleTvs.select(key); break;
        }
        this.open('apps');
    }

    open(path: string): void {
        this.router.navigate([this.current!.route, path]);
    }

    dismissUpdate(): void {
        if (this.update) this.updates.ignoreUntil = this.update.version;
        this.update = null;
    }
}
