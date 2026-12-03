import {NgModule} from '@angular/core';
import {CommonModule} from '@angular/common';
import {RouterModule, Routes} from '@angular/router';
import {FormsModule} from '@angular/forms';
import {NgbDropdownModule, NgbTooltipModule} from '@ng-bootstrap/ng-bootstrap';
import {PlatformRailComponent} from '../shared/components/platform-rail/platform-rail.component';

import {SharedModule} from '../shared/shared.module';
import {AndroidTvComponent} from './android-tv.component';
import {AndroidTvAppsComponent} from './apps/android-tv-apps.component';
import {AndroidTvInfoComponent} from './info/android-tv-info.component';
import {AndroidTvDevicesComponent} from './devices/android-tv-devices.component';
import {AndroidTvWizardComponent} from './wizard/android-tv-wizard.component';
import {ApkLibraryComponent} from './library/apk-library.component';
import {FirebaseBuildsComponent} from './library/firebase-builds.component';
import {AndroidTvLogsComponent} from './logs/android-tv-logs.component';
import {CollectLogsComponent} from './logs/collect-logs.component';
import {DeviceListComponent} from '../shared/components/device-list/device-list.component';
import {ManageHeaderComponent} from '../shared/components/manage-header/manage-header.component';
import {AdbApprovalComponent} from './approval/adb-approval.component';

const routes: Routes = [
    {
        path: '',
        component: AndroidTvComponent,
        children: [
            {path: 'apps', component: AndroidTvAppsComponent},
            {path: 'logs', component: AndroidTvLogsComponent},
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
        AndroidTvLogsComponent,
        CollectLogsComponent,
    ],
    imports: [
        PlatformRailComponent,
        DeviceListComponent,
        ManageHeaderComponent,
        CommonModule,
        FormsModule,
        SharedModule,
        NgbTooltipModule,
        NgbDropdownModule,
        RouterModule.forChild(routes),
    ],
})
export class AndroidTvModule {}
