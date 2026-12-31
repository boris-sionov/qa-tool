import {matches} from '../../shared/components/list-filter/list-filter.component';
import {AppConfig} from '../../../environments/environment';
import {Component, OnDestroy, OnInit} from '@angular/core';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {Subscription} from 'rxjs';
import {open as openUrl} from '@tauri-apps/plugin-shell';
import {errorMessage, VidaaApp, VidaaResolution, VidaaService, VidaaState, VidaaTvApp} from '../../core/services/vidaa.service';
import {MessageDialogComponent} from '../../shared/components/message-dialog/message-dialog.component';
import {appEnvironment} from '../../shared/known-apps';
import {isDevInstall, listWithout, mergeApps, VidaaRow} from '../merge-apps';
import {DEVTOOLS_PORTS, devtoolsLauncher, devtoolsUpstream, launcherTarget, presetForUrl, VIDAA_PRESETS} from '../vidaa-presets';
import {BRAND} from '../../shared/brand';
import {PickerDevice} from '../../shared/components/device-picker/picker-device';
import {VidaaDevice, VidaaStateService} from '../vidaa-state.service';
import {addVidaa, scanAndAddVidaa} from '../wizard/scan-add';
import {InstallSource} from '../../shared/components/install-menu/install-menu.component';

/** An app's address without the route it is on inside itself. */
const pageUrl = (url: string): string => (launcherTarget(url) ?? url).split(/[?#]/)[0];

@Component({
    selector: 'app-vidaa-apps',
    templateUrl: './vidaa-apps.component.html',
    // The Tizen list's look — rows, actions, panels — plus a few VIDAA-only pieces.
    styleUrls: ['../../tizen/apps/tizen-apps.component.scss', './vidaa-apps.component.scss'],
})
export class VidaaAppsComponent implements OnInit, OnDestroy {
    readonly minimal = AppConfig.minimal;
    readonly installSources: InstallSource[] = [{id: 'form', label: 'Install', icon: 'bi-download', hint: 'Install an app from a URL'}];
    readonly presets = VIDAA_PRESETS;
    readonly brand = BRAND;
    readonly devtoolsAvailable = Object.keys(DEVTOOLS_PORTS).length > 0;
    state!: VidaaState;

    code = '';
    connecting = false;
    connectError: string | null = null;

    /** Id (or preset name) of the row whose action is running. */
    busy: string | null = null;

    showInstall = false;
    custom = {name: '', url: '', iconUrl: '', resolution: 'hisense' as VidaaResolution, devtools: false};

    /** Upstream origins whose DevTools proxy is already running in this session. */
    private proxiesStarted = new Set<string>();

    private sub?: Subscription;

    /** Every app on the TV, over MQTT; empty without a pairing. */
    tvApps: VidaaTvApp[] = [];
    /** Why the full list is missing although a pairing is set up. */
    tvAppsError: string | null = null;
    devOnly = false;
    tvAppsLoading = false;
    /** The TV and DevKit state the list was last read in. */
    private tvAppsFor = '';
    /** The picked TV; `null` shows the picker. */
    device: VidaaDevice | null = null;
    pickerDevices: PickerDevice[] = [];
    /** A DevKit code session with no saved TV: the list is DevKit's alone. */
    devkitOnly = false;
    /** The picker's "connect with a code" form is open. */
    showCode = false;
    private deviceSub?: Subscription;

    constructor(private vidaa: VidaaService, private modalService: NgbModal, private saved: VidaaStateService) {}

    ngOnInit(): void {
        this.redrawPicker();
        this.deviceSub = this.saved.selected$.subscribe(device => {
            this.device = device;
            this.devkitOnly = !device && !!this.state?.connected;
            if (this.state) this.sync();
        });
        this.sub = this.vidaa.state$.subscribe(s => {
            const first = !this.state;
            this.state = s;
            if (first) this.devkitOnly = !this.device && s.connected;
            if (s.connected) this.startProxiesFor(s.apps);
            this.sync();
        });
        this.vidaa.refresh().catch(() => undefined);
    }

    /** DevKit is connected, and to the TV on screen. */
    get devkit(): boolean {
        if (!this.state.connected) return false;
        if (!this.device) return this.devkitOnly;
        return this.state.tvInfo?.['LAN IP'] === this.device.ip;
    }

    /** DevKit is connected to some other TV than the picked one. */
    get devkitElsewhere(): string | null {
        const ip = this.state.connected ? this.state.tvInfo?.['LAN IP'] : undefined;
        return this.device && ip && ip !== this.device.ip ? ip : null;
    }

    /** Re-reads the TV's list when the picked TV changes, or DevKit comes or goes. */
    private sync(): void {
        const key = this.device ? `${this.device.ip} ${this.devkit}` : '';
        if (key === this.tvAppsFor) return;
        this.tvAppsFor = key;
        void this.loadTvApps();
    }

    pick(ip: string): void {
        this.saved.select(this.saved.getSavedDevices().find(d => d.ip === ip) ?? null);
    }

    back(): void {
        this.devkitOnly = false;
        this.saved.select(null);
        this.redrawPicker();
    }

    addTv(scan = false): void {
        const ips = this.saved.getSavedDevices().map(d => d.ip);
        void (scan ? scanAndAddVidaa(this.modalService, ips) : addVidaa(this.modalService)).then(() => this.redrawPicker());
    }

    private redrawPicker(): void {
        this.pickerDevices = this.saved.getSavedDevices()
            .map(d => ({key: d.ip, name: d.name, address: d.ip, port: d.port, lastConnected: d.lastConnected}));
    }

    ngOnDestroy(): void {
        this.sub?.unsubscribe();
        this.deviceSub?.unsubscribe();
    }

    search = '';

    /** The rows on screen: every app, narrowed by the filter box. */
    get shownApps(): VidaaRow[] {
        return this.apps.filter(a => (!this.devOnly || isDevInstall(a)) && matches(this.search, a.AppName, a.Id));
    }

    reload(): void {
        this.vidaa.refresh().catch(e => console.warn('[vidaa] reload', e));
        void this.loadTvApps();
    }

    private async loadTvApps(): Promise<void> {
        const device = this.device;
        this.tvApps = [];
        this.tvAppsError = null;
        if (!device) {
            this.tvAppsLoading = false;
            return;
        }
        const settings = this.saved.mqttSettings(device);
        if (!settings) {
            this.tvAppsError = 'The client certificate is not chosen on this computer. Choose it under Manage → ⋯ → Certificate files.';
            return;
        }
        this.tvAppsLoading = true;
        try {
            const apps = await this.vidaa.mqttApps(settings.target, settings.mac);
            // QA may have moved to another TV while this one answered.
            if (this.device?.ip !== device.ip) return;
            this.tvApps = apps;
            this.saved.touch(device);
        } catch (e) {
            if (this.device?.ip !== device.ip) return;
            this.tvAppsError = `The TV's app list could not be read. ${errorMessage(e)}`;
        }
        this.tvAppsLoading = false;
    }

    get apps(): VidaaRow[] {
        return mergeApps(this.devkit ? this.state.apps : [], this.tvApps, this.devkit);
    }

    /** The TV on screen, for the screenshot and DevTools. */
    get screenHost(): string | null {
        return this.device?.ip ?? (this.devkit ? this.state.tvInfo?.['LAN IP'] : null) ?? null;
    }

    async screenshot(): Promise<void> {
        const host = this.screenHost;
        if (!host || this.busy) return;
        this.busy = 'screenshot';
        try {
            const path = await this.vidaa.screenshot(host);
            MessageDialogComponent.open(this.modalService, {title: 'Screenshot saved', message: path, positive: 'Close'});
        } catch (e) {
            this.fail('Failed to take a screenshot', errorMessage(e), e);
        } finally {
            this.busy = null;
        }
    }

    get tvLabel(): string {
        const info = this.state.tvInfo;
        if (!info) return 'Hisense TV';
        return [info['Model'], info['LAN IP']].filter(Boolean).join(' · ');
    }

    onCodeInput(value: string): void {
        this.code = value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
        this.connectError = null;
    }

    async connect(): Promise<void> {
        if (this.code.length !== 6 || this.connecting) return;
        this.connecting = true;
        this.connectError = null;
        try {
            await this.vidaa.connect(this.code);
            this.code = '';
            this.showCode = false;
            if (!this.device) this.devkitOnly = true;
        } catch (e) {
            this.connectError = errorMessage(e);
        } finally {
            this.connecting = false;
        }
    }

    async disconnect(): Promise<void> {
        await this.vidaa.disconnect().catch(() => undefined);
    }

    /** The address a row stands for: a launcher's FreeTV URL, or the URL itself. */
    displayUrl(app: VidaaApp): string {
        return launcherTarget(app.URL) ?? app.URL;
    }

    /** Installed "with DevTools": goes through this Mac when the QA tool is reachable, else direct. */
    isLauncher(app: VidaaApp): boolean {
        return !!launcherTarget(app.URL);
    }

    environment(app: VidaaApp): string | null {
        const url = launcherTarget(app.URL) ?? devtoolsUpstream(app.URL)?.url ?? app.URL;
        return presetForUrl(url)?.environment ?? appEnvironment(url, app.AppName);
    }

    /**
     * An older install whose URL points at this computer's proxy. It only loads while the QA tool
     * runs on the TV's network, so the row says so; installs are always direct now.
     */
    isProxied(app: VidaaApp): boolean {
        return !!devtoolsUpstream(app.URL);
    }

    /** The TV's DevTools lists DevKit installs; store apps give it nothing. */
    canInspect(app: VidaaRow): boolean {
        return isDevInstall(app) && !!this.screenHost;
    }

    /** The FreeTV URL to serve through the proxy for this row. */
    private inspectTarget(app: VidaaApp): {origin: string; path: string} | null {
        const url = launcherTarget(app.URL) ?? devtoolsUpstream(app.URL)?.url ?? app.URL;
        try {
            const u = new URL(url);
            return DEVTOOLS_PORTS[u.origin] ? {origin: u.origin, path: u.pathname + u.search} : null;
        } catch {
            return null;
        }
    }

    /**
     * An app installed with DevTools only loads while its proxy runs, so start the proxies for
     * whatever is installed — after a restart of the QA tool too.
     */
    private startProxiesFor(apps: VidaaApp[]): void {
        for (const app of apps) {
            const target = launcherTarget(app.URL);
            const origin = target ? new URL(target).origin : devtoolsUpstream(app.URL)?.origin;
            if (!origin || !DEVTOOLS_PORTS[origin] || this.proxiesStarted.has(origin)) continue;
            this.proxiesStarted.add(origin);
            this.vidaa.rememberDevtoolsOrigin(origin);
            this.vidaa.devtoolsStart(origin).catch(e => {
                this.proxiesStarted.delete(origin);
                console.warn('[vidaa] DevTools proxy', origin, e);
            });
        }
    }

    /** Prefills the install form with a FreeTV build from the URL table. */
    fillPreset(url: string): void {
        const preset = VIDAA_PRESETS.find(p => p.url === url);
        if (preset) this.custom = {...this.custom, name: preset.name, url: preset.url, iconUrl: preset.iconUrl, resolution: 'hisense'};
    }

    async installCustom(): Promise<void> {
        let {name, url} = this.custom;
        const {iconUrl, resolution, devtools} = this.custom;
        name = name.trim();
        url = url.trim();
        if (devtools) {
            // Install a launcher that picks proxied-with-DevTools or direct each time it opens.
            try {
                const origin = new URL(url).origin;
                if (!DEVTOOLS_PORTS[origin]) {
                    this.fail('DevTools not available', `DevTools works for ${BRAND} builds on ${Object.keys(DEVTOOLS_PORTS).join(' or ')}.`);
                    return;
                }
                const proxy = await this.vidaa.devtoolsStart(origin);
                this.proxiesStarted.add(origin);
                this.vidaa.rememberDevtoolsOrigin(origin);
                url = devtoolsLauncher(url, proxy.lanIp, proxy.port);
                if (!/devtools$/i.test(name)) name = `${name} DevTools`;
            } catch (e) {
                this.fail('Could not start DevTools', errorMessage(e), e);
                return;
            }
        }
        if (await this.runInstall(name, url, iconUrl.trim(), resolution)) {
            this.custom = {name: '', url: '', iconUrl: '', resolution: 'hisense', devtools: false};
            this.showInstall = false;
        }
    }

    private async runInstall(name: string, url: string, iconUrl: string, resolution: VidaaResolution): Promise<boolean> {
        if (this.busy) return false;
        // DevKit refuses a URL that is already installed; say so before the TV does.
        const existing = this.state.apps.find(a => a.URL === url);
        if (existing) {
            this.fail('Already installed', `"${existing.AppName}" already uses this URL. Remove it first to reinstall.`);
            return false;
        }
        this.busy = 'install';
        try {
            await this.vidaa.install(name, url, iconUrl, resolution);
            return true;
        } catch (e) {
            this.fail('Install failed', errorMessage(e), e);
            return false;
        } finally {
            this.busy = null;
        }
    }

    async launch(app: VidaaRow): Promise<void> {
        if (this.busy) return;
        this.busy = app.Id;
        try {
            await this.start(app);
        } catch (e) {
            this.fail('Failed to launch app', errorMessage(e), e);
        } finally {
            this.busy = null;
        }
    }

    /** Over MQTT for a row only the TV's list has, else through DevKit. */
    private start(app: VidaaRow): Promise<void> {
        if (!app.tv) return this.vidaa.launch(app);
        return this.vidaa.mqttLaunch(this.saved.mqttSettings(this.device!)!, app.tv);
    }

    async close(app: VidaaApp): Promise<void> {
        if (this.busy) return;
        this.busy = 'close:' + app.Id;
        try {
            await this.vidaa.close();
        } catch (e) {
            this.fail('Failed to close app', errorMessage(e), e);
        } finally {
            this.busy = null;
        }
    }

    /**
     * Opens the TV's own DevTools (port 9226) on the app, starting it first when it is not on screen.
     * While the port is closed, a FreeTV build can still be inspected through this computer.
     */
    async inspect(app: VidaaRow): Promise<void> {
        const host = this.screenHost;
        if (!host || this.busy) return;
        this.busy = 'inspect:' + app.Id;
        try {
            let pages: {id: string; url: string}[];
            try {
                pages = await this.vidaa.tvPages(host);
            } catch (e) {
                if (this.devkit && this.inspectTarget(app)) return await this.inspectThroughMac(app);
                throw e;
            }
            const url = pageUrl(app.URL);
            const find = () => pages.find(p => pageUrl(p.url) === url);
            if (!find()) {
                await this.start(app);
                for (let i = 0; i < 10 && !find(); i++) {
                    await new Promise(r => setTimeout(r, 1000));
                    pages = await this.vidaa.tvPages(host).catch(() => []);
                }
            }
            // The app may have moved itself to another path; the TV runs one app at a time.
            const page = find() ?? pages[0];
            if (!page) {
                this.fail('DevTools has no page', `"${app.AppName}" did not show up on the TV's DevTools. Open it on the TV and try again.`);
                return;
            }
            await openUrl(`http://${host}:9226/devtools/inspector.html?ws=${host}:9226/devtools/page/${page.id}`);
        } catch (e) {
            this.fail('Inspect failed', errorMessage(e), e);
        } finally {
            this.busy = null;
        }
    }

    /**
     * The way round a closed port: Chrome DevTools on the app for this session only. Nothing is installed: the build is
     * launched once through this computer's proxy (DevKit launches any URL), so the app on the TV
     * stays the direct install and keeps working without the Mac. Opening it from the TV again
     * runs it directly. Needs the TV and this computer on the same network.
     */
    private async inspectThroughMac(app: VidaaApp): Promise<void> {
        const up = this.inspectTarget(app)!;
        try {
            const proxy = await this.vidaa.devtoolsStart(up.origin);
            const pathOnly = up.path.split('?')[0];
            const tvIp = this.state.tvInfo?.['LAN IP'];
            const find = async () => (await this.vidaa.devtoolsTargets()).find(t =>
                t.port === proxy.port && t.url.includes(pathOnly) && (!tvIp || t.ip.endsWith(tvIp)));
            let target = await find();
            if (!target) {
                const url = this.isLauncher(app) ? app.URL : `http://${proxy.lanIp}:${proxy.port}${up.path}`;
                await this.vidaa.launch({URL: url, StoreType: app.StoreType});
                for (let i = 0; i < 30 && !target; i++) {
                    await new Promise(r => setTimeout(r, 1000));
                    target = await find();
                }
            }
            if (!target) {
                this.fail('DevTools did not attach',
                    `"${app.AppName}" did not report in within 30 seconds. Inspect needs the TV and this computer on the same network — the TV loads the app from this computer for the session. The installed app is not affected.`);
                return;
            }
            const client = Math.random().toString(36).slice(2, 8);
            const ws = `localhost:${proxy.port}/__devtools/client/${client}?target=${target.id}`;
            await openUrl(`http://localhost:${proxy.port}/__devtools/front_end/chii_app.html?ws=${encodeURIComponent(ws)}&rtc=false`);
        } catch (e) {
            this.fail('Inspect failed', errorMessage(e), e);
        }
    }

    async remove(app: VidaaRow): Promise<void> {
        if (this.busy) return;
        const confirm = MessageDialogComponent.open(this.modalService, {
            title: 'Remove App',
            message: `Remove "${app.AppName}" from the TV? Its data on the TV is lost.`,
            positive: 'Remove',
            positiveStyle: 'danger',
            negative: 'Cancel',
            autofocus: 'negative',
        });
        if (!await confirm.result.catch(() => false)) return;
        this.busy = app.Id;
        try {
            await (app.tv ? this.removeStoreApp(app) : this.vidaa.uninstall(app));
        } catch (e) {
            this.fail('Failed to remove app', errorMessage(e), e);
        } finally {
            this.busy = null;
        }
    }

    private async removeStoreApp(app: VidaaRow): Promise<void> {
        const settings = this.device && this.saved.mqttSettings(this.device);
        if (!settings) throw new Error('Pick a saved TV first.');
        // The TV reports "failed" for store apps either way, so only its app list decides.
        let answer: unknown;
        await this.vidaa.uninstall(app).catch(e => answer = e);
        const left = await listWithout(app.Id, () => this.vidaa.mqttApps(settings.target, settings.mac));
        if (!left) {
            throw new Error(`"${app.AppName}" is still on the TV.${answer ? ' ' + errorMessage(answer) : ''}`);
        }
        this.tvApps = left;
    }

    private fail(title: string, message: string, error?: unknown): void {
        MessageDialogComponent.open(this.modalService, {
            title,
            message,
            error: error instanceof Error ? error : undefined,
            positive: 'Close',
        });
    }
}
