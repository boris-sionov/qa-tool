// backend-client.ts and remote-command.service.ts import each other; the app loads the second first.
import '../../core/services/remote-command.service';
import {TestBed} from '@angular/core/testing';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {Subject} from 'rxjs';
import {AtvPairDialogComponent} from './atv-pair-dialog.component';
import {AppleTvStateService} from '../apple-tv-state.service';
import {AtvDevice} from '../apple-tv.service';

describe('AtvPairDialogComponent', () => {
    const gen4: AtvDevice = {udid: 'u1', name: 'gen4', model: 'Apple TV 4K', osVersion: '27.3', connected: true};

    it('closes by itself when a newly paired Apple TV shows up', () => {
        const state = {devices: [] as AtvDevice[], error: null, changed$: new Subject<void>()};
        const modal = jasmine.createSpyObj<NgbActiveModal>('NgbActiveModal', ['close', 'dismiss']);
        TestBed.configureTestingModule({
            imports: [AtvPairDialogComponent],
            providers: [{provide: AppleTvStateService, useValue: state}, {provide: NgbActiveModal, useValue: modal}],
        });
        const fixture = TestBed.createComponent(AtvPairDialogComponent);
        fixture.detectChanges();
        expect((fixture.nativeElement as HTMLElement).textContent).toContain('Remote App and Devices');

        state.changed$.next();
        expect(modal.close).not.toHaveBeenCalled();
        state.devices = [gen4];
        state.changed$.next();
        expect(modal.close).toHaveBeenCalledWith(gen4);
    });
});
