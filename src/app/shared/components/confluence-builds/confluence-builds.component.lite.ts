// QA Tool Lite stand-in (angular.json): this install source is not in Lite.
import {Component} from '@angular/core';

export interface PickedBuild {
    path: string;
    label: string;
    version: string;
    file: string;
}

@Component({selector: 'app-confluence-builds', template: ''})
export class ConfluenceBuildsComponent {}
