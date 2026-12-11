import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {ScanDevicesComponent} from '../../shared/components/scan-devices/scan-devices.component';
import {TizenWizardComponent} from './tizen-wizard.component';

/**
 * Scan the network; a picked TV opens the add wizard with IP and name filled in. Resolves `true`
 * when a TV was added, so the caller can redraw its list. Shared by the Manage page and the picker.
 */
export function scanAndAddTizen(modals: NgbModal, savedIps: string[]): Promise<boolean> {
    return ScanDevicesComponent.open(modals, 'tizen', savedIps)
        .then(({ip, name, ready}) => {
            const ref = modals.open(TizenWizardComponent, {size: 'lg', centered: true, scrollable: true});
            const instance = ref.componentInstance as TizenWizardComponent;
            instance.ip = ip;
            instance.name = name ?? '';
            // SDB already answers, so the enable-developer-mode guide is moot
            if (ready) instance.startStep = 2;
            return ref.result.then(() => true);
        })
        .catch(() => false);
}
