import {Injectable} from '@angular/core';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {AdbService} from './adb.service';
import {AppleTvService, AtvDevice} from '../../apple-tv/apple-tv.service';
import {BackendError} from './backend-client';
import {ReachabilityService} from './reachability.service';
import {RemoteCommandService} from './remote-command.service';
import {SdbService} from './sdb.service';
import {extractMessage} from '../utils/error.utils';
import {Device} from '../../types';
import {VidaaMqttSettings, VidaaService} from './vidaa.service';
import {DeviceStatus} from '../../shared/components/device-list/device-list.component';
import {MessageDialogComponent} from '../../shared/components/message-dialog/message-dialog.component';

/** The answer of a connection check: what happened, and why when it did not work. */
export interface ConnectionVerdict {
    ok: boolean;
    title: string;
    detail: string;
    /** What the status dot of the device should show now. */
    status: DeviceStatus;
}

interface Target {
    name: string;
    ip: string;
    port: number;
}

const ok = (detail: string): ConnectionVerdict => ({ok: true, title: 'Connected', detail, status: 'connected'});
const notOk = (detail: string, status: DeviceStatus = 'failed'): ConnectionVerdict =>
    ({ok: false, title: 'Not connected', detail, status});

/**
 * "Are we really connected to this TV?" — not whether a port answers, but whether the platform's own
 * protocol works right now: an SSH command (LG), the SDB handshake (Samsung) or what adb holds (Android TV).
 * When it does not, the verdict says which of the usual causes it is.
 *
 * Android TV only asks adb what it holds and never runs `adb connect`. LG and Samsung have to connect to find
 * out (LG leaves its SSH session in the pool, Samsung's handshake is dropped again at once).
 */
@Injectable({providedIn: 'root'})
export class ConnectionCheckService {
    constructor(
        private adb: AdbService,
        private sdb: SdbService,
        private commands: RemoteCommandService,
        private reach: ReachabilityService,
        private atv: AppleTvService,
        private vidaaTv: VidaaService,
    ) {}

    private async portAnswers(ip: string, port: number): Promise<boolean> {
        return (await this.reach.statuses([{key: 'p', host: ip, port}]))['p'] === 'connected';
    }

    async androidTv(dev: Target): Promise<ConnectionVerdict> {
        const serial = `${dev.ip}:${dev.port}`;
        const state = (await this.adb.liveStates([serial]))[serial];
        if (state === 'device') return ok(`adb holds ${dev.name} and it answered a command.`);
        if (state === 'unauthorized') {
            return notOk(`${dev.name} is showing "Allow USB debugging?". Press Allow with the TV remote.`, 'unauthorized');
        }
        return notOk(await this.portAnswers(dev.ip, dev.port)
            ? `${dev.name} answers on port ${dev.port}, but adb is not holding it. Open the TV and the tool connects.`
            : `No answer from ${serial} — is the TV on, and on this network?`);
    }

    async tizen(dev: Target): Promise<ConnectionVerdict> {
        if (!await this.portAnswers(dev.ip, dev.port)) {
            return notOk(`No answer from ${dev.ip}:${dev.port} — is the TV on, with Developer mode on, and on this network?`);
        }
        try {
            await this.sdb.connect(dev.ip, dev.port);
            return ok(`${dev.name} answered the SDB handshake.`);
        } catch (e) {
            return notOk(`The TV answers but refused SDB: ${extractMessage(e)}. Another program (Device Manager, TizenBrew, another sdb) may hold its one session.`);
        }
    }

    async lg(device: Device): Promise<ConnectionVerdict> {
        if (!await this.portAnswers(device.host, device.port)) {
            return notOk(`No answer from ${device.host}:${device.port} — is the TV on, with Developer Mode on, and on this network?`);
        }
        try {
            const out = await Promise.race([
                this.commands.exec(device, 'echo ok', 'utf-8'),
                new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Timeout')), 10000)),
            ]);
            return out.trim() === 'ok' ? ok(`${device.name} ran an SSH command.`) : notOk('The TV answered with something unexpected.');
        } catch (e) {
            const reason = BackendError.isCompatible(e) ? e.reason : '';
            if (['Authorization', 'BadPassphrase', 'BadPrivateKey', 'PassphraseRequired'].includes(reason)) {
                return notOk('The TV is reachable but refused the saved key or passphrase. Open Edit and check them.');
            }
            return notOk(`The port answers, but the TV did not run the command: ${extractMessage(e)}.`);
        }
    }

    /**
     * Apple TV: asks the TV for its details through Xcode's devicectl, which is also what wakes an idle TV
     * (the paired list says "not connected" for one that has simply gone to sleep).
     */
    async appleTv(tv: Pick<AtvDevice, 'udid' | 'name'>): Promise<ConnectionVerdict> {
        try {
            await this.atv.info(tv.udid);
            return ok(`${tv.name} answered Xcode's devicectl.`);
        } catch (e) {
            return notOk(`${tv.name} did not answer: ${extractMessage(e)}. Is the TV on (not asleep), on this network and still paired in Xcode?`);
        }
    }

    /** Reads the app list over the saved pairing, which is what the Apps page does. */
    async vidaa(dev: Target, settings: VidaaMqttSettings | null): Promise<ConnectionVerdict> {
        if (!await this.portAnswers(dev.ip, dev.port)) {
            return notOk(`No answer from ${dev.ip}:${dev.port} — is the TV on (not in standby), and on this network?`);
        }
        if (!settings) return notOk('The client certificate is not chosen on this computer. Use ⋯ → Certificate files.');
        try {
            const apps = await this.vidaaTv.mqttApps(settings.target, settings.mac);
            return ok(`${dev.name} listed its ${apps.length} apps.`);
        } catch (e) {
            // The plugin's errors are `{reason, message}` objects.
            return notOk((e as {message?: string}).message ?? extractMessage(e));
        }
    }

    /** Shows a verdict in the app's own dialog. */
    show(modals: NgbModal, name: string, v: ConnectionVerdict): void {
        MessageDialogComponent.open(modals, {title: `${name}: ${v.title}`, message: v.detail, positive: 'Close'});
    }
}
