import {Component, ElementRef, ViewChild} from '@angular/core';
import {NgbActiveModal, NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {open as showOpenDialog} from '@tauri-apps/plugin-dialog';
import {errorMessage, VidaaService} from '../../core/services/vidaa.service';
import {ReachabilityService} from '../../core/services/reachability.service';
import {ScanDevicesComponent} from '../../shared/components/scan-devices/scan-devices.component';
import {isIpv4} from '../../shared/ipv4';
import {VIDAA_PORT, VidaaDevice, VidaaStateService} from '../vidaa-state.service';

export type VidaaWizardStep = 1 | 2 | 3 | 4 | 5;

const SKIP_GUIDE_KEY = 'smart-tv-qa-vidaa-skip-guide';

/** Adds a Hisense TV: prepare it, DevKit code, address, certificate (once per computer), pairing PIN. */
@Component({
    selector: 'app-vidaa-wizard',
    templateUrl: './vidaa-wizard.component.html',
    styleUrls: ['./vidaa-wizard.component.scss'],
})
export class VidaaWizardComponent {
    readonly steps: VidaaWizardStep[] = [1, 2, 3, 4, 5];
    step: VidaaWizardStep = localStorage.getItem(SKIP_GUIDE_KEY) === 'true' ? 2 : 1;
    skipGuide = localStorage.getItem(SKIP_GUIDE_KEY) === 'true';
    /** Opened only to change the certificate files: no TV is added. */
    certificateOnly = false;
    /** Opened from a saved TV's row: only its PIN. */
    pairOnly = false;

    /** The 6-character code DevKit shows under Connect to PC. */
    code = '';
    name = '';
    ip = '';
    /** Read from this computer's ARP table; typed by hand only when that finds nothing. */
    mac = '';
    askMac = false;
    certPath: string;
    keyPath: string;
    pin = '';
    /** The TV is showing a PIN. */
    awaitingPin = false;
    /** This computer already holds a working pairing with the TV, so the PIN may be skipped. */
    paired = false;
    busy = false;
    error: string | null = null;

    @ViewChild('pinInput') set pinInput(input: ElementRef<HTMLInputElement> | undefined) {
        input?.nativeElement.focus();
    }

    constructor(
        public modal: NgbActiveModal,
        private modals: NgbModal,
        private vidaa: VidaaService,
        private state: VidaaStateService,
        private reach: ReachabilityService,
    ) {
        this.certPath = state.certPath;
        this.keyPath = state.keyPath;
    }

    ngOnInit(): void {
        if (this.pairOnly && this.step === 5) void this.work(() => this.pair());
    }

    get titles(): Record<VidaaWizardStep, string> {
        return {
            1: 'Prepare the Hisense TV', 2: 'Code 1 of 2: DevKit', 3: 'Name the TV', 4: 'Choose the certificate',
            5: 'Code 2 of 2: pairing PIN',
        };
    }

    rememberSkip(): void {
        localStorage.setItem(SKIP_GUIDE_KEY, String(this.skipGuide));
    }

    get canContinue(): boolean {
        if (this.busy) return false;
        if (this.step === 2) return !!this.devkit || this.code.length === 6;
        if (this.step === 3) return !!this.name.trim() && isIpv4(this.ip) && (!this.askMac || !!this.mac.trim());
        if (this.step === 4) return !!this.certPath && !!this.keyPath;
        return true;
    }

    /** TV_INFO of the DevKit session, if one is open. */
    get devkit(): {model: string; ip: string} | null {
        const {connected, tvInfo} = this.vidaa.state$.value;
        const entries = Object.entries(tvInfo ?? {}).map(([k, v]) => [k.trim(), String(v)]);
        const find = (key: RegExp) => entries.find(([k]) => key.test(k))?.[1] ?? '';
        return connected ? {model: find(/^model/i), ip: find(/^lan ip$/i)} : null;
    }

    onCode(value: string): void {
        this.code = value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
        this.error = null;
    }

    otherCode(): Promise<void> {
        return this.work(() => this.vidaa.disconnect());
    }

    skipCode(): void {
        this.error = null;
        this.step = 3;
    }

    /** The code also says which TV this is, so its address needs no typing. */
    private async useCode(): Promise<void> {
        if (!this.devkit) await this.vidaa.connect(this.code);
        this.code = '';
        const tv = this.devkit;
        if (tv?.ip) {
            this.ip = tv.ip;
            this.askMac = false;
        }
        this.name = this.name || (tv?.model ?? '');
        this.step = 3;
    }

    scan(): void {
        ScanDevicesComponent.open(this.modals, 'vidaa', this.state.getSavedDevices().map(d => d.ip))
            .then(({ip, name}) => {
                this.ip = ip;
                this.name = this.name || (name ?? '');
                this.askMac = false;
            })
            .catch(() => undefined);
    }

    async next(): Promise<void> {
        if (!this.canContinue) return;
        this.error = null;
        if (this.step === 1) {
            this.step = 2;
        } else if (this.step === 2) {
            await this.work(() => this.useCode());
        } else if (this.step === 3) {
            await this.work(() => this.findTv());
        } else if (this.step === 4) {
            await this.work(() => this.checkCertificate());
        }
    }

    back(): void {
        this.error = null;
        this.awaitingPin = false;
        this.step = (this.step - 1) as VidaaWizardStep;
    }

    async pick(which: 'cert' | 'key'): Promise<void> {
        const path = await showOpenDialog({title: which === 'cert' ? 'VIDAA client certificate (PEM)' : 'VIDAA client key (PEM)'});
        if (typeof path !== 'string') return;
        if (which === 'cert') this.certPath = path; else this.keyPath = path;
        this.error = null;
    }

    private async findTv(): Promise<void> {
        const ip = this.ip.trim();
        const answers = (await this.reach.statuses([{key: 'tv', host: ip, port: VIDAA_PORT}]))['tv'] === 'connected';
        if (!answers) {
            throw new Error(`No Hisense TV answers at ${ip}. Check that it is on (not in standby) and on the same network as this computer.`);
        }
        if (!this.askMac) this.mac = await this.vidaa.lanMac(ip) ?? '';
        if (!this.mac.trim()) {
            this.askMac = true;
            throw new Error('The MAC address could not be read. Type it in: TV Settings → Network → Network information.');
        }
        this.step = 4;
        // Chosen on an earlier TV: nothing to do on this step.
        if (this.certPath && this.keyPath) await this.checkCertificate();
    }

    private async checkCertificate(): Promise<void> {
        const target = {host: this.ip.trim(), certPath: this.certPath, keyPath: this.keyPath};
        // Changing the files without a TV to try them on: the next pairing or list will say.
        if (this.certificateOnly) {
            this.state.setCertificate(this.certPath, this.keyPath);
            this.modal.close();
            return;
        }
        await this.vidaa.mqttCheck(target);
        this.state.setCertificate(this.certPath, this.keyPath);
        this.step = 5;
        await this.pair();
    }

    /** Makes the TV show a PIN, also when an earlier pairing still works. */
    async pair(): Promise<void> {
        const settings = this.state.mqttSettings(this.device)!;
        this.pin = '';
        this.awaitingPin = false;
        this.error = null;
        // Asked first: a token login while the PIN is up would drop the pairing connection.
        this.paired = await this.vidaa.mqttApps(settings.target, settings.mac).then(() => true, () => false);
        await this.vidaa.mqttPairStart(settings.target, settings.mac);
        this.awaitingPin = true;
    }

    keepPairing(): void {
        this.save();
    }

    newPin(): Promise<void> {
        return this.work(() => this.pair());
    }

    /** The PIN expires within seconds, so the fourth digit sends it. */
    onPin(value: string): void {
        this.pin = value.replace(/\D/g, '').slice(0, 4);
        if (this.pin.length !== 4 || this.busy) return;
        void this.work(async () => {
            this.awaitingPin = false;
            await this.vidaa.mqttPairPin(this.pin);
            this.save();
        });
    }

    private get device(): VidaaDevice {
        return {name: this.name.trim(), ip: this.ip.trim(), port: VIDAA_PORT, mac: this.mac.trim()};
    }

    private save(): void {
        const device = {...this.device, lastConnected: Date.now()};
        this.state.saveDevice(device);
        this.state.select(device);
        this.modal.close(device);
    }

    private async work(action: () => Promise<void>): Promise<void> {
        this.busy = true;
        this.error = null;
        try {
            await action();
        } catch (e) {
            this.error = errorMessage(e);
        } finally {
            this.busy = false;
        }
    }
}
