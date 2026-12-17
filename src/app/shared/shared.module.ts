import {CommonModule} from '@angular/common';
import {NgModule} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {TrustUriPipe} from './pipes/trust-uri.pipe';
import {MessageDialogComponent} from './components/message-dialog/message-dialog.component';
import {ProgressDialogComponent} from './components/progress-dialog/progress-dialog.component';
import {NgbModule} from '@ng-bootstrap/ng-bootstrap';
import {MessageTraceComponent} from './components/message-dialog/message-trace/message-trace.component';
import {ErrorCardComponent} from './components/error-card/error-card.component';
import {ExternalLinkDirective} from "./directives";
import {EmptyStateComponent} from './components/empty-state/empty-state.component';
import {InstallMenuComponent} from './components/install-menu/install-menu.component';
import {HostIpComponent} from './components/host-ip/host-ip.component';
import {SpinnerComponent} from './components/spinner/spinner.component';
import {LoadingCardComponent} from './components/loading-card/loading-card.component';
import {FilesizePipe} from "./pipes/filesize.pipe";
import {ConfluenceBuildsComponent} from './components/confluence-builds/confluence-builds.component';
import {ConfluenceBuildsDialogComponent} from './components/confluence-builds/confluence-builds-dialog.component';

import {ListFilterComponent} from './components/list-filter/list-filter.component';

import {AppListHeaderComponent} from './components/app-list-header/app-list-header.component';
import {DevicePickerComponent} from './components/device-picker/device-picker.component';
import {DeviceChipComponent} from './components/device-chip/device-chip.component';
import {StatusDotComponent} from './components/status-dot/status-dot.component';
import {LogViewerComponent} from './components/log-viewer/log-viewer.component';
import {CollectLogsComponent} from './components/collect-logs/collect-logs.component';
import {RouterModule} from '@angular/router';
import {PackageDropComponent} from './components/package-drop/package-drop.component';

@NgModule({
    declarations: [
        TrustUriPipe,
        FilesizePipe,
        MessageDialogComponent,
        ProgressDialogComponent,
        MessageTraceComponent,
        ErrorCardComponent,
        LoadingCardComponent,
        ConfluenceBuildsComponent,
        ConfluenceBuildsDialogComponent,
        ListFilterComponent,
        AppListHeaderComponent,
        DevicePickerComponent,
        LogViewerComponent,
        CollectLogsComponent,
    ],
    imports: [CommonModule, FormsModule, NgbModule, RouterModule, DeviceChipComponent, StatusDotComponent,
        ExternalLinkDirective, SpinnerComponent, InstallMenuComponent, EmptyStateComponent, HostIpComponent, PackageDropComponent],
    exports: [
        PackageDropComponent,
        HostIpComponent,
        SpinnerComponent,
        InstallMenuComponent,
        EmptyStateComponent,
        TrustUriPipe,
        FilesizePipe,
        MessageDialogComponent,
        ProgressDialogComponent,
        MessageTraceComponent,
        ErrorCardComponent,
        LoadingCardComponent,
        ConfluenceBuildsComponent,
        ConfluenceBuildsDialogComponent,
        ListFilterComponent,
        AppListHeaderComponent,
        DevicePickerComponent,
        DeviceChipComponent,
        StatusDotComponent,
        LogViewerComponent,
        CollectLogsComponent,
    ]
})
export class SharedModule {
}
