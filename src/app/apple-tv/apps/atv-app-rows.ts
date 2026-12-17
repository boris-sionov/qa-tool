import {AtvApp} from '../apple-tv.service';
import {environmentIcon} from '../../shared/app-environment-icons';
import {brandIcon} from '../../shared/app-brand-icons';
import {isPriorityApp} from '../../shared/known-apps';

export interface AtvAppRow extends AtvApp {
    /** Bundled artwork: the badged FreeTV icon for its environment, else the brand's, else none. */
    icon: string | null;
}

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
