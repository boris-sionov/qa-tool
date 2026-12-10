import {ScannedTv} from "../shared/components/scan-devices/scan-devices.component";
import {Component, Injector} from '@angular/core';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {DeviceManagerService} from '../core/services';
import {WizardComponent} from "../add-device/wizard/wizard.component";
import {noop} from "rxjs";

@Component({
    selector: 'app-lg',
    templateUrl: './lg.component.html',
    styleUrls: ['./lg.component.scss']
})
export class LgComponent {

    constructor(
        public deviceManager: DeviceManagerService,
        private modalService: NgbModal,
    ) {
    }

    /** `scanned`: a TV Scan Devices found, whose address and name the form starts with. */
    openSetupDevice(cancellable: boolean, scanned?: ScannedTv): void {
        const ref = this.modalService.open(WizardComponent, {
            size: 'xl', centered: true, scrollable: true,
            injector: Injector.create({
                providers: [
                    {provide: 'cancellable', useValue: cancellable},
                    {provide: 'scannedTv', useValue: scanned ?? null},
                ]
            }),
        });
        ref.result.catch(noop);
    }

    defaultDragOver(event: DragEvent): void {
        event.preventDefault();
    }

    defaultDragEnter(event: DragEvent): void {
        const transfer = event.dataTransfer!;
        if (transfer.items.length != 1 || transfer.items[0].kind != 'file') {
            return;
        }
        event.preventDefault();
        console.log('defaultDragEnter', event.type, transfer.items.length && transfer.items[0]);
    }

    defaultDragLeave(event: DragEvent): void {
        const dataTransfer = event.dataTransfer!;
        console.log('defaultDragLeave', dataTransfer.items.length && dataTransfer.items[0]);
    }

    defaultDrop(event: DragEvent): boolean {
        console.log('defaultDrop', event);
        event.stopPropagation();
        event.preventDefault();
        return false;
    }
}
