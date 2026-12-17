import {TestBed} from '@angular/core/testing';
import {ManageHeaderComponent} from './manage-header.component';

describe('ManageHeaderComponent', () => {
    const render = (scan: boolean, menu: ManageHeaderComponent['menu']) => {
        const fixture = TestBed.createComponent(ManageHeaderComponent);
        fixture.componentInstance.scan = scan;
        fixture.componentInstance.menu = menu;
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    };

    it('leaves out Scan devices and the menu when a platform has neither', () => {
        const el = render(false, []);
        expect(el.querySelector('.add-btn')).not.toBeNull();
        expect(el.querySelector('.scan-btn')).toBeNull();
        expect(el.querySelector('.more-btn')).toBeNull();
    });

    it('keeps Scan devices and the menu by default', () => {
        const el = render(true, [{key: 'x', label: 'X', icon: 'bi-x'}]);
        expect(el.querySelector('.scan-btn')).not.toBeNull();
        expect(el.querySelector('.more-btn')).not.toBeNull();
    });
});
