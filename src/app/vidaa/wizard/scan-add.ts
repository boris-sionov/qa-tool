import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {ScanDevicesComponent} from '../../shared/components/scan-devices/scan-devices.component';
import {VidaaWizardComponent} from './vidaa-wizard.component';

/** Opens the add wizard; resolves `true` when a TV was saved. */
export function addVidaa(modals: NgbModal, preset: Partial<VidaaWizardComponent> = {}): Promise<boolean> {
    const ref = modals.open(VidaaWizardComponent, {size: 'lg', centered: true, scrollable: true});
    Object.assign(ref.componentInstance, preset);
    return ref.result.then(() => true, () => false);
}

/** Scan the network; a picked TV opens the wizard past the TV guide, with IP and name filled in. */
export function scanAndAddVidaa(modals: NgbModal, savedIps: string[]): Promise<boolean> {
    return ScanDevicesComponent.open(modals, 'vidaa', savedIps)
        .then(({ip, name}) => addVidaa(modals, {ip, name: name ?? '', step: 2}))
        .catch(() => false);
}
