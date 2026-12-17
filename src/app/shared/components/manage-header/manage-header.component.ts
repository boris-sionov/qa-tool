import {Component, ElementRef, EventEmitter, HostListener, Input, Output} from '@angular/core';
import {SpinnerComponent} from '../spinner/spinner.component';

export interface ManageMenuItem {
    /** What `action` emits; the page's `act()` key. */
    key: string;
    label: string;
    icon: string;
    danger?: boolean;
    /** Amber: something needs attention (Samsung Requirements). */
    warn?: boolean;
    disabled?: boolean;
    title?: string;
}

/**
 * The top of every Manage page: title, how many devices are saved, one primary **Add new device**,
 * **Scan devices** beside it, and a ⋯ menu for the rest. Every click emits `action` with a key; the page's
 * `busy` key says which one is running (it shows a spinner and the others wait).
 */
@Component({
    selector: 'app-manage-header',
    standalone: true,
    imports: [SpinnerComponent],
    templateUrl: './manage-header.component.html',
    styleUrls: ['./manage-header.component.scss'],
})
export class ManageHeaderComponent {
    @Input() title = '';
    @Input() subtitle = '';
    @Input() menu: ManageMenuItem[] = [];
    @Input() busy: string | null = null;
    /** Platforms with no network scan (Apple TV: pairing happens in Xcode) turn it off. */
    @Input() scan = true;
    @Output() action = new EventEmitter<string>();

    open = false;

    constructor(private host: ElementRef<HTMLElement>) {}

    get menuWarn(): boolean {
        return this.menu.some(i => i.warn);
    }

    choose(key: string): void {
        this.open = false;
        this.action.emit(key);
    }

    @HostListener('document:click', ['$event'])
    closeOnOutside(e: Event): void {
        if (this.open && !this.host.nativeElement.querySelector('.menu-wrap')?.contains(e.target as Node)) this.open = false;
    }

    @HostListener('document:keydown.escape')
    closeOnEscape(): void {
        this.open = false;
    }
}
