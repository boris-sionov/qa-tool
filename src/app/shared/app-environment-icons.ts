import {appEnvironment, isPriorityApp} from './known-apps';
import {FREETV_ICONS, IconPlatform, TIZEN_BASE, TIZEN_V2, VERSION_2_APP} from './brand';

export type {IconPlatform};

export interface EnvironmentIcon {
    /** Environment label, as shown on the app's badge in the list — `UAT`, `PreProd`, … */
    environment: string;
    /** Path of the bundled icon, relative to the web root. */
    asset: string;
}

/**
 * Which bundled icon belongs to an app, read off its id and title, or `null` when we ship none.
 *
 * Only FreeTV builds match: every bundled icon is a FreeTV one, so putting one on a Netflix or
 * Sting app would be worse than leaving it alone.
 */
export function environmentIcon(platform: IconPlatform, ...fields: (string | null | undefined)[]): EnvironmentIcon | null {
    if (!isPriorityApp(...fields)) return null;
    const family = FREETV_ICONS[platform];
    const environment = appEnvironment(...fields);
    if (!environment) {
        // An environment marker still wins when there is one, so a future `…smarttv.uat` reads as
        // UAT rather than losing which environment it is.
        if (family.version2 && fields.some(field => !!field && VERSION_2_APP.test(field))) {
            return {environment: '2.0', asset: family.version2};
        }
        return family.unmarked ? {environment: 'Prod', asset: family.unmarked} : null;
    }
    const asset = family.environments.get(environment);
    return asset ? {environment, asset} : null;
}

/** Reads a bundled icon out of the app's own assets. */
export async function readBundledIcon(asset: string): Promise<Uint8Array> {
    const response = await fetch(new URL(asset, document.baseURI));
    if (!response.ok) {
        throw new Error(`Cannot read bundled icon ${asset}: HTTP ${response.status}`);
    }
    return new Uint8Array(await response.arrayBuffer());
}

export interface TizenIcon {
    /** Artwork to put in the package. */
    base: string;
    /** Environment badge, top-left. Empty when the artwork is used unchanged. */
    environment: string;
    /** Version badge, bottom-right. Empty when the build does not declare one. */
    version: string;
    /** What to call this in the progress dialog and the log. */
    describe: string;
}

/**
 * The icon to install on a Tizen build, or `null` when it should keep its packaged one.
 *
 * Unlike `environmentIcon`, this says which *build* it is, not just which environment — QA
 * installs several versions of the same environment in a day, and a tile reading `PREPROD` alone
 * cannot tell you which one is on the TV. That is why it is drawn at install time rather than
 * picked from a bundled file: there is no finite set of `<environment>`/`<version>` PNGs to ship.
 *
 * Only FreeTV builds match. An unmarked 1.x build keeps its own icon — this writes the app's real
 * icon, and labelling an unmarked build would be writing a guess.
 */
export function tizenEnvironmentIcon(
    version: string | null | undefined,
    ...fields: (string | null | undefined)[]
): TizenIcon | null {
    if (!isPriorityApp(...fields)) return null;
    const environment = appEnvironment(...fields);
    const trimmed = version?.trim() ?? '';
    if (fields.some(field => !!field && VERSION_2_APP.test(field))) {
        // No badges here until there is an unbadged 2.0 base to draw on: the shipped artwork
        // already carries a 2.0 pill of its own.
        return {base: TIZEN_V2, environment: '', version: '', describe: environment ? `2.0 ${environment}` : '2.0'};
    }
    if (!environment) return null;
    return {
        base: TIZEN_BASE,
        environment: environment.toUpperCase(),
        version: trimmed,
        describe: trimmed ? `${environment.toUpperCase()} ${trimmed}` : environment.toUpperCase(),
    };
}
