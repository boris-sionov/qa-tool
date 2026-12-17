// backend-client.ts and remote-command.service.ts import each other; the app loads the second first.
import '../../core/services/remote-command.service';
import {TestBed, fakeAsync, flush, flushMicrotasks} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {Subject} from 'rxjs';
import {AtvInfoComponent} from './atv-info.component';
import {AppleTvStateService} from '../apple-tv-state.service';
import {AppleTvService, AtvDevice, AtvInfo} from '../apple-tv.service';

describe('AtvInfoComponent', () => {
    const gen4: AtvDevice = {udid: 'u1', name: 'gen4', model: 'Apple TV 4K (4th generation)', osVersion: '27.3', connected: true};
    const info: AtvInfo = {name: 'gen4', model: 'Apple TV 4K (4th generation)', productType: 'AppleTV18,1', osVersion: '27.3',
        osBuild: '24K312', serial: 'D60RXG7NHR', udid: 'u1', developerMode: true};

    let state: {devices: AtvDevice[], error: null, current: AtvDevice, changed$: Subject<void>, select: () => void, refresh: jasmine.Spy};

    function render(current = gen4) {
        const service = jasmine.createSpyObj<AppleTvService>('AppleTvService', ['info']);
        service.info.and.resolveTo(info);
        state = {devices: [current], error: null, current, changed$: new Subject<void>(), select: () => undefined, refresh: jasmine.createSpy('refresh').and.resolveTo()};
        TestBed.configureTestingModule({
            imports: [AtvInfoComponent],
            providers: [provideRouter([]), {provide: AppleTvStateService, useValue: state}, {provide: AppleTvService, useValue: service}],
        });
        const fixture = TestBed.createComponent(AtvInfoComponent);
        fixture.detectChanges();
        flushMicrotasks();
        fixture.detectChanges();
        return fixture;
    }

    it('shows tvOS with its build and the serial number', fakeAsync(() => {
        const text = (render().nativeElement as HTMLElement).textContent!;
        expect(text).toContain('27.3 (24K312)');
        expect(text).toContain('D60RXG7NHR');
    }));

    it('refreshes the list once an idle TV answers, so it stops saying Not reachable', fakeAsync(() => {
        render({...gen4, connected: false});
        expect(state.refresh).toHaveBeenCalled();
    }));

    it('copies only the model and tvOS version', fakeAsync(() => {
        const copy = spyOn(navigator.clipboard, 'writeText').and.resolveTo();
        void render().componentInstance.copyDeviceInfo();
        flushMicrotasks();
        expect(copy).toHaveBeenCalledWith('Model: Apple TV 4K (4th generation)\ntvOS Version: 27.3 (24K312)');
        flush();
    }));
});
