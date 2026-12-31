import {CommonModule} from '@angular/common';
import {NgModule} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {RouterModule, Routes} from '@angular/router';
import {NgbModalModule} from '@ng-bootstrap/ng-bootstrap';
import {PlatformRailComponent} from '../shared/components/platform-rail/platform-rail.component';

import {SharedModule} from '../shared/shared.module';
import {VidaaAppsComponent} from './apps/vidaa-apps.component';
import {VidaaInfoComponent} from './info/vidaa-info.component';
import {VidaaMqttComponent} from './mqtt/vidaa-mqtt.component';
import {VidaaComponent} from './vidaa.component';

const routes: Routes = [
    {
        path: '',
        component: VidaaComponent,
        children: [
            {path: 'apps', component: VidaaAppsComponent},
            {path: 'info', component: VidaaInfoComponent},
            {path: '', redirectTo: 'apps', pathMatch: 'full'},
        ],
    },
];

@NgModule({
    declarations: [VidaaComponent, VidaaAppsComponent, VidaaInfoComponent, VidaaMqttComponent],
    imports: [
        PlatformRailComponent,
        CommonModule,
        FormsModule,
        SharedModule,
        NgbModalModule,
        RouterModule.forChild(routes),
    ],
})
export class VidaaModule {}
