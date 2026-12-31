import {VidaaApp, VidaaTvApp} from '../core/services/vidaa.service';
import {brandIcon} from '../shared/app-brand-icons';
import {isPriorityApp} from '../shared/known-apps';

/** A row of the Apps screen. `tv` is set for an app only the TV's own (MQTT) list has. */
export type VidaaRow = VidaaApp & {tv?: VidaaTvApp};

export function isDevInstall(app: VidaaApp): boolean {
    return app.Id.startsWith('debug-');
}

/**
 * DevKit's apps plus every other app on the TV, each once. While DevKit is connected it is the
 * authority on `debug-*` installs: its list is pushed on every change, so the TV's copy of them is
 * dropped, not merged. Without it the TV's list is all there is.
 */
export function mergeApps(devkit: VidaaApp[], tvApps: VidaaTvApp[], devkitConnected = true): VidaaRow[] {
    const seen = new Set(devkit.map(a => a.Id));
    const rows: VidaaRow[] = [...devkit];
    for (const tv of tvApps) {
        const id = String(tv.appId);
        if (seen.has(id) || (devkitConnected && id.startsWith('debug-'))) continue;
        seen.add(id);
        const icon = tv.httpIcon?.split('iconDownload')[1] || brandIcon(tv.name) || undefined;
        rows.push({Id: id, AppName: tv.name ?? id, URL: tv.url ?? '', IconURL: icon, tv});
    }
    const first = (a: VidaaApp) => isDevInstall(a) || isPriorityApp(a.AppName, a.URL);
    return rows.sort((a, b) => Number(first(b)) - Number(first(a)) || a.AppName.localeCompare(b.AppName));
}

/**
 * Re-reads the TV's list until `id` is gone, returning that list, or `null` if it stays. The only
 * proof a store app was removed: DevKit answers its uninstall with "failed" even when it worked.
 */
export async function listWithout(id: string, read: () => Promise<VidaaTvApp[]>, tries = 5, waitMs = 1500): Promise<VidaaTvApp[] | null> {
    for (let i = 0; i < tries; i++) {
        await new Promise(resolve => setTimeout(resolve, waitMs));
        const apps = await read();
        // An empty list is a bad read, not a TV with no apps.
        if (apps.length && !apps.some(a => String(a.appId) === id)) return apps;
    }
    return null;
}
