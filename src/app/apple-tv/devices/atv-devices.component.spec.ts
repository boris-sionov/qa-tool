// backend-client.ts and remote-command.service.ts import each other; the app loads the second first.
import '../../core/services/remote-command.service';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {Subject} from 'rxjs';
import {AtvDevicesComponent} from './atv-devices.component';
import {AppleTvStateService} from '../apple-tv-state.service';
import {AtvDevice} from '../apple-tv.service';

describe('AtvDevicesComponent', () => {
    const gen4: AtvDevice = {udid: 'u1', name: 'gen4', model: 'Apple TV 4K (4th generation)', osVersion: '27.3', connected: true};

    function render(devices: AtvDevice[] | null, error: string | null): HTMLElement {
        const state = {devices, error, changed$: new Subject<void>(), select: () => undefined} as unknown as AppleTvStateService;
        TestBed.configureTestingModule({
            imports: [AtvDevicesComponent],
            providers: [provideRouter([]), {provide: AppleTvStateService, useValue: state}],
        });
        const fixture = TestBed.createComponent(AtvDevicesComponent);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    it('says Xcode is required when devicectl cannot run', () => {
        const el = render(null, 'Apple TV needs Xcode. Install it from the App Store, open it once, then try again.');
        expect(el.textContent).toContain('Xcode is required');
    });

    it('lists the paired Apple TVs with model and tvOS, no Scan, and only Check connection on a row', () => {
        const el = render([gen4], null);
        expect(el.textContent).toContain('1 paired with this Mac');
        expect(el.textContent).toContain('gen4');
        expect(el.textContent).toContain('Apple TV 4K (4th generation) · tvOS 27.3');
        expect(el.querySelector('.scan-btn')).toBeNull();
        // Edit, Disconnect and Delete are Xcode's business; the one thing a row can do is ask the TV.
        const buttons = Array.from(el.querySelectorAll('.row-btn')).map(b => b.getAttribute('title'));
        expect(buttons).toEqual(['Check the connection']);
    });
});
