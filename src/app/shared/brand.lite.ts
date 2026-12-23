// brand.ts for QA Tool Lite: nothing of FreeTV. Same exports, all empty.
import type {PhoneApp} from '../android-phone/phone.service';
import type {PackageInfo} from '../types';

export interface VidaaPreset {
    environment: string;
    name: string;
    url: string;
    iconUrl: string;
}
export type IconPlatform = 'webos' | 'android-tv';
interface IconFamily {
    environments: ReadonlyMap<string, string>;
    version2: string | null;
    unmarked: string | null;
}

export const BRAND = '';
export const PRIORITY_APP_PATTERN = /(?!)/; // matches nothing
export const STORAGE_PREFIX = 'android-tv';
export const DEFAULT_APK_LIBRARY = '';
export const PHONE_APPS: PhoneApp[] = [];
const NONE: IconFamily = {environments: new Map(), version2: null, unmarked: null};
export const FREETV_ICONS: Readonly<Record<IconPlatform, IconFamily>> = {'webos': NONE, 'android-tv': NONE};
export const VERSION_2_APP = /(?!)/;
export const TIZEN_BASE = '';
export const TIZEN_V2 = '';
export const VIDAA_PRESETS: readonly VidaaPreset[] = [];
export const DEVTOOLS_PORTS: Readonly<Record<string, number>> = {};
export function lgHostedIndexCandidates(_pkg: PackageInfo): string[] {
    return [];
}
