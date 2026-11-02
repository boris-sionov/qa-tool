import {Component, HostListener, Input} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {AdbService} from '../../core/services/adb.service';
import {SavedDevice} from '../adb-state.service';
import {extractMessage} from '../../core/utils/error.utils';

/** Computer keys that drive the remote while the dialog is open. */
const KEYBOARD: Record<string, string> = {
    ArrowUp: 'KEYCODE_DPAD_UP',
    ArrowDown: 'KEYCODE_DPAD_DOWN',
    ArrowLeft: 'KEYCODE_DPAD_LEFT',
    ArrowRight: 'KEYCODE_DPAD_RIGHT',
    Enter: 'KEYCODE_DPAD_CENTER',
    Backspace: 'KEYCODE_BACK',
    Home: 'KEYCODE_HOME',
    ' ': 'KEYCODE_MEDIA_PLAY_PAUSE',
};

@Component({
    selector: 'app-android-tv-remote',
    templateUrl: './android-tv-remote.component.html',
    styleUrls: [
        '../../tizen/remote-dialog/tizen-remote-dialog.component.scss',
        './android-tv-remote.component.scss',
    ],
})
export class AndroidTvRemoteComponent {
    @Input() device!: SavedDevice;
    @Input() serial = '';

    pressing: string | null = null;
    error: string | null = null;
    text = '';

    // Every press is its own adb round trip. Presses queue rather than being dropped, so a
    // run of Downs lands as the same run on the TV, in order.
    private queue: Promise<void> = Promise.resolve();

    constructor(public modal: NgbActiveModal, private adb: AdbService) {}

    press(keycode: string): void {
        this.run(keycode, () => this.adb.keyEvent(this.serial, keycode));
    }

    sendText(): void {
        const text = this.text;
        if (!text) return;
        this.text = '';
        this.run('text', () => this.adb.inputText(this.serial, text));
    }

    @HostListener('document:keydown', ['$event'])
    onKey(event: KeyboardEvent): void {
        if ((event.target as HTMLElement | null)?.closest('input, textarea')) return;
        const keycode = KEYBOARD[event.key];
        if (!keycode) return;
        event.preventDefault();
        this.press(keycode);
    }

    private run(key: string, action: () => Promise<void>): void {
        this.queue = this.queue.then(async () => {
            this.pressing = key;
            this.error = null;
            try {
                await action();
            } catch (e) {
                this.error = extractMessage(e);
            } finally {
                this.pressing = null;
            }
        });
    }
}
