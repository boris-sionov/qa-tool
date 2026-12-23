// QA Tool Lite stand-in (angular.json): this install source is not in Lite.
import {Component} from '@angular/core';
import type {FirebaseApp, FirebaseRelease} from '../../core/services/firebase.service';

export interface PickedRelease {
    path: string;
    app: FirebaseApp;
    release: FirebaseRelease;
}

@Component({selector: 'app-firebase-builds', template: ''})
export class FirebaseBuildsComponent {}
