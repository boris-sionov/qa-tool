// backend-client.ts and remote-command.service.ts import each other; the app loads the second first.
import '../../core/services/remote-command.service';
import {ComponentFixture, TestBed, fakeAsync, flushMicrotasks} from '@angular/core/testing';
import {NgbModal, NgbModalRef} from '@ng-bootstrap/ng-bootstrap';
import {CollectLogsComponent} from '../../shared/components/collect-logs/collect-logs.component';
import {provideRouter} from '@angular/router';
import {Subject} from 'rxjs';
import {AtvAppsComponent} from './atv-apps.component';
import {ATV_LOG_VIEWS, atvAppRows} from './atv-app-rows';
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
        service.logFinish.and.resolveTo({kept: 1, total: 5});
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
        const filter = {processes: ['FreeTV'], minLevel: 'error' as const, text: 'timeout', topics: [] as string[]};
        expect(await instance.source!.finish!('/tmp/x.txt', filter)).toEqual({kept: 1, total: 5});
        expect(service.logFinish).toHaveBeenCalledWith('/tmp/x.txt', filter);
        await instance.source!.stop();
        expect(service.logStop).toHaveBeenCalled();
    });

    it('Collect logs offers FreeTV only, then all the apps, then everything', async () => {
        const f = render(gen4);
        const app = (bundleId: string, name: string, dir: string) => ({bundleId, name, version: '1', build: '1', path: `file:///x/${dir}.app/`});
        f.componentInstance.apps = atvAppRows([
            app('tv.freetv.ios', 'FreeTV', 'FreeTV'), app('tv.freetv.ios.uat', 'UAT FreeTV', 'FreeTV'), app('com.netflix.Netflix', 'Netflix', 'Hopper'),
        ]);
        const instance: Partial<CollectLogsComponent> = {};
        spyOn(f.debugElement.injector.get(NgbModal), 'open').and.returnValue({componentInstance: instance, result: new Promise(() => undefined)} as NgbModalRef);
        button(f, 'Collect logs')!.click();
        expect(instance.views).toBe(ATV_LOG_VIEWS);
        expect(instance.scopes).toEqual([
            {label: 'FreeTV only', processes: ['FreeTV']},
            {label: 'My apps (2)', processes: ['FreeTV', 'Hopper']},
            {label: 'Everything on the TV', processes: []},
        ]);
    });

    it('Collect logs with no FreeTV on the TV offers all the apps and everything', () => {
        const f = render(gen4);
        f.componentInstance.apps = atvAppRows([{bundleId: 'com.netflix.Netflix', name: 'Netflix', version: '1', build: '1', path: 'file:///x/Hopper.app/'}]);
        const instance: Partial<CollectLogsComponent> = {};
        spyOn(f.debugElement.injector.get(NgbModal), 'open').and.returnValue({componentInstance: instance, result: new Promise(() => undefined)} as NgbModalRef);
        button(f, 'Collect logs')!.click();
        expect(instance.scopes!.map(s => s.label)).toEqual(['My apps (1)', 'Everything on the TV']);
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
