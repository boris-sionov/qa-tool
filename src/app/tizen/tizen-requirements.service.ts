import {Injectable} from '@angular/core';
import {Router} from '@angular/router';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {SdbService} from '../core/services/sdb.service';
import {TizenPrerequisitesComponent} from '../shared/components/tizen-prerequisites/tizen-prerequisites.component';
import {allInstalled, saveReady} from '../shared/components/tizen-prerequisites/saved-check';
import {TizenStateService} from './tizen-state.service';

/**
 * The Samsung requirements check, kept for the life of the app.
 *
 * Before Samsung opens there is a page (`/tizen-setup`, behind `tizenSetupGuard`). Entering Samsung
 * then checks quietly: everything installed is remembered (across app starts too), anything missing
 * goes back to the page. The button next to Add New Device on the Manage page opens the same list as
 * a dialog. Only the list saves its full results: a quiet check that saved them would hide from it
 * what changed since QA last looked.
 */
@Injectable({providedIn: 'root'})
export class TizenRequirementsService {
    /** Whether the last check found something missing; the Manage button turns amber then. */
    missing = false;
    /** Whether this app start has already seen everything installed. */
    private verified = false;
    private pageOpen = false;

    constructor(private sdb: SdbService, private state: TizenStateService, private modalService: NgbModal, private router: Router) {}

    /** Opens the requirements page, then checks again in case something was fixed meanwhile. */
    async open(): Promise<void> {
        if (this.pageOpen) return;
        this.pageOpen = true;
        try {
            await TizenPrerequisitesComponent.open(this.modalService);
        } finally {
            this.pageOpen = false;
        }
        await this.run();
    }

    /**
     * Called on entering Samsung. Never holds Samsung up: the check runs behind the open page, once
     * per app start while everything is there.
     */
    async autoCheck(): Promise<void> {
        if (this.pageOpen || this.verified) return;
        await this.run();
        // Passed earlier and something has gone since. Only while QA is still in Samsung.
        if (this.missing && this.router.url.startsWith('/tizen/')) {
            await this.router.navigate(['/tizen-setup'], {queryParams: {then: this.router.url}});
        }
    }

    private async run(): Promise<void> {
        try {
            const result = await this.sdb.checkPrerequisites(this.state.getStudioPath());
            this.missing = !allInstalled(result);
            this.verified = !this.missing;
            saveReady(this.verified);
        } catch {
            // The check itself failing says nothing about the tools; leave the last answer.
        }
    }
}
