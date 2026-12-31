import {Injectable} from '@angular/core';
import {BehaviorSubject} from 'rxjs';
import {VidaaMqttSettings} from '../core/services/vidaa.service';

/** The TV's own MQTT port; answering it is what the status dot means. */
export const VIDAA_PORT = 36669;

export interface VidaaDevice {
    name: string;
    ip: string;
    port: number;
    /** Names the saved pairing, so a new address keeps it. */
    mac: string;
    /** When its app list was last read (ms since epoch). */
    lastConnected?: number;
}

const DEVICES_KEY = 'smart-tv-qa-vidaa-devices';
/** The client certificate is one per computer, not per TV. Only the paths are kept. */
const CERT_KEY = 'smart-tv-qa-vidaa-mqtt-cert';
const PRIVATE_KEY_KEY = 'smart-tv-qa-vidaa-mqtt-key';
/** The single TV the first MQTT card saved; moved into the list once. */
const OLD_HOST_KEY = 'smart-tv-qa-vidaa-mqtt-host';
const OLD_MAC_KEY = 'smart-tv-qa-vidaa-mqtt-mac';

@Injectable({providedIn: 'root'})
export class VidaaStateService {
    /** Nothing is selected until QA picks a TV: not restored, not guessed. */
    selected$ = new BehaviorSubject<VidaaDevice | null>(null);

    constructor() {
        const [ip, mac] = [localStorage.getItem(OLD_HOST_KEY), localStorage.getItem(OLD_MAC_KEY)];
        if (ip && mac && !localStorage.getItem(DEVICES_KEY)) {
            this.saveDevice({name: 'Hisense TV', ip, port: VIDAA_PORT, mac});
        }
        localStorage.removeItem(OLD_HOST_KEY);
        localStorage.removeItem(OLD_MAC_KEY);
    }

    getSavedDevices(): VidaaDevice[] {
        try {
            return JSON.parse(localStorage.getItem(DEVICES_KEY) ?? '[]');
        } catch {
            return [];
        }
    }

    saveDevice(device: VidaaDevice): void {
        const list = this.getSavedDevices();
        const idx = list.findIndex(d => d.ip === device.ip);
        if (idx >= 0) list[idx] = {...list[idx], ...device}; else list.push(device);
        this.write(list);
    }

    /** Edit in place: `next` takes `old`'s spot and stays picked if `old` was. */
    replaceDevice(old: VidaaDevice, next: VidaaDevice): void {
        const list = this.getSavedDevices();
        const idx = list.findIndex(d => d.ip === old.ip);
        if (idx >= 0) list[idx] = next; else list.push(next);
        this.write(list);
        if (this.selected$.value?.ip === old.ip) this.select(next);
    }

    removeDevice(device: VidaaDevice): void {
        this.write(this.getSavedDevices().filter(d => d.ip !== device.ip));
        if (this.selected$.value?.ip === device.ip) this.select(null);
    }

    removeAll(): void {
        this.write([]);
        this.select(null);
    }

    select(device: VidaaDevice | null): void {
        this.selected$.next(device);
    }

    /** Stamps a TV that just answered, so the lists show it first. */
    touch(device: VidaaDevice): void {
        const list = this.getSavedDevices();
        const found = list.find(d => d.ip === device.ip);
        if (!found) return;
        found.lastConnected = Date.now();
        this.write(list);
    }

    get certPath(): string {
        return localStorage.getItem(CERT_KEY) ?? '';
    }

    get keyPath(): string {
        return localStorage.getItem(PRIVATE_KEY_KEY) ?? '';
    }

    setCertificate(certPath: string, keyPath: string): void {
        localStorage.setItem(CERT_KEY, certPath);
        localStorage.setItem(PRIVATE_KEY_KEY, keyPath);
    }

    /** What the MQTT commands need for `device`, or `null` without a certificate. */
    mqttSettings(device: {ip: string; mac: string}): VidaaMqttSettings | null {
        const {certPath, keyPath} = this;
        return certPath && keyPath ? {target: {host: device.ip, certPath, keyPath}, mac: device.mac} : null;
    }

    private write(list: VidaaDevice[]): void {
        localStorage.setItem(DEVICES_KEY, JSON.stringify(list));
    }
}
