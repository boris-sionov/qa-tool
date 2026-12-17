import {Component, OnDestroy, OnInit} from '@angular/core';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {Subscription} from 'rxjs';
import {AppleTvStateService} from '../apple-tv-state.service';
import {SpinnerComponent} from '../../shared/components/spinner/spinner.component';

/**
 * How to pair an Apple TV with this Mac in Xcode, the steps that worked on gen4. Waits for the
 * device list and closes itself, with the new TV, when one that was not there before appears.
 */
@Component({
    selector: 'app-atv-pair-dialog',
    standalone: true,
    imports: [SpinnerComponent],
    templateUrl: './atv-pair-dialog.component.html',
    styleUrls: ['../../android-tv/approval/adb-approval.component.scss', './atv-pair-dialog.component.scss'],
})
export class AtvPairDialogComponent implements OnInit, OnDestroy {
    private known = new Set<string>();
    private sub?: Subscription;

    constructor(public modal: NgbActiveModal, private state: AppleTvStateService) {}

    ngOnInit(): void {
        this.known = new Set((this.state.devices ?? []).map(d => d.udid));
        this.sub = this.state.changed$.subscribe(() => {
            const added = (this.state.devices ?? []).find(d => !this.known.has(d.udid));
            if (added) this.modal.close(added);
        });
    }

    ngOnDestroy(): void {
        this.sub?.unsubscribe();
    }
}
