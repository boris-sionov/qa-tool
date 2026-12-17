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
        f.componentInstance.source = {start: async () => undefined, stop: async () => undefined, finish: async () => ['line 1', 'line 2']};
        await f.componentInstance.start();
        f.detectChanges();
        const text = (f.nativeElement as HTMLElement).textContent!;
        expect(text).toContain('Recording');
        const done = Array.from((f.nativeElement as HTMLElement).querySelectorAll('button')).find(b => b.textContent?.includes('I finished testing'))!;
        expect(done.disabled).toBeFalse();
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
