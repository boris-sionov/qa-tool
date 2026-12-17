// backend-client.ts and remote-command.service.ts import each other; the app loads the second first.
import './remote-command.service';
import {TestBed} from '@angular/core/testing';
import {ConnectionCheckService} from './connection-check.service';
import {AppleTvService} from '../../apple-tv/apple-tv.service';

describe('ConnectionCheckService.appleTv', () => {
    let atv: jasmine.SpyObj<AppleTvService>;
    let service: ConnectionCheckService;

    beforeEach(() => {
        atv = jasmine.createSpyObj<AppleTvService>('AppleTvService', ['info']);
        TestBed.configureTestingModule({providers: [{provide: AppleTvService, useValue: atv}]});
        service = TestBed.inject(ConnectionCheckService);
    });

    it('is connected when devicectl answers for the TV', async () => {
        atv.info.and.resolveTo({} as never);
        const verdict = await service.appleTv({udid: 'u1', name: 'gen4'});
        expect(atv.info).toHaveBeenCalledWith('u1');
        expect(verdict.ok).toBeTrue();
        expect(verdict.status).toBe('connected');
    });

    it('names the usual causes when devicectl does not answer', async () => {
        atv.info.and.rejectWith(new Error('timed out'));
        const verdict = await service.appleTv({udid: 'u1', name: 'gen4'});
        expect(verdict.ok).toBeFalse();
        expect(verdict.status).toBe('failed');
        expect(verdict.detail).toContain('gen4 did not answer');
        expect(verdict.detail).toContain('still paired in Xcode');
    });
});
