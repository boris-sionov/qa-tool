// backend-client.ts and remote-command.service.ts import each other; the app loads the second first,
// and so must a spec that reaches BackendClient through a service.
import '../../core/services/remote-command.service';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {AdbService} from '../../core/services/adb.service';
import {AndroidTvRemoteComponent} from './android-tv-remote.component';

interface Deferred {
    resolve: () => void;
    reject: (e: unknown) => void;
    promise: Promise<void>;
}

function deferred(): Deferred {
    let resolve!: () => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {resolve, reject, promise};
}

/** Lets the component's pump loop run on after a promise it awaited was settled. */
const flush = () => new Promise<void>(r => setTimeout(r));

describe('AndroidTvRemoteComponent', () => {
    let keyEvent: jasmine.Spy;
    let inputText: jasmine.Spy;
    let remote: AndroidTvRemoteComponent;
    let calls: Array<['key', string[]] | ['text', string]>;
    let pendingCalls: Deferred[];

    /** Every call waits for the test to settle it, in the order the calls were made. */
    function holding(): Promise<void> {
        const d = deferred();
        pendingCalls.push(d);
        return d.promise;
    }

    beforeEach(() => {
        calls = [];
        pendingCalls = [];
        keyEvent = jasmine.createSpy('keyEvent').and.callFake((_serial: string, keys: string[]) => {
            calls.push(['key', keys]);
            return holding();
        });
        inputText = jasmine.createSpy('inputText').and.callFake((_serial: string, text: string) => {
            calls.push(['text', text]);
            return holding();
        });
        const adbStub = {keyEvent, inputText};
        remote = new AndroidTvRemoteComponent({dismiss() {}} as NgbActiveModal, adbStub as unknown as AdbService);
        remote.serial = '192.168.1.5:5555';
    });

    /** Settles the oldest call still waiting and lets the pump move on. */
    async function release(): Promise<void> {
        pendingCalls.shift()!.resolve();
        await flush();
    }

    function keydown(key: string, target: EventTarget | null = document.body) {
        const preventDefault = jasmine.createSpy('preventDefault');
        remote.onKey({key, target, preventDefault} as unknown as KeyboardEvent);
        return preventDefault;
    }

    it('sends presses made while one is in flight as one call, in order', async () => {
        remote.press('A');
        remote.press('B');
        remote.press('C');
        await release();
        await release();

        expect(keyEvent.calls.allArgs()).toEqual([
            ['192.168.1.5:5555', ['A']],
            ['192.168.1.5:5555', ['B', 'C']],
        ]);
        expect(remote.pressing).toBeNull();
    });

    it('keeps typed text between the keys it was typed between', async () => {
        remote.press('A');
        remote.text = 'x';
        remote.sendText();
        remote.press('B');
        await release();
        await release();
        await release();

        expect(calls).toEqual([['key', ['A']], ['text', 'x'], ['key', ['B']]]);
        expect(remote.text).toBe('');
    });

    it('puts the text back when the send fails', async () => {
        remote.text = 'שלום';
        remote.sendText();
        expect(remote.text).toBe('');

        pendingCalls.shift()!.reject(new Error('Hebrew is not supported'));
        await flush();

        expect(remote.text).toBe('שלום');
        expect(remote.error).toContain('Hebrew is not supported');
    });

    it('does not overwrite newer typing when a failed text is put back', async () => {
        remote.text = 'first';
        remote.sendText();
        remote.text = 'second';

        pendingCalls.shift()!.reject(new Error('refused'));
        await flush();

        expect(remote.text).toBe('second');
        expect(remote.error).toContain('refused');
    });

    it('maps arrows, Enter, Backspace, Home and Space and prevents the default', async () => {
        const enter = keydown('Enter');
        expect(keyEvent).toHaveBeenCalledOnceWith('192.168.1.5:5555', ['KEYCODE_DPAD_CENTER']);
        expect(enter).toHaveBeenCalledTimes(1);
        await release();

        const space = keydown(' ');
        expect(keyEvent.calls.mostRecent().args[1]).toEqual(['KEYCODE_MEDIA_PLAY_PAUSE']);
        expect(space).toHaveBeenCalledTimes(1);
        await release();

        const expected: Record<string, string> = {
            ArrowUp: 'KEYCODE_DPAD_UP',
            ArrowDown: 'KEYCODE_DPAD_DOWN',
            ArrowLeft: 'KEYCODE_DPAD_LEFT',
            ArrowRight: 'KEYCODE_DPAD_RIGHT',
            Backspace: 'KEYCODE_BACK',
            Home: 'KEYCODE_HOME',
        };
        for (const [key, keycode] of Object.entries(expected)) {
            const prevent = keydown(key);
            expect(keyEvent.calls.mostRecent().args[1]).toEqual([keycode]);
            expect(prevent).toHaveBeenCalledTimes(1);
            await release();
        }
    });

    it('ignores keys typed in the text field', () => {
        const input = document.createElement('input');
        const prevent = keydown('Enter', input);

        expect(keyEvent).not.toHaveBeenCalled();
        expect(prevent).not.toHaveBeenCalled();
    });

    it('ignores keys it does not map', () => {
        const prevent = keydown('a');

        expect(keyEvent).not.toHaveBeenCalled();
        expect(prevent).not.toHaveBeenCalled();
    });

    it('shows a failed press and still takes the next one', async () => {
        remote.press('A');
        pendingCalls.shift()!.reject(new Error('boom'));
        await flush();
        expect(remote.error).toContain('boom');

        remote.press('B');
        expect(remote.error).toBeNull();
        await release();

        expect(keyEvent).toHaveBeenCalledTimes(2);
        expect(remote.error).toBeNull();
    });

    it('keeps the error of a failed press when more presses were already queued', async () => {
        remote.press('A');
        remote.press('B');

        pendingCalls.shift()!.reject(new Error('boom'));
        await flush();
        await release();

        expect(keyEvent).toHaveBeenCalledTimes(2);
        expect(remote.error).toContain('boom');
    });
});
