import {Injectable, NgZone} from "@angular/core";
import {BehaviorSubject, Observable} from "rxjs";
import {map} from "rxjs/operators";
import {Device, DeviceLike, NewDevice} from '../../types';
import {BackendClient} from "./backend-client";
import {HomebrewChannelConfiguration, OsInfo, SystemInfo} from "../../types/luna-apis";
import {LunaResponseError, RemoteLunaService} from "./remote-luna.service";
import {RemoteFileService} from "./remote-file.service";
import * as path from "@tauri-apps/api/path";
import {PickerDevice} from "../../shared/components/device-picker/picker-device";

export type ScreenshotMethod = 'DISPLAY' | 'VIDEO' | 'GRAPHIC';

/**
 * The picked TV after the saved list changed: the same name from the new list, or nothing when it
 * is gone. A `default` flag in the saved file (older versions picked that TV at start) is ignored.
 */
export function keepSelection(devices: Device[], current: Device | null): Device | null {
    return current ? devices.find(d => d.name === current.name) ?? null : null;
}

@Injectable({
    providedIn: 'root'
})
export class DeviceManagerService extends BackendClient {

    private devicesSubject: BehaviorSubject<Device[] | null>;
    private selectedSubject: BehaviorSubject<Device | null>;

    constructor(zone: NgZone, private file: RemoteFileService,
                private luna: RemoteLunaService) {
        super(zone, 'device-manager');
        this.devicesSubject = new BehaviorSubject<Device[] | null>(null);
        this.selectedSubject = new BehaviorSubject<Device | null>(null);
        this.pickerDevices$ = this.devicesSubject.pipe(map(list => (list ?? []).map(d => ({key: d.name, name: d.name, address: d.host, port: d.port}))));
        this.on('devicesUpdated', (devices: Device[]) => this.onDevicesUpdated(devices));
    }

    get devices$(): Observable<Device[] | null> {
        return this.devicesSubject.asObservable();
    }

    get selected$(): Observable<Device | null> {
        return this.selectedSubject.asObservable();
    }

    /** The saved TVs as the rows of `<app-device-picker>`; the port is the one the dot probes. A field, so `| async` keeps one subscription. */
    readonly pickerDevices$: Observable<PickerDevice[]>;

    /** Opens a TV for this session, or none. Not remembered: nothing is open when the tool starts. */
    select(name: string | null): void {
        const device = name ? this.devicesSubject.value?.find(d => d.name === name) ?? null : null;
        this.selectedSubject.next(device);
    }


    load(): void {
        this.list().then(devices => this.onDevicesUpdated(devices));
    }

    async list(): Promise<Device[]> {
        return await this.invoke('list');
    }

    async removeDevice(name: string, removeKey: boolean): Promise<void> {
        return await this.invoke('remove', {name, removeKey}).then(() => this.load());
    }

    async disconnect(name: string): Promise<void> {
        return await this.invoke('disconnect', {name});
    }

    async addDevice(device: NewDevice): Promise<Device> {
        const result = await this.invoke<Device>('add', {device});
        this.load();
        return result;
    }

    async novacomGetKey(address: string, passphrase?: string): Promise<string> {
        return await this.invoke('novacom_getkey', {address, passphrase});
    }

    async verifyLocalPrivateKey(path: string, passphrase?: string): Promise<PrivateKeyInfo> {
        return await this.invoke('localkey_verify', {path, passphrase});
    }

    async extendDevMode(device: Device): Promise<any> {
        return await this.luna.call(device, 'luna://com.webos.applicationManager/launch', {
            id: 'com.palmdts.devmode',
            subscribe: false,
            params: {extend: true}
        }, true);
    }

    private deviceInfoCache = new Map<string, DeviceInfo>();

    async getDeviceInfo(device: DeviceLike): Promise<DeviceInfo> {
        const cached = this.deviceInfoCache.get(device.name);
        if (cached) return cached;
        const systemInfo = await this.luna.call<SystemInfo>(device, 'luna://com.webos.service.tv.systemproperty/getSystemInfo', {
            keys: ['firmwareVersion', 'modelName', 'sdkVersion', 'otaId']
        }, true, false);
        const osInfo = await this.luna.call<Partial<OsInfo>>(device, 'luna://com.palm.systemservice/osInfo/query', {
            parameters: ['device_name', 'webos_manufacturing_version', 'webos_release']
        }).catch(() => null);
        const info: DeviceInfo = {
            modelName: systemInfo.modelName,
            osVersion: osInfo?.webos_release || systemInfo.sdkVersion,
            otaId: systemInfo.otaId || await this.luna.call<{
                billingId?: string
            }>(device, 'luna://com.webos.service.sdx/getDeviceUuid', {}).then((ret) => {
                if (!ret.billingId) {
                    return undefined;
                }
                return new URLSearchParams(ret.billingId).get('modelName') ?? undefined;
            }).catch(() => undefined),
            firmwareVersion: systemInfo.firmwareVersion,
            socName: osInfo?.device_name || await this.file.read(device, '/etc/prefs/properties/machineName',
                undefined, 'utf-8').catch(() => undefined),
        };
        this.deviceInfoCache.set(device.name, info);
        return info;
    }

    async takeScreenshot(device: DeviceLike, method: ScreenshotMethod = 'DISPLAY'): Promise<string> {
        // See app-manager.service.ts: /tmp is not readable/writable by `prisoner`
        // on newer webOS builds, so keep captures in the developer home.
        const tmpPath = `/media/developer/temp/qa-tool_shot_${Date.now()}.png`
        const param: Record<string, any> = {
            path: tmpPath,
            method: method,
            format: "PNG"
        };
        await (this.luna.call(device, 'luna://com.webos.service.capture/executeOneShot', param, false)
            .catch((e) => {
                if (LunaResponseError.isCompatible(e) && e['errorText']?.includes('Service does not exist')) {
                    return this.luna.call(device, 'luna://com.webos.service.tv.capture/executeOneShot', param, false);
                }
                throw e;
            }));
        return tmpPath;
    }

    async getHbChannelConfig(device: Device): Promise<Partial<HomebrewChannelConfiguration>> {
        return await this.luna.call(device, 'luna://org.webosbrew.hbchannel.service/getConfiguration', {});
    }

    async getAppSshPubKey(): Promise<string> {
        return await this.invoke<string>('app_ssh_pubkey');
    }

    async getSshKeyDir(): Promise<string> {
        return await this.invoke<string>('ssh_key_dir');
    }

    async sshKeyPath(basename: string): Promise<string> {
        if (basename.includes(path.sep())) {
            return basename;
        }
        return path.join(await this.getSshKeyDir(), basename);
    }

    private onDevicesUpdated(devices: Device[]) {
        this.devicesSubject.next(devices);
        this.selectedSubject.next(keepSelection(devices, this.selectedSubject.value));
    }
}

export interface DeviceInfo {
    modelName: string;
    osVersion?: string;
    otaId?: string;
    firmwareVersion: string;
    socName?: string;
}

export declare interface PrivateKeyInfo {
    sha1: string;
    sha256: string;
}
