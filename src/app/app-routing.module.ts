import {NgModule} from '@angular/core';
import {RouterModule, Routes} from '@angular/router';
import {LgComponent} from './lg/lg.component';
import {LogViewerComponent} from './shared/components/log-viewer/log-viewer.component';
import {OPTIONAL_ROUTES} from './optional-routes';
import {tizenSetupGuard} from './tizen/tizen-setup.guard';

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
        canActivate: [tizenSetupGuard],
        loadChildren: () => import('./tizen/tizen.module').then(m => m.TizenModule),
    },
    // The Samsung requirements as a page of their own, before Samsung.
    {
        path: 'tizen-setup',
        loadComponent: () => import('./shared/components/tizen-prerequisites/tizen-prerequisites.component')
            .then(m => m.TizenPrerequisitesComponent),
    },
    {
        path: 'vidaa',
        loadChildren: () => import('./vidaa/vidaa.module').then(m => m.VidaaModule),
    },
    ...OPTIONAL_ROUTES,
    {path: '**', redirectTo: ''},
];

@NgModule({
    imports: [RouterModule.forRoot(routes)],
    exports: [RouterModule]
})
export class AppRoutingModule {}
