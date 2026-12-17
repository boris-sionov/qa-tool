import {AtvApp} from '../apple-tv.service';
import {environmentIcon} from '../../shared/app-environment-icons';
import {brandIcon} from '../../shared/app-brand-icons';
import {isPriorityApp} from '../../shared/known-apps';

export interface AtvAppRow extends AtvApp {
    /** Bundled artwork: the badged FreeTV icon for its environment, else the brand's, else none. */
    icon: string | null;
}

/**
 * The name the app's process has in the TV's log: its bundle folder without `.app`
 * (`…/FreeTV.app/` → `FreeTV`; Netflix is `Hopper.app`, so `Hopper`). Both FreeTV builds share one.
 */
export function atvProcessName(app: AtvApp): string {
    const folder = decodeURIComponent(app.path.replace(/\/+$/, '').split('/').pop() ?? '');
    return folder.replace(/\.app$/i, '');
}

/**
 * Which part of the TV's log a saved file keeps, as `<subsystem>:<category>` starts. The TV's log carries no
 * URLs (it prints `<private>` or a hash for a host), but CFNetwork's `Summary` is one line per request with the
 * status, protocol and DNS / connect / TLS times, and the rest of CFNetwork and `com.apple.network` is the
 * connection, TLS and DNS detail behind it. Checked on a real recording of FreeTV, 2026-12-17.
 */
export const ATV_LOG_VIEWS: {label: string; topics: string[]}[] = [
    {label: 'Everything', topics: []},
    {label: 'Network', topics: ['com.apple.cfnetwork:', 'com.apple.network:']},
    {label: 'Requests only (status and timing)', topics: ['com.apple.cfnetwork:summary']},
];

/**
 * The Apps page's rows: FreeTV builds first, then by name. Icons are bundled artwork, the Android TV
 * family for FreeTV (unmarked = prod = store icon), because devicectl gives no usable app icon.
 */
export function atvAppRows(apps: AtvApp[]): AtvAppRow[] {
    return apps
        .map(a => ({...a, icon: environmentIcon('android-tv', a.bundleId, a.name)?.asset ?? brandIcon(a.bundleId, a.name)}))
        .sort((a, b) => Number(isPriorityApp(b.bundleId, b.name)) - Number(isPriorityApp(a.bundleId, a.name))
            || a.name.localeCompare(b.name, undefined, {sensitivity: 'base'}));
}
