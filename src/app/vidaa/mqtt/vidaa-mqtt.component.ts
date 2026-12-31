import {Component, ElementRef, OnDestroy, OnInit, ViewChild} from '@angular/core';
import {open as showOpenDialog} from '@tauri-apps/plugin-dialog';
import {Subscription} from 'rxjs';
import {errorMessage, MQTT_KEYS, VidaaMqttTarget, VidaaService, VidaaTvApp} from '../../core/services/vidaa.service';

type Busy = 'test' | 'pair' | 'pin' | 'apps';

@Component({
    selector: 'app-vidaa-mqtt',
    templateUrl: './vidaa-mqtt.component.html',
    styleUrls: ['./vidaa-mqtt.component.scss'],
})
export class VidaaMqttComponent implements OnInit, OnDestroy {
    host = localStorage.getItem(MQTT_KEYS.host) ?? '';
    mac = localStorage.getItem(MQTT_KEYS.mac) ?? '';
    certPath = localStorage.getItem(MQTT_KEYS.cert) ?? '';
    keyPath = localStorage.getItem(MQTT_KEYS.key) ?? '';
    pin = '';
    /** The TV is showing a PIN. */
    awaitingPin = false;
    busy?: Busy;
    result?: {ok: boolean; text: string};
    apps?: VidaaTvApp[];
    private sub?: Subscription;

    @ViewChild('pinInput') set pinInput(input: ElementRef<HTMLInputElement> | undefined) {
        input?.nativeElement.focus();
    }

    constructor(private vidaa: VidaaService) {}

    ngOnInit(): void {
        // DevKit knows the TV's address and MAC; it wins over what was typed last time.
        this.sub = this.vidaa.state$.subscribe(({tvInfo}) => {
            const entries = Object.entries(tvInfo ?? {}).map(([k, v]) => [k.trim(), String(v)]);
            const find = (pattern: RegExp) => entries.find(([k]) => pattern.test(k))?.[1];
            this.host = find(/^lan ip$/i) ?? this.host;
            this.mac = find(/lan.*mac/i) ?? this.mac;
        });
    }

    ngOnDestroy(): void {
        this.sub?.unsubscribe();
    }

    get ready(): boolean {
        return !!(this.host && this.certPath && this.keyPath);
    }

    async pick(which: 'cert' | 'key'): Promise<void> {
        const path = await showOpenDialog({title: which === 'cert' ? 'VIDAA client certificate (PEM)' : 'VIDAA client key (PEM)'});
        if (typeof path !== 'string') return;
        if (which === 'cert') this.certPath = path; else this.keyPath = path;
        localStorage.setItem(which === 'cert' ? MQTT_KEYS.cert : MQTT_KEYS.key, path);
        this.result = undefined;
    }

    test(): Promise<void> {
        return this.run('test', async target => {
            await this.vidaa.mqttCheck(target);
            return 'Connected. The TV accepted the certificate and login.';
        });
    }

    pair(): Promise<void> {
        this.awaitingPin = false;
        this.pin = '';
        return this.run('pair', async target => {
            await this.vidaa.mqttPairStart(target, this.mac);
            this.awaitingPin = true;
            return 'Type the 4 digits the TV shows now.';
        });
    }

    /** The PIN expires within seconds, so the fourth digit sends it. */
    onPin(value: string): void {
        this.pin = value.replace(/\D/g, '').slice(0, 4);
        if (this.pin.length !== 4 || this.busy) return;
        void this.run('pin', async () => {
            this.awaitingPin = false;
            await this.vidaa.mqttPairPin(this.pin);
            return 'Paired. Load the apps to check it.';
        });
    }

    load(): Promise<void> {
        return this.run('apps', async target => {
            this.apps = await this.vidaa.mqttApps(target, this.mac);
            return `${this.apps.length} apps on the TV.`;
        });
    }

    private async run(busy: Busy, action: (target: VidaaMqttTarget) => Promise<string>): Promise<void> {
        this.busy = busy;
        this.result = undefined;
        this.apps = undefined;
        localStorage.setItem(MQTT_KEYS.host, this.host);
        localStorage.setItem(MQTT_KEYS.mac, this.mac);
        try {
            const text = await action({host: this.host, certPath: this.certPath, keyPath: this.keyPath});
            this.result = {ok: true, text};
        } catch (e) {
            this.result = {ok: false, text: errorMessage(e)};
        } finally {
            this.busy = undefined;
        }
    }
}
