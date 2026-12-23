import {Routes} from '@angular/router';
import {IS_MAC} from './shared/platforms';

/** The platforms QA Tool Lite leaves out of the bundle (optional-routes.lite.ts replaces this file). */
export const OPTIONAL_ROUTES: Routes = [
    {
        path: 'android-phone',
        loadChildren: () => import('./android-phone/android-phone.module').then(m => m.AndroidPhoneModule),
    },
    // Apple TV needs Xcode, so only a Mac has it.
    ...(IS_MAC ? [{
        path: 'apple-tv',
        loadChildren: () => import('./apple-tv/apple-tv.module').then(m => m.AppleTvModule),
    }] : []),
];
