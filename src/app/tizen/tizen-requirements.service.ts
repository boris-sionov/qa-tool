import {Injectable} from '@angular/core';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {SdbService} from '../core/services/sdb.service';
import {TizenPrerequisitesComponent} from '../shared/components/tizen-prerequisites/tizen-prerequisites.component';
import {allInstalled, saveReady} from '../shared/components/tizen-prerequisites/saved-check';
import {TizenStateService} from './tizen-state.service';

/**
 * The Samsung requirements check, kept for the life of the app.
 *
 * Entering Samsung checks quietly. Everything installed: that is remembered (across app starts too)
 * and Samsung just opens. Anything missing: the requirements page opens, on every entry, until the
 * last tool is installed. The button next to Add New Device on the Manage page opens the page any
 * time. Only the page saves its full results: a quiet check that saved them would hide from the page
 * what changed since QA last looked.
 */
@Injectable({providedIn: 'root'})
export class TizenRequirementsService {
    /** Whether the last check found something missing; the Manage button turns amber then. */
    missing = false;
    /** Whether this app start has already seen everything installed. */
    private verified = false;
    private pageOpen = false;

    constructor(private sdb: SdbService, private state: TizenStateService, private modalService: NgbModal) {}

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
     * Called on entering Samsung. Never holds Samsung up: with everything remembered as installed
     * the check runs behind the open page, once per app start; with something missing — or nothing
     * known yet, as on a first start — the page opens as soon as the check says so, every time.
     */
    async autoCheck(): Promise<void> {
        if (this.pageOpen || this.verified) return;
        await this.run();
        if (this.missing) await this.open();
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
