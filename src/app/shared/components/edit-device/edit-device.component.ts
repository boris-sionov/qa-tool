import {NgClass} from '@angular/common';
import {Component, ViewChild} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {NgbActiveModal, NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {SpinnerComponent} from '../spinner/spinner.component';
import {DeviceEditorComponent, OpenSshLocalKeyValue, SetupAuthInfoUnion} from '../../../add-device/device-editor/device-editor.component';
import {AppPrivKeyName, Device, NewDeviceAuthentication} from '../../../types';
import {extractMessage} from '../../../core/utils/error.utils';
import {atLeast} from '../../at-least';
import {isIpv4} from '../../ipv4';

export interface EditDeviceOptions {
    title?: string;
    name: string;
    ip: string;
    /** Addresses of the other saved TVs; an edit may not land on one of them. */
    takenIps?: string[];
    /** Does the saving. Throwing keeps the dialog open and shows the message. */
    save: (value: any) => Promise<unknown>;
    /** One optional button on the left of the footer (Samsung: the signing certificate). */
    extra?: {label: string; icon: string; run: () => void};
    /** LG: the saved device. Its own editor (with the passphrase) is shown and `save` gets the new device. */
    lgDevice?: Device;
}

/**
 * The one "Edit device" dialog for every platform: everything the device was saved with is filled in and
 * changeable, and usually only the address changes. Same look as the add wizards.
 */
@Component({
    selector: 'app-edit-device',
    standalone: true,
    imports: [NgClass, FormsModule, SpinnerComponent, DeviceEditorComponent],
    templateUrl: './edit-device.component.html',
    styleUrls: ['./edit-device.component.scss'],
})
export class EditDeviceComponent {
    @ViewChild(DeviceEditorComponent) editor?: DeviceEditorComponent;

    title = 'Edit Device';
    name = '';
    ip = '';
    takenIps: string[] = [];
    save: (value: any) => Promise<unknown> = async () => undefined;
    extra?: EditDeviceOptions['extra'];
    lgDevice?: Device;

    saving = false;
    error: string | null = null;

    constructor(public modal: NgbActiveModal) {}

    /** Opens the dialog; resolves once saved, rejects when it is closed without saving. */
    static open(modals: NgbModal, opts: EditDeviceOptions): Promise<unknown> {
        const ref = modals.open(EditDeviceComponent, {size: 'lg', centered: true, scrollable: true});
        Object.assign(ref.componentInstance, opts);
        return ref.result;
    }

    get ipValid(): boolean {
        return isIpv4(this.ip);
    }

    get ipTaken(): boolean {
        return this.takenIps.includes(this.ip.trim());
    }

    get valid(): boolean {
        return !!this.name.trim() && this.ipValid && !this.ipTaken;
    }

    get deviceAuth(): SetupAuthInfoUnion {
        const d = this.lgDevice!;
        if (d.password) {
            return {type: NewDeviceAuthentication.Password, value: d.password};
        } else if (d.username === 'prisoner') {
            return {type: NewDeviceAuthentication.DevKey, value: d.passphrase!};
        } else if (d.privateKey?.openSsh === AppPrivKeyName) {
            return {type: NewDeviceAuthentication.AppKey, value: null};
        }
        return {type: NewDeviceAuthentication.LocalKey, value: new OpenSshLocalKeyValue(d.privateKey!.openSsh, d.passphrase)};
    }

    async submit(): Promise<void> {
        if (this.saving) return;
        if (this.lgDevice ? !this.editor?.valid : !this.valid) return;
        this.saving = true;
        this.error = null;
        try {
            const value = this.lgDevice ? await this.editor!.submit() : {name: this.name.trim(), ip: this.ip.trim()};
            await atLeast(() => this.save(value));
            this.modal.close(true);
        } catch (e) {
            this.error = extractMessage(e, 'Failed to save');
        } finally {
            this.saving = false;
        }
    }
}
