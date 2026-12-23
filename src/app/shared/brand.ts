// Everything that names FreeTV. QA Tool Lite swaps this file for brand.lite.ts (angular.json).
import type {PhoneApp} from '../android-phone/phone.service';
import type {PackageInfo} from '../types';

export const BRAND = 'FreeTV';

export const PRIORITY_APP_PATTERN = /freetv|free tv/i;

/** Prefix of the Android TV keys in localStorage. */
export const STORAGE_PREFIX = 'freetv-android-tv';

/** The team's APK library on freetv-server, reached over Tailscale. */
export const DEFAULT_APK_LIBRARY = 'http://freetv-server:8090/';

export const PHONE_APPS: PhoneApp[] = [
    {pattern: 'tv.freetv.mobile.android*', name: 'FreeTV', icon: 'bi-tv'},
    {pattern: 'com.MizrahiTefahot.nh', name: 'Mizrahi Tefahot — Account', icon: 'bi-bank'},
];

/** The platforms we ship a badged FreeTV icon family for. */
export type IconPlatform = 'webos' | 'android-tv';

interface IconFamily {
    /** Bundled icon per environment label, as `appEnvironment` reports it. */
    environments: ReadonlyMap<string, string>;
    /** The 2.0 rewrite's own icon — different artwork, not just a badge over the 1.x one. */
    version2: string | null;
    /** What a FreeTV build with no environment marker at all gets, or `null` to leave it alone. */
    unmarked: string | null;
}

/**
 * The 2.0 rewrite, which ships under a new id (`com.freetv.smarttv` on webOS and Android TV,
 * `Plusdrie00.FreeTV` on Tizen) and carries no environment marker, so `appEnvironment` sees
 * nothing on it. Its artwork is a different design entirely — dark ground, gradient logo — so it
 * gets its own badged icon rather than a badge over the 1.x one.
 */
export const VERSION_2_APP = /^com\.freetv\.smarttv|^Plusdrie00\.FreeTV/i;

/**
 * The badged FreeTV icons bundled with the app, keyed by the environment label `appEnvironment`
 * reports.
 *
 * Every FreeTV build ships the same green icon, so once two of them are around — on a TV's home
 * screen, or in our own app list — there is nothing to tell PreProd from UAT. These are the badged
 * variants QA made for exactly that.
 *
 * `preprodtest` gets the PROD TEST badge, the only "test" icon we ship. An environment with no icon
 * of its own (Staging, QA, Debug…) is left alone.
 *
 * Only the icons drawn in the current style are referenced — logo large in the middle, one wide
 * badge with a white outline below it. `freetv-atv-prod-icon.png` and the two files under
 * `lg-icons/previews/` are the older style, with a small badge tucked into a corner, and are
 * deliberately unused.
 *
 * The two families are byte-identical artwork today, kept in a folder per platform so QA can
 * redraw one platform's badges without disturbing the other. Tizen is not in here: its badge
 * carries the build version, so there is no finite set of files to ship — see `tizenEnvironmentBadge`.
 */
export const FREETV_ICONS: Readonly<Record<IconPlatform, IconFamily>> = {
    'webos': {
        environments: new Map([
            ['PreProd', 'assets/lg-icons/freetv-lg-preprod-icon.png'],
            ['PreProd Test', 'assets/lg-icons/freetv-lg-prod-test-icon.png'],
            ['Test', 'assets/lg-icons/freetv-lg-prod-test-icon.png'],
            ['UAT', 'assets/lg-icons/freetv-lg-uat-icon.png'],
            ['Prod on UAT', 'assets/lg-icons/freetv-lg-uat-icon.png'],
            // webOS ships no PROD badge of its own.
            ['Prod', 'assets/lg-icons/freetv-lg-store-icon.png'],
        ]),
        version2: 'assets/lg-icons/freetv-lg-2.0-icon.png',
        // Nothing: on webOS the icon is written to the TV, and an unmarked build there is the
        // Content Store one — badging it would be writing a guess onto a real app.
        unmarked: null,
    },
    'android-tv': {
        environments: new Map([
            ['PreProd', 'assets/android-tv-icons/freetv-atv-preprod-icon.png'],
            ['PreProd Test', 'assets/android-tv-icons/freetv-atv-prod-test-icon.png'],
            ['Test', 'assets/android-tv-icons/freetv-atv-prod-test-icon.png'],
            ['UAT', 'assets/android-tv-icons/freetv-atv-uat-icon.png'],
            ['Prod on UAT', 'assets/android-tv-icons/freetv-atv-uat-icon.png'],
            // Not `freetv-atv-prod-icon.png`: that one is from the older style, with a small badge
            // in the corner instead of the centred one every other icon here uses.
            ['Prod', 'assets/android-tv-icons/freetv-atv-store-icon.png'],
        ]),
        version2: 'assets/android-tv-icons/freetv-atv-2.0-icon.png',
        // What QA installs on an Android TV is prod or uat, and only uat carries a marker — so a
        // FreeTV APK with no marker is the prod build, `tv.freetv.androidtv` included.
        unmarked: 'assets/android-tv-icons/freetv-atv-store-icon.png',
    },
};

