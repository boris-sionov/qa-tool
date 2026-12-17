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

    // Presses made while one is still on its way wait here, and then all go to the TV in one
    // `input keyevent` call — on a TV where every call takes about a second, sending them one
    // by one leaves a run of Downs trailing seconds behind the clicks. Order is kept; text
    // sits between the keys it was typed between. Text that fails to send goes back into the
    // field (when it is still empty), so what was typed is not lost.
    private pending: Array<{key: string} | {text: string}> = [];
    private busy = false;

    constructor(public modal: NgbActiveModal, private adb: AdbService) {}

    press(keycode: string): void {
        this.pending.push({key: keycode});
        this.pump();
    }

    sendText(): void {
        const text = this.text;
        if (!text) return;
        this.text = '';
        this.pending.push({text});
        this.pump();
    }

    @HostListener('document:keydown', ['$event'])
    onKey(event: KeyboardEvent): void {
        if ((event.target as HTMLElement | null)?.closest('input, textarea')) return;
        const keycode = KEYBOARD[event.key];
        if (!keycode) return;
        event.preventDefault();
        this.press(keycode);
    }

    private async pump(): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        this.error = null;
        while (this.pending.length) {
            const next = this.pending[0];
            let action: Promise<void>;
            if ('text' in next) {
                this.pending.shift();
                this.pressing = 'text';
                action = this.adb.inputText(this.serial, next.text);
            } else {
                const end = this.pending.findIndex(p => 'text' in p);
                const keys = this.pending.splice(0, end < 0 ? this.pending.length : end) as Array<{key: string}>;
                this.pressing = keys[keys.length - 1].key;
                action = this.adb.keyEvent(this.serial, keys.map(k => k.key));
            }
            try {
                await action;
            } catch (e) {
                this.error = extractMessage(e);
                if ('text' in next && !this.text) this.text = next.text;
            }
        }
        this.pressing = null;
        this.busy = false;
    }
}
