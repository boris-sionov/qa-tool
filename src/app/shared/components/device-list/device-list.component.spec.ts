// backend-client.ts and remote-command.service.ts import each other; the app loads the second first.
import '../../../core/services/remote-command.service';
import {Component} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {DeviceListComponent, ListedDevice} from './device-list.component';

const TV: ListedDevice = {name: 'gen4', ip: 'Apple TV 4K', port: 0};

@Component({
    standalone: true,
    imports: [DeviceListComponent],
    template: `<app-device-list [devices]="devices" [statuses]="{}" (pick)="0"></app-device-list>`,
})
class PickOnlyHost { devices = [TV]; }

@Component({
    standalone: true,
    imports: [DeviceListComponent],
    template: `<app-device-list [devices]="devices" [statuses]="{}" (pick)="0" (edit)="0" (check)="0" (disconnect)="0" (remove)="0"></app-device-list>`,
})
class AllActionsHost { devices = [TV]; }

describe('DeviceListComponent row buttons', () => {
    const buttons = (host: unknown) => {
        const fixture = TestBed.createComponent(host as never);
        fixture.detectChanges();
        return (fixture.nativeElement as HTMLElement).querySelectorAll('.row-btn').length;
    };

    it('shows no row button a page does not listen to', () => {
        expect(buttons(PickOnlyHost)).toBe(0);
    });

    it('shows Edit, Check, Disconnect and Delete when the page listens to all four', () => {
        expect(buttons(AllActionsHost)).toBe(4);
    });
});
