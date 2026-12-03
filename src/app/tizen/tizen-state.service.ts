import {Injectable} from '@angular/core';
import {BehaviorSubject} from 'rxjs';
import {SdbAppInfo} from '../core/services/sdb.service';

export interface TizenDevice {
    name: string;
    ip: string;
    port: number;
}

export function tizenSerial(device: TizenDevice): string {
    return `${device.ip}:${device.port}`;
}

const STORAGE_KEY = 'smart-tv-qa-tizen-devices';
/** Written by older versions, which reopened on the last pick; now only cleaned up. */
const SELECTED_STORAGE_KEY = 'smart-tv-qa-tizen-selected-device';
const STUDIO_PATH_KEY = 'smart-tv-qa-tizen-studio-path';
const CERT_PROFILE_KEY = 'smart-tv-qa-tizen-cert-profile';

export interface TizenAppsCache {
    apps: SdbAppInfo[];
    versions: Map<string, string>;
}

@Injectable({providedIn: 'root'})
export class TizenStateService {
    /** Nothing is selected until QA picks a TV: not restored, not guessed. */
    selected$ = new BehaviorSubject<TizenDevice | null>(null);
    private appsCache = new Map<string, TizenAppsCache>();

    constructor() {
        localStorage.removeItem(SELECTED_STORAGE_KEY);
    }

    getCachedApps(serial: string): TizenAppsCache | null {
        return this.appsCache.get(serial) ?? null;
    }

    setCachedApps(serial: string, cache: TizenAppsCache): void {
        this.appsCache.set(serial, cache);
    }

    invalidateApps(serial: string): void {
        this.appsCache.delete(serial);
    }

    getSavedDevices(): TizenDevice[] {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
        } catch {
            return [];
        }
    }

    saveDevice(device: TizenDevice): void {
        const list = this.getSavedDevices();
        const idx = list.findIndex(d => d.ip === device.ip && d.port === device.port);
        if (idx >= 0) {
            list[idx] = device;
        } else {
            list.push(device);
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    }

    /** Edit in place: `next` takes `old`'s spot, so a new address leaves no copy behind, and stays picked if `old` was. */
    replaceDevice(old: TizenDevice, next: TizenDevice): void {
        const same = (d: TizenDevice) => d.ip === old.ip && d.port === old.port;
        const list = this.getSavedDevices();
        const idx = list.findIndex(same);
        if (idx >= 0) list[idx] = next; else list.push(next);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
        if (this.selected$.value && same(this.selected$.value)) this.select(next);
    }

    removeDevice(device: TizenDevice): void {
        const list = this.getSavedDevices().filter(d => !(d.ip === device.ip && d.port === device.port));
        localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
        if (this.selected$.value?.ip === device.ip && this.selected$.value?.port === device.port) {
            this.select(null);
        }
    }

    select(device: TizenDevice | null): void {
        this.selected$.next(device);
    }

    // ── Certificate profile ────────────────────────────────────────────────────

    getCertProfile(): string | null {
        return localStorage.getItem(CERT_PROFILE_KEY);
    }

    setCertProfile(name: string | null): void {
        name
            ? localStorage.setItem(CERT_PROFILE_KEY, name)
            : localStorage.removeItem(CERT_PROFILE_KEY);
    }

    getStudioPath(): string | null {
        return localStorage.getItem(STUDIO_PATH_KEY);
    }

    setStudioPath(path: string | null): void {
        path
            ? localStorage.setItem(STUDIO_PATH_KEY, path)
            : localStorage.removeItem(STUDIO_PATH_KEY);
    }
}
