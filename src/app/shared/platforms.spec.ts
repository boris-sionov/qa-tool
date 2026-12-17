import {availablePlatforms} from './platforms';

describe('availablePlatforms', () => {
    const ids = (os: string, minimal: boolean) => availablePlatforms(os, minimal).map(p => p.id);

    it('offers Apple TV last on a Mac', () => {
        expect(ids('macos', false)).toEqual(['android-tv', 'lg', 'tizen', 'vidaa', 'android-phone', 'apple-tv']);
    });

    it('hides Apple TV on Windows and Linux, which have no Xcode', () => {
        expect(ids('windows', false)).not.toContain('apple-tv');
        expect(ids('linux', false)).not.toContain('apple-tv');
    });

    it('keeps Apple TV in Lite, which drops only Android Phone', () => {
        expect(ids('macos', true)).toContain('apple-tv');
        expect(ids('macos', true)).not.toContain('android-phone');
    });
});
