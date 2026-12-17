// backend-client.ts and remote-command.service.ts import each other; the app loads the second first,
// and so must a spec that reaches BackendClient through a service.
import '../core/services/remote-command.service';
import {fakeAsync, flushMicrotasks, tick} from '@angular/core/testing';
import {AppleTvStateService} from './apple-tv-state.service';
import {AppleTvService, AtvDevice} from './apple-tv.service';

describe('AppleTvStateService', () => {
    const gen4: AtvDevice = {udid: 'u1', name: 'gen4', model: 'Apple TV 4K (4th generation)', osVersion: '27.3', connected: true};

    function create(answers: (AtvDevice[] | Error)[]) {
        let calls = 0;
        const service = {
            listDevices: () => {
                const answer = answers[Math.min(calls++, answers.length - 1)];
                return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
            },
        } as unknown as AppleTvService;
        return {state: new AppleTvStateService(service), calls: () => calls};
    }

    it('polls every 5 s while started, and not after stop', fakeAsync(() => {
        const {state, calls} = create([[gen4]]);
        state.start();
        tick(10000);
        expect(calls()).toBe(3);
        state.stop();
        tick(10000);
        expect(calls()).toBe(3);
    }));

    it('skips a tick while the previous call to devicectl is still running', fakeAsync(() => {
        let calls = 0;
        let answer: (d: AtvDevice[]) => void = () => undefined;
        const service = {listDevices: () => { calls++; return new Promise<AtvDevice[]>(r => answer = r); }} as unknown as AppleTvService;
        const state = new AppleTvStateService(service);
        state.start();
        tick(20000);
        expect(calls).toBe(1);
        answer([gen4]);
        flushMicrotasks();
        tick(5000);
        expect(calls).toBe(2);
        state.stop();
        answer([gen4]);
        flushMicrotasks();
    }));

    it('opens no TV until one is picked', fakeAsync(() => {
        const {state} = create([[gen4]]);
        state.start();
        flushMicrotasks();
        expect(state.current).toBeNull();
        state.stop();
    }));

    it('keeps the picked TV fresh', fakeAsync(() => {
        const {state} = create([[gen4], [{...gen4, connected: false}]]);
        state.start();
        flushMicrotasks();
        state.select('u1');
        expect(state.current?.connected).toBeTrue();
        tick(5000);
        expect(state.current?.connected).toBeFalse();
        state.stop();
    }));

    it('drops the pick when the TV is no longer paired', fakeAsync(() => {
        const {state} = create([[gen4], []]);
        state.start();
        flushMicrotasks();
        state.select('u1');
        tick(5000);
        expect(state.current).toBeNull();
        state.stop();
    }));

    it('reports a missing Xcode and keeps the list unknown', fakeAsync(() => {
        const {state} = create([new Error('Apple TV needs Xcode. Install it from the App Store, open it once, then try again.')]);
        state.start();
        flushMicrotasks();
        expect(state.error).toContain('Xcode');
        expect(state.devices).toBeNull();
        state.stop();
    }));
});
