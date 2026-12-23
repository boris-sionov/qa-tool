import {Component, OnInit, Optional} from '@angular/core';
import {ActivatedRoute, Router} from '@angular/router';
import {CommonModule} from '@angular/common';
import {open as showOpenDialog} from '@tauri-apps/plugin-dialog';
import {NgbActiveModal, NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {SdbService, TizenPrereqCheck, TizenPrerequisites} from '../../../core/services/sdb.service';
import {TizenStateService} from '../../../tizen/tizen-state.service';
import {extractMessage} from '../../../core/utils/error.utils';
import {ExternalLinkDirective} from '../../directives';
import {FixGuide, fixGuidesFor, osLabel} from './tizen-fix-guides';
import {allInstalled, changedChecks, loadSavedCheck, saveCheck, saveGatePassed, saveReady} from './saved-check';
import {SpinnerComponent} from '../spinner/spinner.component';

/**
 * Lists what the Samsung flows need installed on this machine — Tizen Studio, its CLI, Java, Device
 * Manager and Certificate Manager — with ✓ / ✕ and the manual install steps for each miss, so QA finds out
 * before an install fails halfway. Samsung's tools are installed by hand; nothing here installs them.
 *
 * It opens on the last saved check, checks again straight away, and marks every row that came out
 * different from the saved one.
 *
 * A dialog (`open`), and also the `/tizen-setup` page that Samsung waits behind: with no
 * modal there is no Close, only Back to Home, and Continue once everything passes.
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

    constructor(
        @Optional() public modal: NgbActiveModal | null,
        private sdb: SdbService,
        private state: TizenStateService,
        private router: Router,
        private route: ActivatedRoute,
    ) {}

    static open(modalService: NgbModal): Promise<void> {
        const ref = modalService.open(TizenPrerequisitesComponent, {centered: true, scrollable: true, size: 'lg'});
        return ref.result.then(() => undefined, () => undefined);
    }

    get passed(): boolean {
        return !this.running && !this.error && this.checks.length > 0 && this.failed === 0;
    }

    /** Page only: remember it was passed and go where QA was heading. */
    enter(): void {
        saveGatePassed();
        const then = this.route.snapshot.queryParamMap.get('then');
        void this.router.navigateByUrl(then?.startsWith('/tizen/') ? then : '/tizen/apps', {replaceUrl: true});
    }

    home(): void {
        void this.router.navigateByUrl('/');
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
            saveReady(allInstalled(result));
        } catch (e) {
            this.error = extractMessage(e, 'Could not run the checks');
        } finally {
            this.running = false;
        }
    }

    get savedStudioPath(): string | null {
        return this.state.getStudioPath();
    }

    /** For a Studio installed outside the default folders. The check that follows says if it is the wrong one. */
    async chooseStudio(): Promise<void> {
        const folder = await showOpenDialog({title: 'Tizen Studio folder', directory: true, multiple: false});
        if (!folder) return;
        this.state.setStudioPath(folder);
        await this.run();
    }

    async useDefaultStudio(): Promise<void> {
        this.state.setStudioPath(null);
        await this.run();
    }

    private show(result: TizenPrerequisites, at: number): void {
        this.checks = result.checks;
        this.studioPath = result.studioPath;
        this.guides = fixGuidesFor(result);
        this.os = osLabel(result.os, result.arch);
        this.checkedAt = at;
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
