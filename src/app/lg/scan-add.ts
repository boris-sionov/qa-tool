import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {ScanDevicesComponent} from '../shared/components/scan-devices/scan-devices.component';
import {LgComponent} from './lg.component';

/** Scan the network; a picked LG opens the add wizard with its address filled in. */
export async function scanAndAddLg(modals: NgbModal, lg: LgComponent | null, savedHosts: string[]): Promise<void> {
    const scanned = await ScanDevicesComponent.open(modals, 'webos', savedHosts).catch(() => null);
    if (scanned) lg?.openSetupDevice(true, scanned);
}
