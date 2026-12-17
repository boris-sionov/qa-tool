import {TestBed} from '@angular/core/testing';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {AdbService} from '../../../core/services/adb.service';
import {CollectLogsComponent, LogSource} from './collect-logs.component';

describe('CollectLogsComponent', () => {
    let adb: jasmine.SpyObj<AdbService>;

    function create() {
        adb = jasmine.createSpyObj<AdbService>('AdbService', ['logcatStart', 'logcatStop']);
        adb.logcatStart.and.resolveTo();
        adb.logcatStop.and.resolveTo();
        TestBed.configureTestingModule({
            declarations: [CollectLogsComponent],
            providers: [{provide: NgbActiveModal, useValue: {close: () => undefined, dismiss: () => undefined}}, {provide: AdbService, useValue: adb}],
        });
        return TestBed.createComponent(CollectLogsComponent);
    }

    it('collects from a given log source instead of adb, and stops it when closed', async () => {
        const f = create();
        let send: (line: string | null) => void = () => undefined;
        const source: LogSource = {start: jasmine.createSpy('start').and.callFake(async (l: typeof send) => { send = l; }), stop: jasmine.createSpy('stop').and.resolveTo()};
        f.componentInstance.source = source;
        await f.componentInstance.start();
        send('Dec 17 19:37:50 gen4 FreeTV(CFNetwork)[565] <Notice>: received response');
        expect(adb.logcatStart).not.toHaveBeenCalled();
        f.destroy();
        expect(source.stop).toHaveBeenCalled();
    });

    it('shows a recording note instead of lines for a source that hands its log over only at the end', async () => {
        const f = create();
        f.componentInstance.source = {start: async () => undefined, stop: async () => undefined, finish: async () => ({kept: 0, total: 0})};
        await f.componentInstance.start();
        f.detectChanges();
        const text = (f.nativeElement as HTMLElement).textContent!;
        expect(text).toContain('Recording');
        const done = Array.from((f.nativeElement as HTMLElement).querySelectorAll('button')).find(b => b.textContent?.includes('I finished testing'))!;
        expect(done.disabled).toBeFalse();
        f.destroy();
    });

    it('says Starting, and offers neither button, until the source has started', async () => {
        const f = create();
        let started: () => void = () => undefined;
        f.componentInstance.source = {
            start: () => new Promise<void>(r => started = r), stop: async () => undefined, finish: async () => ({kept: 0, total: 0}),
        };
        const running = f.componentInstance.start();
        f.detectChanges();
        const el = f.nativeElement as HTMLElement;
        const buttons = () => Array.from(el.querySelectorAll('button'));
        expect(el.textContent).toContain('Starting');
        expect(el.textContent).not.toContain('● Recording');
        expect(buttons().every(b => b.disabled)).toBeTrue();
        started();
        await running;
        f.detectChanges();
        expect(el.textContent).toContain('● Recording');
        expect(buttons().every(b => !b.disabled)).toBeTrue();
        f.destroy();
    });

    it('offers the filters while recording and builds the saved filter from what is chosen', async () => {
        const f = create();
        f.componentInstance.scopes = [{label: 'FreeTV only', processes: ['FreeTV']}, {label: 'Everything on the TV', processes: []}];
        f.componentInstance.source = {start: async () => undefined, stop: async () => undefined, finish: async () => ({kept: 0, total: 0})};
        await f.componentInstance.start();
        f.detectChanges();
        const el = f.nativeElement as HTMLElement;
        const [scope, level] = Array.from(el.querySelectorAll('select'));
        const text = el.querySelector('input[type=text]') as HTMLInputElement;
        expect(Array.from(scope.options).map(o => o.textContent!.trim())).toEqual(['FreeTV only', 'Everything on the TV']);
        expect(f.componentInstance.filter()).toEqual({processes: ['FreeTV'], minLevel: 'all', text: '', topics: []});

        level.value = 'error';
        level.dispatchEvent(new Event('change'));
        text.value = '  timeout ';
        text.dispatchEvent(new Event('input'));
        expect(f.componentInstance.filter()).toEqual({processes: ['FreeTV'], minLevel: 'error', text: 'timeout', topics: []});
        scope.value = '1';
        scope.dispatchEvent(new Event('change'));
        expect(f.componentInstance.filter().processes).toEqual([]);
        f.destroy();
    });

    it('offers a Show choice of which part of the system the saved file keeps', async () => {
        const f = create();
        f.componentInstance.views = [{label: 'Everything', topics: []}, {label: 'Network', topics: ['com.apple.cfnetwork:', 'com.apple.network:']}];
        f.componentInstance.source = {start: async () => undefined, stop: async () => undefined, finish: async () => ({kept: 0, total: 0})};
        await f.componentInstance.start();
        f.detectChanges();
        const el = f.nativeElement as HTMLElement;
        const show = Array.from(el.querySelectorAll('label')).find(l => l.textContent!.trim().startsWith('Show'))!.querySelector('select')!;
        expect(Array.from(show.options).map(o => o.textContent!.trim())).toEqual(['Everything', 'Network']);
        expect(f.componentInstance.filter().topics).toEqual([]);
        show.value = '1';
        show.dispatchEvent(new Event('change'));
        expect(f.componentInstance.filter().topics).toEqual(['com.apple.cfnetwork:', 'com.apple.network:']);
        f.destroy();
    });

    it('shows no scope choice for adb logcat, where lines are collected live', async () => {
        const f = create();
        await f.componentInstance.start();
        f.detectChanges();
        expect((f.nativeElement as HTMLElement).querySelectorAll('select').length).toBe(0);
        f.destroy();
    });

    it('says the log is cleared only when the source clears it', () => {
        const f = create();
        f.detectChanges();
        expect(f.nativeElement.textContent).toContain('Starting clears all the logs');
        f.componentInstance.clearsLog = false;
        f.detectChanges();
        expect(f.nativeElement.textContent).not.toContain('Starting clears all the logs');
        expect(f.nativeElement.textContent).toContain('from the moment you start');
    });

    it('still uses adb logcat, cleared first, by default', async () => {
        const f = create();
        f.componentInstance.serial = '10.0.0.5:5555';
        await f.componentInstance.start();
        expect(adb.logcatStart).toHaveBeenCalledWith('10.0.0.5:5555', '', jasmine.any(Function), true);
        f.destroy();
        expect(adb.logcatStop).toHaveBeenCalled();
    });
});
