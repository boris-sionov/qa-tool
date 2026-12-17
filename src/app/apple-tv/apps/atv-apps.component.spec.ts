// backend-client.ts and remote-command.service.ts import each other; the app loads the second first.
import '../../core/services/remote-command.service';
import {ComponentFixture, TestBed, fakeAsync, flushMicrotasks} from '@angular/core/testing';
import {NgbModal, NgbModalRef} from '@ng-bootstrap/ng-bootstrap';
import {CollectLogsComponent} from '../../shared/components/collect-logs/collect-logs.component';
import {provideRouter} from '@angular/router';
import {Subject} from 'rxjs';
import {AtvAppsComponent} from './atv-apps.component';
import {AppleTvStateService} from '../apple-tv-state.service';
import {AppleTvService, AtvDevice} from '../apple-tv.service';

describe('AtvAppsComponent', () => {
    const gen4: AtvDevice = {udid: 'u1', name: 'gen4', model: 'Apple TV 4K', osVersion: '27.3', connected: true};
    let service: jasmine.SpyObj<AppleTvService>;
    let state: {devices: AtvDevice[], error: null, current: AtvDevice | null, changed$: Subject<void>, select: () => void, refresh: jasmine.Spy};

    function render(current: AtvDevice, appsError?: Error): ComponentFixture<AtvAppsComponent> {
        service = jasmine.createSpyObj<AppleTvService>('AppleTvService', ['apps', 'launch', 'kill', 'uninstall', 'screenshot', 'logStart', 'logFinish', 'logStop']);
        if (appsError) service.apps.and.rejectWith(appsError);
        else service.apps.and.resolveTo([]);
        service.launch.and.resolveTo();
        service.logStart.and.resolveTo();
        service.logStop.and.resolveTo();
        service.logFinish.and.resolveTo(['a line']);
        state = {devices: [current], error: null, current, changed$: new Subject<void>(), select: () => undefined, refresh: jasmine.createSpy('refresh').and.resolveTo()};
        TestBed.configureTestingModule({
            imports: [AtvAppsComponent],
            providers: [provideRouter([]), {provide: AppleTvStateService, useValue: state}, {provide: AppleTvService, useValue: service}],
        });
        const fixture = TestBed.createComponent(AtvAppsComponent);
        fixture.detectChanges();
        return fixture;
    }

    const button = (f: ComponentFixture<unknown>, label: string) =>
        Array.from((f.nativeElement as HTMLElement).querySelectorAll('button')).find(b => b.textContent?.trim() === label);

    it('Collect logs opens the dialog on the Apple TV log of the open TV', async () => {
        const f = render(gen4);
        const instance: Partial<CollectLogsComponent> = {};
        const open = spyOn(f.debugElement.injector.get(NgbModal), 'open').and.returnValue({componentInstance: instance, result: new Promise(() => undefined)} as NgbModalRef);
        button(f, 'Collect logs')!.click();
        expect(open).toHaveBeenCalledWith(CollectLogsComponent, jasmine.anything());
        expect(instance.deviceName).toBe('gen4');
        expect(instance.clearsLog).toBeFalse();
        await instance.source!.start(() => undefined);
        expect(service.logStart).toHaveBeenCalledWith('u1');
        expect(await instance.source!.finish!()).toEqual(['a line']);
        await instance.source!.stop();
        expect(service.logStop).toHaveBeenCalled();
    });

    it('has no screen recording', () => {
        expect(button(render(gen4), 'Record screen')).toBeUndefined();
    });

    it('tries an idle TV before calling it unreachable, and refreshes the list once it answers', fakeAsync(() => {
        const idle = {...gen4, connected: false};
        const f = render(idle);
        flushMicrotasks();
        expect(service.apps).toHaveBeenCalledWith('u1');
        expect(state.refresh).toHaveBeenCalled();
        f.detectChanges();
        expect((f.nativeElement as HTMLElement).textContent).not.toContain("isn't reachable");
    }));

    it('says the TV is not reachable when it does not answer', fakeAsync(() => {
        const f = render({...gen4, connected: false}, new Error('ERROR: The device is not connected'));
        flushMicrotasks();
        f.detectChanges();
        expect((f.nativeElement as HTMLElement).textContent).toContain("gen4 isn't reachable. Wake the TV and try again.");
    }));

    it('opens TestFlight on the TV', fakeAsync(() => {
        const f = render(gen4);
        button(f, 'Open TestFlight')!.click();
        flushMicrotasks();
        expect(service.launch).toHaveBeenCalledWith('u1', 'com.apple.TestFlight');
    }));
});
