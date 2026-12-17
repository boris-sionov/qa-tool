// backend-client.ts and remote-command.service.ts import each other; the app loads the second first,
// and so must a spec that reaches BackendClient through a service.
import '../../core/services/remote-command.service';
import {BehaviorSubject} from 'rxjs';
import {AdbConnection, SavedDevice} from '../adb-state.service';
import {AndroidTvAppsComponent} from './android-tv-apps.component';
import {ProgressDialogComponent} from '../../shared/components/progress-dialog/progress-dialog.component';

const tv: SavedDevice = {name: 'Living room', ip: '192.168.1.20', port: 5555};
const other: SavedDevice = {name: 'Bedroom', ip: '192.168.1.21', port: 5555};

/** Just enough of an NgbModalRef: a result that rejects on dismiss, like the real one. */
function fakeRef() {
    let reject!: (e: unknown) => void;
    const result = new Promise<unknown>((_, rej) => reject = rej);
    return {componentInstance: {} as any, result, dismiss: jasmine.createSpy('dismiss').and.callFake(() => reject('dismissed'))};
}

describe('AndroidTvAppsComponent remote popup', () => {
    let selected$: BehaviorSubject<SavedDevice | null>;
    let connection$: BehaviorSubject<AdbConnection>;
    let modal: {open: jasmine.Spy};
    let refs: ReturnType<typeof fakeRef>[];
    let apps: AndroidTvAppsComponent;

    beforeEach(() => {
        selected$ = new BehaviorSubject<SavedDevice | null>(tv);
        connection$ = new BehaviorSubject<AdbConnection>({device: tv, status: 'connected'});
        refs = [];
        modal = {open: jasmine.createSpy('open').and.callFake(() => refs[refs.push(fakeRef()) - 1])};
        const state = {selected$, connection$, getSavedDevices: () => [tv], getCachedPackages: () => []};
        apps = new AndroidTvAppsComponent({} as any, state as any, modal as any, {} as any);
        apps.ngOnInit();
    });

    afterEach(() => apps.ngOnDestroy());

    it('opens the popup with the TV and its serial', () => {
        apps.openRemote();
        expect(modal.open).toHaveBeenCalledTimes(1);
        expect(refs[0].componentInstance.device).toBe(tv);
        expect(refs[0].componentInstance.serial).toBe('192.168.1.20:5555');
    });

    it('opens no second popup while one is open, and again once it is closed', async () => {
        apps.openRemote();
        apps.openRemote();
        expect(modal.open).toHaveBeenCalledTimes(1);
        refs[0].dismiss();
        await refs[0].result.catch(() => undefined);
        await Promise.resolve();
        apps.openRemote();
        expect(modal.open).toHaveBeenCalledTimes(2);
    });

    it('opens nothing without an open TV', () => {
        selected$.next(null);
        apps.openRemote();
        expect(modal.open).not.toHaveBeenCalled();
    });

    it('closes when the connection leaves connected', () => {
        apps.openRemote();
        connection$.next({device: tv, status: 'failed', error: 'gone'});
        expect(refs[0].dismiss).toHaveBeenCalled();
    });

    it('closes when the open TV changes', () => {
        apps.openRemote();
        connection$.next({device: other, status: 'connected'});
        expect(refs[0].dismiss).toHaveBeenCalled();
    });

    it('stays open while the same TV is re-announced as connected', () => {
        apps.openRemote();
        connection$.next({device: tv, status: 'connected'});
        expect(refs[0].dismiss).not.toHaveBeenCalled();
    });

    it('closes when the page is destroyed', () => {
        apps.openRemote();
        apps.ngOnDestroy();
        expect(refs[0].dismiss).toHaveBeenCalled();
    });

    it('does not throw on connection changes or destroy with no popup open', () => {
        expect(() => {
            connection$.next({device: null, status: 'none'});
            apps.ngOnDestroy();
        }).not.toThrow();
    });
});

