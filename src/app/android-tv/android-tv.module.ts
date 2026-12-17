import {NgModule} from '@angular/core';
import {CommonModule} from '@angular/common';
import {RouterModule, Routes} from '@angular/router';
import {FormsModule} from '@angular/forms';
import {NgbTooltipModule} from '@ng-bootstrap/ng-bootstrap';
import {PlatformRailComponent} from '../shared/components/platform-rail/platform-rail.component';

import {SharedModule} from '../shared/shared.module';
import {AndroidTvComponent} from './android-tv.component';
import {AndroidTvAppsComponent} from './apps/android-tv-apps.component';
import {AndroidTvInfoComponent} from './info/android-tv-info.component';
import {AndroidTvDevicesComponent} from './devices/android-tv-devices.component';
import {AndroidTvWizardComponent} from './wizard/android-tv-wizard.component';
import {ApkLibraryComponent} from './library/apk-library.component';
import {FirebaseBuildsComponent} from './library/firebase-builds.component';
import {LogViewerComponent} from '../shared/components/log-viewer/log-viewer.component';
import {DeviceListComponent} from '../shared/components/device-list/device-list.component';
import {ManageHeaderComponent} from '../shared/components/manage-header/manage-header.component';
import {AdbApprovalComponent} from './approval/adb-approval.component';
import {AndroidTvRemoteComponent} from './remote/android-tv-remote.component';

const routes: Routes = [
    {
        path: '',
        component: AndroidTvComponent,
        children: [
            {path: 'apps', component: AndroidTvAppsComponent},
            {path: 'logs', component: LogViewerComponent},
            {path: 'info', component: AndroidTvInfoComponent},
            {path: 'devices', component: AndroidTvDevicesComponent},
            {path: '', redirectTo: 'apps', pathMatch: 'full'},
        ]
    }
];

@NgModule({
    declarations: [
        AndroidTvComponent,
        AndroidTvAppsComponent,
        AndroidTvInfoComponent,
        AndroidTvDevicesComponent,
        AndroidTvWizardComponent,
        ApkLibraryComponent,
        FirebaseBuildsComponent,
        AdbApprovalComponent,
        AndroidTvRemoteComponent,
    ],
    imports: [
        PlatformRailComponent,
        DeviceListComponent,
        ManageHeaderComponent,
        CommonModule,
        FormsModule,
        SharedModule,
        NgbTooltipModule,
        RouterModule.forChild(routes),
    ],
})
export class AndroidTvModule {}
