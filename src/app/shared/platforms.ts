import {platform} from '@tauri-apps/plugin-os';
import {AppConfig} from '../../environments/environment';

export type PlatformId = 'android-tv' | 'lg' | 'tizen' | 'vidaa' | 'android-phone' | 'apple-tv';

/** What the home page and the platform rail know about each platform. */
export interface PlatformInfo {
    id: PlatformId;
    name: string;
    /** File in `assets/platform-logos/`. */
    logo: string;
    route: string;
}

export const PLATFORMS: PlatformInfo[] = [
    {id: 'android-tv', name: 'Android TV', logo: 'android-tv.webp', route: '/android-tv'},
    {id: 'lg', name: 'LG webOS', logo: 'lg-webos.webp', route: '/lg'},
    {id: 'tizen', name: 'Samsung Tizen', logo: 'tizen.webp', route: '/tizen'},
    {id: 'vidaa', name: 'VIDAA', logo: 'vidaa.webp', route: '/vidaa'},
    {id: 'android-phone', name: 'Android Phone', logo: 'android-phone.webp', route: '/android-phone'},
    {id: 'apple-tv', name: 'Apple TV', logo: 'apple-tv.webp', route: '/apple-tv'},
];

/** The host OS, or `unknown` where the OS plugin is not loaded (the unit-test window). */
function hostOs(): string {
    try {
        return platform();
    } catch {
        return 'unknown';
    }
}

/** Apple TV runs through Xcode's `devicectl`, which only exists on a Mac. */
export const IS_MAC = hostOs() === 'macos';

/** The platforms a build offers on `os`: Lite leaves Android Phone and Apple TV out, and only a Mac has Apple TV. */
export function availablePlatforms(os: string, minimal: boolean): PlatformInfo[] {
    return PLATFORMS.filter(p => !(minimal && (p.id === 'android-phone' || p.id === 'apple-tv')) && !(os !== 'macos' && p.id === 'apple-tv'));
}

export const AVAILABLE_PLATFORMS = availablePlatforms(hostOs(), AppConfig.minimal);
