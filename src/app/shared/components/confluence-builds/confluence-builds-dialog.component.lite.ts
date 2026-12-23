// QA Tool Lite stand-in (angular.json): this install source is not in Lite.
import {Component} from '@angular/core';
import type {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import type {BuildKind} from '../../../core/services/confluence.service';
import type {PickedBuild} from './confluence-builds.component';

export interface BuildTab {
    label: string;
    kinds: BuildKind[];
}

@Component({selector: 'app-confluence-builds-dialog', template: ''})
export class ConfluenceBuildsDialogComponent {
    static pick(_service: NgbModal, _title: string, _page: string, _tabs: BuildTab[]): Promise<PickedBuild | null> {
        return Promise.resolve(null);
    }
}
