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

    it('leaves Android Phone and Apple TV out of Lite', () => {
        expect(ids('macos', true)).toEqual(['android-tv', 'lg', 'tizen', 'vidaa']);
    });
});
