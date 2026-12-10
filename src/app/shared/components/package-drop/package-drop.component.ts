import {Component, EventEmitter, Input, NgZone, OnDestroy, OnInit, Output} from '@angular/core';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {getCurrentWebview} from '@tauri-apps/api/webview';
import {checkDroppedFiles, DropPlatform, DropVerdict} from '../../package-kinds';

/**
 * Drop a package on an Apps page to install it. Listens to Tauri's native drag-drop events (the
 * only way a desktop webview gets file paths — `dragDropEnabled` is on in `tauri.conf.json`), checks
 * the files against the platform while still hovering, and emits `files` only for an accepted drop.
 * Ignored while no device is open (`enabled`) or a dialog is up (an install in progress is one).
 */
@Component({
    selector: 'app-package-drop',
    standalone: true,
    templateUrl: './package-drop.component.html',
    styleUrls: ['./package-drop.component.scss'],
})
export class PackageDropComponent implements OnInit, OnDestroy {
    @Input({required: true}) platform!: DropPlatform;
    @Input() enabled = true;
    @Input() deviceName = '';
    @Output() files = new EventEmitter<string[]>();

    verdict: DropVerdict | null = null;
    private unlisten?: () => void;
    private destroyed = false;

    constructor(private zone: NgZone, private modals: NgbModal) {}

    ngOnInit(): void {
        getCurrentWebview().onDragDropEvent(event => this.zone.run(() => {
            const e = event.payload;
            if (!this.enabled || this.modals.hasOpenModals()) {
                this.verdict = null;
                return;
            }
            if (e.type === 'enter') {
                this.verdict = checkDroppedFiles(this.platform, e.paths);
            } else if (e.type === 'drop') {
                const verdict = checkDroppedFiles(this.platform, e.paths);
                this.verdict = null;
                if (verdict.ok) this.files.emit(e.paths);
            } else if (e.type === 'leave') {
                this.verdict = null;
            }
        })).then(unlisten => {
            if (this.destroyed) unlisten(); else this.unlisten = unlisten;
        }).catch(e => console.warn('Drag and drop is not available', e));
    }

    ngOnDestroy(): void {
        this.destroyed = true;
        this.unlisten?.();
    }
}
