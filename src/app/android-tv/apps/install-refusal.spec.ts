import {installRefusal, refusalDialog} from './install-refusal';

const NOISE = /INSTALL_FAILED|adb|\d{5}/;

describe('installRefusal', () => {
    it('recognises a refused downgrade', () => {
        expect(installRefusal('adb: failed to install /Users/x/YesTV5.0.82_50082_release_app.apk: Failure ' +
            '[INSTALL_FAILED_VERSION_DOWNGRADE: Downgrade detected: Update version code 50082 is older than current 50237]'))
            .toBe('downgrade');
    });

    it('recognises a different signing key', () => {
        expect(installRefusal('adb: failed to install a.apk: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Package signatures do not match]'))
            .toBe('signature');
    });

    it('ignores every other failure', () => {
        expect(installRefusal('adb: failed to install a.apk: Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]')).toBeNull();
        expect(installRefusal('')).toBeNull();
    });
});

describe('refusalDialog', () => {
    it('says a newer version is on the TV, in words of our own', () => {
        const {title, message} = refusalDialog('downgrade', 'Yes+');
        expect(title).toBe('Newer version on the TV');
        expect(message).toContain('Yes+');
        expect(message.length).toBeLessThanOrEqual(90);
        expect(message).not.toMatch(NOISE);
    });

    it('names the app it is given, not a fixed one', () => {
        const {message} = refusalDialog('downgrade', 'Netflix');
        expect(message).toContain('Netflix');
        expect(message).not.toContain('Yes+');
    });

    it('says the signature differs', () => {
        const {title, message} = refusalDialog('signature', 'Yes+');
        expect(title).toBe('Different signature');
        expect(message).toContain('Yes+');
        expect(message.length).toBeLessThanOrEqual(90);
        expect(message).not.toMatch(NOISE);
    });
});
