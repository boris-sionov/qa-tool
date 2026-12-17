import {NgModule} from '@angular/core';
import {CommonModule} from '@angular/common';
import {RouterModule, Routes} from '@angular/router';
import {PlatformRailComponent} from '../shared/components/platform-rail/platform-rail.component';
import {SharedModule} from '../shared/shared.module';
import {AppleTvComponent} from './apple-tv.component';
import {AtvDevicesComponent} from './devices/atv-devices.component';
import {AtvAppsComponent} from './apps/atv-apps.component';
import {AtvInfoComponent} from './info/atv-info.component';

const routes: Routes = [
    {
        path: '',
        component: AppleTvComponent,
        children: [
            {path: 'apps', component: AtvAppsComponent},
            {path: 'info', component: AtvInfoComponent},
            {path: 'devices', component: AtvDevicesComponent},
            {path: '', redirectTo: 'apps', pathMatch: 'full'},
        ]
    }
];

@NgModule({
    declarations: [AppleTvComponent],
    imports: [PlatformRailComponent, CommonModule, SharedModule, RouterModule.forChild(routes)],
})
export class AppleTvModule {}
