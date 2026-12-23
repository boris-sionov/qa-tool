import {inject} from '@angular/core';
import {CanActivateFn, Router} from '@angular/router';
import {loadGatePassed, loadReady, needsSetup} from '../shared/components/tizen-prerequisites/saved-check';

/** Nothing of Samsung opens before the setup page was passed. `then` is where QA was going. */
export const tizenSetupGuard: CanActivateFn = (_route, state) =>
    !needsSetup(loadGatePassed(), loadReady())
    || inject(Router).createUrlTree(['/tizen-setup'], {queryParams: {then: state.url}});
