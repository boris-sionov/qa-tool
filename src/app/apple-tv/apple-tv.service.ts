import {Injectable, NgZone} from '@angular/core';
import {BackendClient} from '../core/services/backend-client';

/** An Apple TV this Mac has paired in Xcode (`atv_list_devices`). */
export interface AtvDevice {
    udid: string;
    name: string;
    /** Marketing name, e.g. "Apple TV 4K (4th generation)". */
    model: string;
    osVersion: string;
    connected: boolean;
}

/** The line under a TV's name in lists; devicectl gives no tvOS version while the TV is not reachable. */
export function atvLabel(d: AtvDevice): string {
    return d.osVersion ? `${d.model} · tvOS ${d.osVersion}` : d.model;
}

export interface AtvInfo {
    name: string;
    model: string;
    productType: string;
    osVersion: string;
    osBuild: string;
    serial: string;
    udid: string;
    developerMode: boolean;
}

export interface AtvApp {
    bundleId: string;
    name: string;
    version: string;
    build: string;
    /** The bundle's `file://` URL; Kill finds the app's process by it. */
    path: string;
}

/** What to keep of a recorded log; no `processes` keeps every process. */
export interface AtvLogFilter {
    /** Parts of process names, in any case: `FreeTV` keeps `FreeTV (440)`. */
    processes: string[];
    /** `default` drops Debug and Info, `error` keeps only Error and Fault. */
    minLevel: 'all' | 'default' | 'error';
    /** A text the line has to contain, in any case. */
    text: string;
    /** Starts of `<subsystem>:<category>`: `com.apple.cfnetwork:` is all of CFNetwork. Empty keeps every part. */
    topics: string[];
}

/** How much of the recorded log the filter kept. */
export interface AtvLogSaved {
    kept: number;
    total: number;
}

/** Local time as `YYYY-MM-DD_HH-MM-SS`, for the names of saved screenshots. */
export function captureStamp(now = new Date()): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}_${p(now.getHours())}-${p(now.getMinutes())}-${p(now.getSeconds())}`;
}

/** Apple TV through Xcode's `devicectl` (Rust `plugins/apple_tv.rs`, on `adb-manager`). macOS only. */
@Injectable({providedIn: 'root'})
export class AppleTvService extends BackendClient {
    constructor(zone: NgZone) {
        super(zone, 'adb-manager');
    }

    listDevices(): Promise<AtvDevice[]> {
        return this.invoke('atv_list_devices');
    }

    info(udid: string): Promise<AtvInfo> {
        return this.invoke('atv_device_info', {udid});
    }

    apps(udid: string): Promise<AtvApp[]> {
        return this.invoke('atv_list_apps', {udid});
    }

    launch(udid: string, bundleId: string): Promise<void> {
        return this.invoke('atv_launch', {udid, bundleId});
    }

    kill(udid: string, appPath: string): Promise<void> {
        return this.invoke('atv_kill', {udid, appPath});
    }

    uninstall(udid: string, bundleId: string): Promise<void> {
        return this.invoke('atv_uninstall', {udid, bundleId});
    }

    /** Saves a 1080p JPEG to Downloads and resolves with its path. */
    screenshot(udid: string, name: string): Promise<string> {
        return this.invoke('atv_screenshot', {udid, name, stamp: captureStamp()});
    }

    /** Starts recording the TV's whole log (Instruments' Logging template), from now on. */
    logStart(udid: string): Promise<void> {
        return this.invoke('atv_log_start', {udid});
    }

    /**
     * Stops the recording and writes what `filter` keeps to `path`; resolves with how many lines that
     * is. The log is filtered and written in Rust, so even a long session never comes through here.
     */
    logFinish(path: string, filter: AtvLogFilter): Promise<AtvLogSaved> {
        return this.invoke('atv_log_finish', {path, filter});
    }

    /** Stops the recording and discards it. */
    logStop(): Promise<void> {
        return this.invoke('atv_log_stop');
    }
}
