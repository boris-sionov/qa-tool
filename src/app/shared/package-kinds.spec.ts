import {checkDroppedFiles, extensionOf, fileName} from './package-kinds';

describe('checkDroppedFiles', () => {
    it('lets each platform take its own package', () => {
        expect(checkDroppedFiles('android-tv', ['/x/FreeTV.apk']).ok).toBeTrue();
        expect(checkDroppedFiles('tizen', ['/x/app.wgt']).ok).toBeTrue();
        expect(checkDroppedFiles('tizen', ['/x/app.TPK']).ok).toBeTrue();
        expect(checkDroppedFiles('webos', ['C:\\x\\app.ipk']).ok).toBeTrue();
        expect(checkDroppedFiles('android-phone', ['/x/a.apk', '/x/b.xapk']).ok).toBeTrue();
    });

    it('refuses a package that belongs to another platform and says which', () => {
        const apkOnSamsung = checkDroppedFiles('tizen', ['/x/app.apk']);
        expect(apkOnSamsung.ok).toBeFalse();
        expect(apkOnSamsung.reason).toContain('app.apk is an Android app');
        expect(apkOnSamsung.reason).toContain('.wgt, .tmg, .tpk');
        expect(checkDroppedFiles('webos', ['/x/app.wgt']).ok).toBeFalse();
        expect(checkDroppedFiles('android-tv', ['/x/app.ipk']).ok).toBeFalse();
    });

    it('keeps XAPK for phones', () => {
        expect(checkDroppedFiles('android-tv', ['/x/app.xapk']).ok).toBeFalse();
    });

    it('refuses unknown files and folders', () => {
        expect(checkDroppedFiles('android-tv', ['/x/notes.zip']).reason).toContain('not an installable package');
        expect(checkDroppedFiles('android-tv', ['/x/some folder']).ok).toBeFalse();
        expect(checkDroppedFiles('android-tv', []).ok).toBeFalse();
    });

    it('takes several files only on the phone, and one bad file refuses the lot', () => {
        expect(checkDroppedFiles('android-tv', ['/x/a.apk', '/x/b.apk']).ok).toBeFalse();
        expect(checkDroppedFiles('android-phone', ['/x/a.apk', '/x/b.wgt']).ok).toBeFalse();
    });

    it('reads names and extensions from either path style', () => {
        expect(fileName('C:\\Users\\qa\\app.apk')).toBe('app.apk');
        expect(extensionOf('/x/.apk')).toBe('');
        expect(extensionOf('/x/app.v2.APK')).toBe('apk');
    });
});
