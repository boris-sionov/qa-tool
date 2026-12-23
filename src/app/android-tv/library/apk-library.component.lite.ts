// QA Tool Lite stand-in (angular.json): this install source is not in Lite.
import {Component} from '@angular/core';
import type {LibraryApk} from '../../core/services/adb.service';
import type {PickedBuild} from '../../shared/components/confluence-builds/confluence-builds.component';
import type {PickedRelease} from './firebase-builds.component';

export type LibraryPick = {kind: 'store'; apk: LibraryApk; version: string}
    | {kind: 'confluence'; build: PickedBuild}
    | {kind: 'firebase'; build: PickedRelease};

@Component({selector: 'app-apk-library', template: ''})
export class ApkLibraryComponent {}
