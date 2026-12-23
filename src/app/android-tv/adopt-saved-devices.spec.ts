import {adoptSavedDevices} from './adb-state.service';

describe('adoptSavedDevices', () => {
    afterEach(() => ['x-android-tv-devices', 'android-tv-devices'].forEach(k => localStorage.removeItem(k)));

    it('moves TVs saved under an older key, and never overwrites newer ones', () => {
        const store = sessionStorage;
        store.clear();
        store.setItem('x-android-tv-devices', 'old');
        adoptSavedDevices('android-tv-devices', store);
        expect(store.getItem('android-tv-devices')).toBe('old');
        expect(store.getItem('x-android-tv-devices')).toBeNull();

        store.setItem('x-android-tv-devices', 'stale');
        adoptSavedDevices('android-tv-devices', store);
        expect(store.getItem('android-tv-devices')).toBe('old');
        store.clear();
    });
});