describe('AndroidTvAppsComponent install refused', () => {
    const SERIAL = '192.168.1.20:5555';
    const DOWNGRADE = 'adb: failed to install yes.apk: Failure [INSTALL_FAILED_VERSION_DOWNGRADE: Update version code 50082 is older than current 50237]';
    const SIGNATURE = 'adb: failed to install yes.apk: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: signatures do not match]';

    let adb: {install: jasmine.Spy; uninstall: jasmine.Spy; apkManifest: jasmine.Spy; listPackages: jasmine.Spy};
    let modal: {open: jasmine.Spy};
    let answer: Promise<unknown>;
    let apps: AndroidTvAppsComponent;
    let order: string[];

    /** What each `install` call answers, in order: an error text fails it, `null` lets it succeed. */
    const installs = (...results: (string | null)[]) => {
        const queue = [...results];
        adb.install.and.callFake(async () => {
            order.push('install');
            const next = queue.shift();
            if (next) throw new Error(next);
        });
    };

    /** The config of every message dialog opened, in order (a progress dialog is not one). */
    const dialogs = (): any[] => modal.open.calls.all()
        .filter(c => c.args[0] !== ProgressDialogComponent)
        .map(c => c.args[1].injector.get('config'));
    const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); };
    const drop = async () => { apps.onDrop(['/x/yes.apk']); await settle(); };

    beforeEach(() => {
        order = [];
        adb = {
            install: jasmine.createSpy('install'),
            uninstall: jasmine.createSpy('uninstall').and.callFake(async () => { order.push('uninstall'); }),
            apkManifest: jasmine.createSpy('apkManifest').and.resolveTo({packageId: 'il.co.yes.yesplus', versionName: '5.0.82'}),
            listPackages: jasmine.createSpy('listPackages').and.resolveTo([]),
        };
        installs(DOWNGRADE, null);
        answer = Promise.resolve('close');
        modal = {open: jasmine.createSpy('open').and.callFake((type: unknown) => type === ProgressDialogComponent
            ? {componentInstance: {update: () => undefined, fail: () => undefined}, close: () => undefined}
            : {result: answer})};
        const state = {
            selected$: new BehaviorSubject<SavedDevice | null>(tv), connection$: new BehaviorSubject<AdbConnection>({device: tv, status: 'connected'}),
            getCachedPackages: () => null, setCachedPackages: () => undefined, invalidatePackages: () => undefined,
        };
        apps = new AndroidTvAppsComponent(adb as any, state as any, modal as any, {} as any);
    });

    it('offers keep data, delete and close in words of its own for a refused downgrade', async () => {
        await drop();
        const [prompt] = dialogs();
        expect(prompt.size).toBe('md');
        expect(prompt.positive).toBe('Close');
        expect(prompt.negative).toBe('Delete and install');
        expect(prompt.negativeStyle).toBe('danger');
        expect(prompt.alternative).toBe('Downgrade, keep data');
        expect(prompt.alternativeStyle).toBe('success');
        expect(prompt.positiveStyle).not.toBe('danger');
        expect(prompt.message).not.toContain('INSTALL_FAILED');
    });

    it('offers no keep data for a different signing key', async () => {
        installs(SIGNATURE);
        await drop();
        const [prompt] = dialogs();
        expect(prompt.negative).toBe('Delete and install');
        expect(prompt.alternative).toBeUndefined();
    });

    it('names the app from the loaded list, else by its package id', async () => {
        apps.packages = [{id: 'il.co.yes.yesplus', name: 'Yes+', versionName: '5.2.37'}];
        await drop();
        expect(dialogs()[0].message).toContain('Yes+');

        modal.open.calls.reset();
        installs(DOWNGRADE);
        apps.packages = [];
        await drop();
        expect(dialogs()[0].message).toContain('il.co.yes.yesplus');
    });

    it('deletes the app, then installs, on Delete and install', async () => {
        answer = Promise.resolve('delete');
        await drop();
        expect(adb.uninstall).toHaveBeenCalledOnceWith(SERIAL, 'il.co.yes.yesplus', false);
        expect(adb.install).toHaveBeenCalledTimes(2);
        expect(order).toEqual(['install', 'uninstall', 'install']);
    });

    it('keeps the data on Downgrade, keep data', async () => {
        answer = Promise.resolve('keep');
        await drop();
        expect(adb.uninstall).toHaveBeenCalledOnceWith(SERIAL, 'il.co.yes.yesplus', true);
        expect(adb.install).toHaveBeenCalledTimes(2);
    });

    it('does nothing more on Close or a dismissed prompt', async () => {
        await drop();
        expect(adb.uninstall).not.toHaveBeenCalled();
        expect(adb.install).toHaveBeenCalledTimes(1);
        expect(dialogs().length).toBe(1);

        answer = Promise.reject('dismissed');
        installs(DOWNGRADE);
        await drop();
        expect(adb.uninstall).not.toHaveBeenCalled();
        expect(dialogs().length).toBe(2);
    });

    it('says the app was removed but its data kept when the install after Keep data fails', async () => {
        answer = Promise.resolve('keep');
        installs(DOWNGRADE, 'adb: boom');
        await drop();
        const failure = dialogs()[1];
        expect(failure.title).toBe('Failed to install');
        expect(failure.message).toContain('removed from the TV');
        expect(failure.message).toContain('data is kept');
    });

    it('shows the plain failure dialog when the install after Delete fails', async () => {
        answer = Promise.resolve('delete');
        installs(DOWNGRADE, 'adb: boom');
        await drop();
        const failure = dialogs()[1];
        expect(failure.title).toBe('Failed to install');
        expect(failure.message).toBe('adb: boom');
    });

    it('keeps today\'s failure dialog for any other failure, without reading the manifest', async () => {
        installs('adb: failed to install yes.apk: Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]');
        await drop();
        const [failure] = dialogs();
        expect(failure.title).toBe('Failed to install');
        expect(failure.positive).toBe('Close');
        expect(failure.negative).toBeUndefined();
        expect(adb.apkManifest).not.toHaveBeenCalled();
    });

    it('keeps today\'s failure dialog when the APK cannot be read', async () => {
        adb.apkManifest.and.rejectWith(new Error('bad zip'));
        await drop();
        const [failure] = dialogs();
        expect(failure.title).toBe('Failed to install');
        expect(failure.message).toContain('INSTALL_FAILED_VERSION_DOWNGRADE');
        expect(dialogs().length).toBe(1);
    });

    it('starts no second install while the prompt is open', async () => {
        let release!: (v: unknown) => void;
        answer = new Promise(r => release = r);
        await drop();
        await drop();
        expect(adb.install).toHaveBeenCalledTimes(1);
        release('close');
        await settle();
    });
});
