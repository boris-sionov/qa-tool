import {TestBed} from '@angular/core/testing';
import {NgbActiveModal} from '@ng-bootstrap/ng-bootstrap';
import {MessageDialogComponent, MessageDialogConfig} from './message-dialog.component';

function render(config: MessageDialogConfig): HTMLElement {
    TestBed.configureTestingModule({
        declarations: [MessageDialogComponent],
        providers: [{provide: NgbActiveModal, useValue: {close: () => undefined}}, {provide: 'config', useValue: config}],
    });
    const fixture = TestBed.createComponent(MessageDialogComponent);
    fixture.detectChanges();
    return fixture.nativeElement;
}

describe('MessageDialogComponent buttons', () => {
    const base: MessageDialogConfig = {title: 'T', message: 'M', positive: 'Close', negative: 'Delete', alternative: 'Keep'};

    it('gives the side buttons the styles they ask for', () => {
        const el = render({...base, negativeStyle: 'danger', alternativeStyle: 'success'});
        expect(el.querySelector('.dialog-btn.negative')!.classList).toContain('negative-danger');
        expect(el.querySelector('.dialog-btn.alternative')!.classList).toContain('alternative-success');
    });

    it('leaves them as they were when no style is given', () => {
        const el = render(base);
        expect(el.querySelector('.dialog-btn.negative')!.className).not.toMatch(/negative-/);
        expect(el.querySelector('.dialog-btn.alternative')!.className).not.toMatch(/alternative-/);
        expect(el.querySelector('.header-icon')!.classList).not.toContain('danger');
    });
});
