import {NgModule} from '@angular/core';
import {AppConfig} from '../environments/environment';
import {RouterModule, Routes} from '@angular/router';
import {LgComponent} from './lg/lg.component';
import {LogViewerComponent} from './shared/components/log-viewer/log-viewer.component';
import {IS_MAC} from './shared/platforms';

const routes: Routes = [
    {
        path: '',
        loadChildren: () => import('./platform-selector/platform-selector.module').then(m => m.PlatformSelectorModule),
    },
    {
        path: 'lg',
        component: LgComponent,
        children: [
            {path: 'apps', loadChildren: () => import('./apps').then(m => m.AppsModule)},
            {path: 'logs', component: LogViewerComponent, data: {feed: 'cdp'}},
            {path: 'info', loadChildren: () => import('./info').then(m => m.InfoModule)},
            {path: 'devices', loadComponent: () => import('./devices/devices.component').then(m => m.DevicesComponent)},
            {path: '', redirectTo: 'apps', pathMatch: 'full'},
        ]
    },
    {
        path: 'android-tv',
        loadChildren: () => import('./android-tv/android-tv.module').then(m => m.AndroidTvModule),
    },
    {
        path: 'tizen',
        loadChildren: () => import('./tizen/tizen.module').then(m => m.TizenModule),
    },
    {
        path: 'vidaa',
        loadChildren: () => import('./vidaa/vidaa.module').then(m => m.VidaaModule),
    },
    // The minimal build has no Android Phone.
    ...(AppConfig.minimal ? [] : [{
        path: 'android-phone',
        loadChildren: () => import('./android-phone/android-phone.module').then(m => m.AndroidPhoneModule),
    }]),
    // Apple TV needs Xcode, so only a Mac has it.
    ...(IS_MAC ? [{
        path: 'apple-tv',
        loadChildren: () => import('./apple-tv/apple-tv.module').then(m => m.AppleTvModule),
    }] : []),
{path: '**', redirectTo: ''},
];

@NgModule({
    imports: [RouterModule.forRoot(routes)],
    exports: [RouterModule]
})
export class AppRoutingModule {}
