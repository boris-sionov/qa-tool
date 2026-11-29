import {Component, NgZone, OnInit} from '@angular/core';
import {CommonModule} from '@angular/common';
import {NgbActiveModal, NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {
    SdbService, StudioInstallProgress, TizenPrereqCheck, TizenPrerequisites,
} from '../../../core/services/sdb.service';
import {TizenStateService} from '../../../tizen/tizen-state.service';
import {extractMessage} from '../../../core/utils/error.utils';
import {ExternalLinkDirective} from '../../directives';
import {FixGuide, fixGuidesFor, osLabel, studioInstallDir, TIZEN_LICENCE_LINK} from './tizen-fix-guides';
import {changedChecks, loadSavedCheck, saveCheck} from './saved-check';
import {SpinnerComponent} from '../spinner/spinner.component';

/**
 * Lists what the Samsung flows need installed on this machine — sdb, Tizen Studio, its CLI and
 * Java — with ✓ / ✕ and a fix for each miss, so QA finds out before an install fails halfway.
 *
 * It opens on the last saved check, checks again straight away, and marks every row that came out
 * different from the saved one.
 */
@Component({
    selector: 'app-tizen-prerequisites',
    standalone: true,
    imports: [SpinnerComponent, CommonModule, ExternalLinkDirective],
    templateUrl: './tizen-prerequisites.component.html',
    styleUrls: ['./tizen-prerequisites.component.scss'],
})
export class TizenPrerequisitesComponent implements OnInit {
    checks: TizenPrereqCheck[] = [];
    studioPath: string | null = null;
    /** How to fix what failed, for this computer's OS. */
    guides: FixGuide[] = [];
    os = '';
    running = false;
    error: string | null = null;
    /** When the results on screen were checked. */
    checkedAt: number | null = null;
    /** Rows that differ from the check before, with the row as it was (`null`: a new row). */
    changes = new Map<string, TizenPrereqCheck | null>();

    /** The one-click Tizen Studio install: needs the user's acceptance of Samsung's licence first. */
    readonly licenceLink = TIZEN_LICENCE_LINK;
    licenceAccepted = false;
    installing = false;
    installProgress: StudioInstallProgress | null = null;
    installError: string | null = null;
    /** Where the one-click install will put Tizen Studio, for this computer's OS. */
    installDir = '';

    constructor(
        public modal: NgbActiveModal,
        private sdb: SdbService,
        private state: TizenStateService,
        private zone: NgZone,
    ) {}

    static open(modalService: NgbModal): Promise<void> {
        const ref = modalService.open(TizenPrerequisitesComponent, {centered: true, scrollable: true, size: 'lg'});
        return ref.result.then(() => undefined, () => undefined);
    }

    ngOnInit(): void {
        const saved = loadSavedCheck();
        if (saved) this.show(saved.result, saved.at);
        void this.run();
    }

    get failed(): number {
        return this.checks.filter(c => c.status === 'fail').length;
    }

    async run(): Promise<void> {
        this.running = true;
        this.error = null;
        try {
            const result = await this.sdb.checkPrerequisites(this.state.getStudioPath());
            this.changes = changedChecks(loadSavedCheck()?.result ?? null, result);
            this.show(result, saveCheck(result).at);
        } catch (e) {
            this.error = extractMessage(e, 'Could not run the checks');
        } finally {
            this.running = false;
        }
    }

    private show(result: TizenPrerequisites, at: number): void {
        this.checks = result.checks;
        this.studioPath = result.studioPath;
        this.guides = fixGuidesFor(result);
        this.os = osLabel(result.os, result.arch);
        this.installDir = studioInstallDir(result.os);
        this.checkedAt = at;
    }

    /**
     * Installs Tizen Studio's CLI for the user, then checks again. Only reachable once they ticked
     * the licence box — the installer runs with `--accept-license`, which accepts it on their behalf.
     */
    async installStudio(): Promise<void> {
        if (!this.licenceAccepted || this.installing) return;
        this.installing = true;
        this.installError = null;
        this.installProgress = {step: 'downloading', message: 'Starting…', percent: 0};
        try {
            await this.sdb.installTizenStudio(p => this.zone.run(() => (this.installProgress = p)));
            this.installProgress = null;
            await this.run();
        } catch (e) {
            this.installError = extractMessage(e, 'The Tizen Studio install failed');
            this.installProgress = null;
        } finally {
            this.installing = false;
        }
    }

    /** The tool being opened. The backend answers once its window is up — a few seconds, since both
     *  are Java programs — so the button says so meanwhile instead of looking like nothing happened. */
    opening: 'device' | 'certificate' | null = null;

    /** Opens Tizen Studio's Device Manager or Certificate Manager from the Studio the check found. */
    async openTool(tool: 'device' | 'certificate'): Promise<void> {
        if (!this.studioPath || this.opening) return;
        this.opening = tool;
        try {
            await (tool === 'device'
                ? this.sdb.openDeviceManager(this.studioPath)
                : this.sdb.openCertificateManager(this.studioPath));
        } catch (e) {
            this.error = extractMessage(e, `Failed to open ${tool === 'device' ? 'Device' : 'Certificate'} Manager`);
        } finally {
            this.opening = null;
        }
    }
}