/** Unbadged Tizen artwork, drawn onto rather than shipped per environment. */
export const TIZEN_BASE = 'assets/tizen-icons/freetv-tizen-base-icon.png';
/**
 * The 2.0 rewrite's artwork — dark ground, gradient logo, and a 2.0 pill of its own in the same
 * place ours would go. It is used as-is; drawing over it would stack one badge on another.
 */
export const TIZEN_V2 = 'assets/tizen-icons/freetv-tizen-2.0-icon.png';

/**
 * The FreeTV builds QA installs on a Hisense TV — app URL plus the badged webOS icon served from
 * this repo's `main`. Same table as AGENTS.md → "Devkit Install — App And Icon URLs"; keep both in
 * step, and do not move the icon files (every install points at them).
 */
export interface VidaaPreset {
    environment: string;
    /** Becomes the TV's app id, `debug-<name>`: letters, digits, spaces and underscores only. */
    name: string;
    url: string;
    iconUrl: string;
}

const ICONS = 'https://raw.githubusercontent.com/boris-sionov/qa-tool/main/src/assets/lg-icons';

export const VIDAA_PRESETS: readonly VidaaPreset[] = [
    {
        environment: 'PreProd',
        name: 'FreeTV PreProd',
        url: 'https://uat-web.freetv.tv/apps/smarttv/preprod/hisense/index.html',
        iconUrl: `${ICONS}/freetv-lg-preprod-icon.png`,
    },
    {
        environment: 'UAT',
        name: 'FreeTV UAT',
        url: 'https://uat-web.freetv.tv/apps/smarttv/web/index.html',
        iconUrl: `${ICONS}/freetv-lg-uat-icon.png`,
    },
    {
        environment: 'Prod',
        name: 'FreeTV Prod',
        url: 'https://web.freetv.tv/apps/smarttv/web/index.html',
        iconUrl: `${ICONS}/freetv-lg-store-icon.png`,
    },
];

/**
 * Ports the QA tool's DevTools proxy listens on, per upstream origin. Fixed, because the proxied
 * URL is stored in the TV's app entry. Mirrors `KNOWN_PORTS` in `src-tauri/src/plugins/vidaa_devtools.rs`.
 */
export const DEVTOOLS_PORTS: Readonly<Record<string, number>> = {
    'https://uat-web.freetv.tv': 8765,
    'https://web.freetv.tv': 8766,
};

export function lgHostedIndexCandidates(pkg: PackageInfo): string[] {
    const haystack = `${pkg.id} ${pkg.title}`.toLowerCase();
    if (haystack.includes('preprodtest') || pkg.id === 'tv.freetv.portal.preprodtest') {
        return ['https://uat-web.freetv.tv/apps/smarttv/preprodtest/lg/uhd/index.html'];
    }
    if (haystack.includes('preprod') || pkg.id === 'tv.freetv.portal.preprod') {
        return ['https://uat-web.freetv.tv/apps/smarttv/preprod/lg/uhd/index.html'];
    }
    if (
        haystack.includes('uat') ||
        haystack.includes('prod-for-uat') ||
        haystack.includes('prod.on.uat') ||
        haystack.includes('prod on uat')
    ) {
        return ['https://uat-web.freetv.tv/apps/smarttv/prod-for-uat/lg/uhd/index.html'];
    }
    return [
        'https://uat-web.freetv.tv/apps/smarttv/preprod/lg/uhd/index.html',
        'https://uat-web.freetv.tv/apps/smarttv/prod-for-uat/lg/uhd/index.html',
    ];
}
