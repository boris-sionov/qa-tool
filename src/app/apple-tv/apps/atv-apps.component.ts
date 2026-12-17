import {Component, OnDestroy, OnInit} from '@angular/core';
import {RouterModule} from '@angular/router';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {Subscription} from 'rxjs';
import {AppleTvStateService} from '../apple-tv-state.service';
import {AppleTvService, AtvDevice, atvLabel} from '../apple-tv.service';
import {AtvAppRow, atvAppRows} from './atv-app-rows';
import {SharedModule} from '../../shared/shared.module';
import {PickerDevice} from '../../shared/components/device-picker/picker-device';
import {DeviceStatus} from '../../shared/components/device-list/device-list.component';
import {matches} from '../../shared/components/list-filter/list-filter.component';
import {CollectLogsComponent} from '../../shared/components/collect-logs/collect-logs.component';
import {MessageDialogComponent} from '../../shared/components/message-dialog/message-dialog.component';
import {ProgressDialogComponent} from '../../shared/components/progress-dialog/progress-dialog.component';
import {extractMessage} from '../../core/utils/error.utils';

/**
 * The apps on the open Apple TV, with Launch / Kill / Remove, and a toolbar to take a screenshot,
 * collect the TV's log and open TestFlight (builds come from TestFlight, so there is no Install).
 */
@Component({
    selector: 'app-atv-apps',
    standalone: true,
    imports: [SharedModule, RouterModule],
    templateUrl: './atv-apps.component.html',
    styleUrls: ['../../android-tv/apps/android-tv-apps.component.scss'],
})
export class AtvAppsComponent implements OnInit, OnDestroy {
    apps: AtvAppRow[] | null = null;
    appsError: Error | null = null;
    loading = false;
    search = '';
    pickerDevices: PickerDevice[] = [];
    pickerStatuses: Record<string, DeviceStatus> = {};
    readonly launching = new Set<string>();
    readonly killing = new Set<string>();
    readonly removing = new Set<string>();
    /** The TV whose apps are shown; a new pick reloads them. */
    private loadedFor: string | null = null;
    private sub?: Subscription;

    constructor(public state: AppleTvStateService, private atv: AppleTvService, private modalService: NgbModal) {}

    ngOnInit(): void {
        this.sub = this.state.changed$.subscribe(() => this.follow());
        this.follow();
    }

    ngOnDestroy(): void {
        this.sub?.unsubscribe();
    }

    get selected(): AtvDevice | null {
        return this.state.current;
    }

    get chipStatus(): DeviceStatus {
        return this.selected?.connected ? 'connected' : 'failed';
    }

    get shown(): AtvAppRow[] {
        return (this.apps ?? []).filter(a => matches(this.search, a.name, a.bundleId));
    }

    private follow(): void {
        this.pickerDevices = (this.state.devices ?? []).map(d => ({key: d.udid, name: d.name, address: atvLabel(d)}));
        this.pickerStatuses = Object.fromEntries((this.state.devices ?? []).map(d => [d.udid, d.connected ? 'connected' : 'failed']));
        const tv = this.selected;
        // An idle TV is listed as not connected, but any devicectl call brings it back: try before giving up.
        if (!tv) {
            this.loadedFor = null;
        } else if (this.loadedFor !== tv.udid) {
            this.loadedFor = tv.udid;
            this.apps = null;
            void this.loadApps();
        }
    }

    async loadApps(): Promise<void> {
        const udid = this.loadedFor;
        if (!udid) return;
        this.loading = true;
        try {
            const apps = atvAppRows(await this.atv.apps(udid));
            if (udid === this.loadedFor) {
                this.apps = apps;
                this.appsError = null;
                // The call woke the TV; the list still says it is idle until asked again.
                if (!this.selected?.connected) void this.state.refresh();
            }
        } catch (e) {
            if (udid !== this.loadedFor) return;
            const tv = this.selected;
            this.appsError = tv && !tv.connected
                ? new Error(`${tv.name} isn't reachable. Wake the TV and try again.`)
                : new Error(extractMessage(e, 'Unable to get installed apps'));
        } finally {
            this.loading = false;
        }
    }

    retry(): void {
        this.appsError = null;
        void this.state.refresh().then(() => this.loadApps());
    }

    async launch(app: AtvAppRow): Promise<void> {
        await this.busy(this.launching, app.bundleId, 'Failed to launch', () => this.atv.launch(this.selected!.udid, app.bundleId));
    }

    async kill(app: AtvAppRow): Promise<void> {
        await this.busy(this.killing, app.bundleId, 'Failed to stop the app', () => this.atv.kill(this.selected!.udid, app.path));
    }

    async remove(app: AtvAppRow): Promise<void> {
        const confirm = MessageDialogComponent.open(this.modalService, {
            title: 'Remove app', message: `Remove "${app.name}" from ${this.selected!.name}?`,
            positive: 'Remove', positiveStyle: 'danger', negative: 'Cancel', autofocus: 'negative',
        });
        if (!await confirm.result.catch(() => false)) return;
        await this.busy(this.removing, app.bundleId, 'Failed to remove', async () => {
            await this.atv.uninstall(this.selected!.udid, app.bundleId);
            await this.loadApps();
            if (this.apps?.some(a => a.bundleId === app.bundleId)) {
                throw new Error(`Couldn't remove ${app.name}. Delete it on the TV: hold it on the home screen → Delete.`);
            }
        });
    }

    async openTestFlight(): Promise<void> {
        await this.busy(this.launching, 'com.apple.TestFlight', 'Failed to open TestFlight',
            () => this.atv.launch(this.selected!.udid, 'com.apple.TestFlight'));
    }

    async screenshot(): Promise<void> {
        const tv = this.selected!;
        const progress = ProgressDialogComponent.open(this.modalService);
        (progress.componentInstance as ProgressDialogComponent).update('Taking a screenshot');
        try {
            const path = await this.atv.screenshot(tv.udid, tv.name);
            progress.close(true);
            MessageDialogComponent.open(this.modalService, {title: 'Screenshot saved', message: path, positive: 'Close'});
        } catch (e) {
            progress.close(true);
            this.fail('Failed to take a screenshot', e);
        }
    }

    /** The TV's whole log while QA reproduces a bug, saved when they finish — Android TV's Collect logs. */
    collectLogs(): void {
        const tv = this.selected!;
        const ref = this.modalService.open(CollectLogsComponent, {size: 'xl', centered: true, backdrop: 'static', keyboard: false});
        const dialog = ref.componentInstance as CollectLogsComponent;
        dialog.deviceName = tv.name;
        dialog.clearsLog = false;
        dialog.fileTag = 'log';
        dialog.source = {start: () => this.atv.logStart(tv.udid), finish: () => this.atv.logFinish(), stop: () => this.atv.logStop()};
        ref.result.catch(() => undefined);
    }

    private async busy(set: Set<string>, key: string, failTitle: string, work: () => Promise<unknown>): Promise<void> {
        if (!this.selected) return;
        set.add(key);
        try {
            await work();
        } catch (e) {
            this.fail(failTitle, e);
        } finally {
            set.delete(key);
        }
    }

    private fail(title: string, e: unknown): void {
        MessageDialogComponent.open(this.modalService, {title, message: extractMessage(e, title), positive: 'Close'});
    }
}
