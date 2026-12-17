import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {ScanDevicesComponent} from '../../shared/components/scan-devices/scan-devices.component';
import {AndroidTvWizardComponent} from './android-tv-wizard.component';

/**
 * Scan the network; a picked TV opens the add wizard on its form step with the IP filled in.
 * Resolves `true` when a TV was added. Shared by the Manage page and the picker.
 */
export function scanAndAddAndroidTv(modals: NgbModal, savedIps: string[]): Promise<boolean> {
    return ScanDevicesComponent.open(modals, 'android-tv', savedIps)
        .then(({ip, name}) => {
            const ref = modals.open(AndroidTvWizardComponent, {size: 'lg', centered: true, scrollable: true});
            const instance = ref.componentInstance as AndroidTvWizardComponent;
            instance.ip = ip;
            instance.name = name ?? '';
            instance.currentStep = 2; // ADB already answers, so the enable-ADB guide is moot
            return ref.result.then(() => true);
        })
        .catch(() => false);
}
