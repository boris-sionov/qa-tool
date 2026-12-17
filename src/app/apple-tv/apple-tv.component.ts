import {Component, OnDestroy, OnInit} from '@angular/core';
import {AppleTvStateService} from './apple-tv-state.service';

/** The Apple TV shell: the platform rail and Apps / Info / Manage tabs. Keeps the TV list polled while the section is open. */
@Component({
    selector: 'app-apple-tv',
    templateUrl: './apple-tv.component.html',
    styleUrls: ['../android-tv/android-tv.component.scss'],
})
export class AppleTvComponent implements OnInit, OnDestroy {
    constructor(private state: AppleTvStateService) {}

    ngOnInit(): void {
        this.state.start();
    }

    ngOnDestroy(): void {
        this.state.stop();
    }
}
