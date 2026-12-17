import {Injectable} from '@angular/core';
import {BehaviorSubject, catchError, firstValueFrom, lastValueFrom, mergeMap, noop, Observable, Subject, timeout} from 'rxjs';
import {Device, PackageInfo, PackageSource, RawPackageInfo} from '../../types';
import {
    LunaResponse,
    LunaResponseError,
    LunaUnknownMethodError,
    RemoteLunaService
} from "./remote-luna.service";
import {RemoteCommandService} from "./remote-command.service";
import {filter, map} from "rxjs/operators";
import {RemoteFileService, ServeInstance} from "./remote-file.service";
import {fromPromise} from "rxjs/internal/observable/innerFrom";
import {LocalFileService} from "./local-file.service";
import _ from "lodash-es";
import {DeviceManagerService} from "./device-manager.service";
import {download} from "@tauri-apps/plugin-upload";
import {IconCacheService} from "./icon-cache.service";
import {environmentIcon, readBundledIcon} from "../../shared/app-environment-icons";
import {appEnvironment, isPriorityApp} from "../../shared/known-apps";
import {brandIcon} from "../../shared/app-brand-icons";
import {MissingIcon, missingIcons} from "../../shared/webos-icon-repair";
import {info as logInfo, warn as logWarn} from "@tauri-apps/plugin-log";

const ICON_SCAN_MARKER = '@@stvqa-icons@@';

const IMAGE_NAME = /\.(png|jpe?g|webp|gif)$/i;

@Injectable({
    providedIn: 'root'
})
export class AppManagerService {

    private packagesSubjects: Map<string, Subject<PackageInfo[] | null>>;

    constructor(private luna: RemoteLunaService, private cmd: RemoteCommandService, private file: RemoteFileService,
                private localFile: LocalFileService, private deviceManager: DeviceManagerService,
                private iconCache: IconCacheService) {
        this.packagesSubjects = new Map();
    }

    packages$(device: Device): Observable<PackageInfo[] | null> {
        return this.obtainSubject(device);
    }

    async load(device: Device): Promise<PackageInfo[]> {
        const subject = this.obtainSubject(device);
        return this.list(device)
            .then(pkgs => {
                subject.next(pkgs);
                return pkgs;
            })
            .catch((error: any) => {
                subject.error(error);
                this.packagesSubjects.delete(device.name);
                return [];
            });
    }

    async list(device: Device): Promise<PackageInfo[]> {
        return this.luna.call(device, 'luna://com.webos.applicationManager/dev/listApps')
            .catch((e) => {
                if (e instanceof LunaUnknownMethodError) {
                    return this.luna.call(device, 'luna://com.webos.applicationManager/listApps', undefined, false);
                }
                throw e;
            })
            .then(resp => resp['apps'] as RawPackageInfo[])
            .then((result) => result.map(info => this.toPackageInfo(info, 'developer')));
    }

    async info(device: Device, id: string): Promise<PackageInfo | null> {
        return firstValueFrom(this.obtainSubject(device))
            .then(l => l ?? this.load(device))
            .then(l => l.find(p => p.id === id) ?? null);
    }

    async installByPath(device: Device, localPath: string, progress?: InstallProgressHandler): Promise<IconStampResult> {
        const hasHbChannel = await this.deviceManager.getHbChannelConfig(device).then(() => true)
            .catch(() => false);
        if (hasHbChannel) {
            const sha256 = await this.localFile.checksum(localPath, 'sha256');
            const serve: ServeInstance = await this.file.serveLocal(device, localPath);
            console.log('Installing', serve.host);
            try {
                await this.hbChannelInstall(device, new URL(serve.host).toString(), sha256, progress);
            } finally {
                await serve.interrupt();
            }
        } else {
            const ipkPath = await this.tempDownloadIpk(device, localPath, progress);
            try {
                await this.devInstall(device, ipkPath);
            } finally {
                await this.file.rm(device, ipkPath, false);
            }
        }
        const icons = await this.applyEnvironmentIcons(device, progress);
        this.load(device).catch(noop);
        return icons;
    }

    /**
     * Puts the badged environment icon on every sideloaded FreeTV build that has one.
     *
     * Every FreeTV build ships the same green icon, so a TV holding PreProd and UAT side by side
     * shows two identical tiles on the home screen. QA used to fix that by hand through Apps →
     * Change icon after every install — and it *is* every install, because installing the IPK puts
     * the packaged icon back.
     *
     * It walks the whole developer list rather than just the app that was installed, because
     * neither install path reliably says which app that was: appinstalld's `packageId` is not
     * guaranteed, and reinstalling the same version is invisible to a before/after diff. Walking
     * the list also repairs an app whose earlier stamp failed. The one thing it does not respect is
     * an icon set by hand through Change icon on an app we ship a badge for.
     *
     * Best-effort by design: a write that fails leaves whatever the IPK came with rather than
     * failing an install that already succeeded.
     */
    async applyEnvironmentIcons(device: Device, progress?: InstallProgressHandler): Promise<IconStampResult> {
        const result: IconStampResult = {stamped: [], problems: []};
        const bundled = new Map<string, Uint8Array>();
        try {
            // `list`, not `load`: pushing the app list now would race the icon cache we clear below.
            const packages = await this.list(device);
            // First, so a FreeTV build whose icon was missing gets the file the stamp below writes to.
            await this.repairMissingIcons(device, packages, result, progress);
            installLog(`Looking for environment icons among ${packages.map(p => p.id).join(', ') || '(no apps)'}`);
            for (const pkg of packages) {
                const icon = environmentIcon('webos', pkg.id, pkg.title);
                if (!icon) {
                    // A FreeTV build we can't place is worth saying out loud. Anything else is
                    // simply not ours to touch.
                    if (isPriorityApp(pkg.id, pkg.title)) {
                        result.problems.push(`${pkg.id}: no bundled icon for environment "${appEnvironment(pkg.id, pkg.title) ?? 'unknown'}"`);
                    }
                    continue;
                }
                // Only what dev mode owns — store and system apps live on read-only partitions.
                const targets = (await this.findIconPaths(device, pkg)).declared
                    .filter(path => path.startsWith('/media/developer/'));
                if (!targets.length) {
                    result.problems.push(`${pkg.id}: found no icon file in ${pkg.folderPath} (it reports icon="${pkg.icon}", largeIcon="${pkg.largeIcon}")`);
                    continue;
                }
                // Logged here rather than in findIconPaths, which the app list also calls on every
                // refresh — an app whose icon it cannot read would reprint this forever.
                installLog(`${pkg.id}: writing ${targets.join(', ')}`);
                let content = bundled.get(icon.asset);
                if (!content) {
                    content = await readBundledIcon(icon.asset);
                    // Truncate-then-write: a bad payload here would leave the app with no icon.
                    if (!isPng(content)) {
                        throw new Error(`${icon.asset} is not a PNG (${content.length} bytes)`);
                    }
                    bundled.set(icon.asset, content);
                }
                progress?.(undefined, `Applying the ${icon.environment} icon...`);
                try {
                    for (const path of targets) {
                        await this.replaceIcon(device, path, content);
                    }
                } catch (e) {
                    result.problems.push(`${pkg.id}: ${e instanceof Error ? e.message : String(e)}`);
                    continue;
                }
                // The list only re-reads icons it has no copy of.
                this.iconCache.delete(pkg.id);
                result.stamped.push(`${pkg.id} → ${icon.environment}`);
            }
            installLog(result.stamped.length
                ? `Stamped environment icons: ${result.stamped.join('; ')}`
                : result.problems.length
                    ? `Stamped nothing, ${result.problems.length} app(s) in the way`
                    : 'No installed app matches a bundled environment icon');
            result.problems.forEach(problem => installLog(problem));
        } catch (e) {
            installLog('Could not stamp the environment icons', e);
            result.problems.push(e instanceof Error ? e.message : String(e));
        }
        return result;
    }

    /**
     * Gives a sideloaded app the icon file its `appinfo.json` names but its IPK does not hold.
     *
     * webOS file names are case-sensitive and nothing in the IPK tooling checks them: Cellcom TV
     * ships `largeicon.png` and declares `largeIcon.png`, so the launcher finds no icon and draws
     * a tile in the app's `iconColor` with no logo. The missing file is created from its
     * case-mismatched twin — or, for an app we ship brand artwork for, from that artwork, which
     * then replaces the app's other declared icons too so both of its tiles match. The IPK's own
     * Cellcom icons are an older logo at 80 px, which is why the artwork wins over the twin.
     *
     * Like the stamp, it walks every developer app rather than the one just installed, and has
     * to re-run after each install because installing the IPK takes the file away again.
     */
    private async repairMissingIcons(
        device: Device, packages: PackageInfo[], result: IconStampResult, progress?: InstallProgressHandler,
    ): Promise<void> {
        for (const pkg of packages) {
            const folder = pkg.folderPath?.replace(/\/+$/, '');
            if (!folder?.startsWith('/media/developer/')) continue;
            const paths = await this.findIconPaths(device, pkg);
            if (!paths.missing.length) continue;

            // FreeTV is left to the environment stamp that runs next.
            const brand = isPriorityApp(pkg.id, pkg.title) ? null : brandIcon(pkg.id, pkg.title);
            const artwork = brand ? await readBundledIcon(brand).then(c => isPng(c) ? c : null).catch(() => null) : null;
            const source = (missing: MissingIcon): Promise<Uint8Array | null> => artwork
                ? Promise.resolve(artwork)
                : missing.caseMatch
                    ? this.file.read(device, `${folder}/${missing.caseMatch}`, undefined, 'buffer').then(b => new Uint8Array(b))
                    : Promise.resolve(null);

            progress?.(undefined, `Repairing the icon of ${pkg.title || pkg.id}...`);
            const created: string[] = [];
            try {
                for (const missing of paths.missing) {
                    const content = await source(missing);
                    if (!content) {
                        // Nothing to make it from. Not a problem for the dialog: it would repeat
                        // on every install for an app QA did not just install.
                        installLog(`${pkg.id}: declares ${missing.name}, which is not in ${folder}`);
                        continue;
                    }
                    await this.file.write(device, `${folder}/${missing.name}`, content);
                    created.push(missing.caseMatch ? `${missing.name} (was ${missing.caseMatch})` : missing.name);
                }
                if (artwork) {
                    for (const path of paths.declared.filter(path => path.startsWith(`${folder}/`))) {
                        await this.replaceIcon(device, path, artwork);
                    }
                }
            } catch (e) {
                result.problems.push(`${pkg.id}: could not repair its icon: ${e instanceof Error ? e.message : String(e)}`);
                continue;
            }
            if (!created.length) continue;
            this.iconCache.delete(pkg.id);
            const what = artwork ? `${brand!.replace(/^.*\//, '')} artwork` : 'a copy of its own icon';
            installLog(`${pkg.id}: created ${created.join(', ')} from ${what}`);
            result.stamped.push(`${pkg.id} → ${created.join(', ')} from ${what}`);
        }
    }

    /**
     * Overwrites one icon file, and puts the old one back if the new one did not land.
     *
     * The old file is unlinked rather than overwritten in place, which is the only way `prisoner`
     * gets to replace a root-owned icon. That makes a failed write destructive, so the original is
     * read first and put back when the new one does not land. Two extra round trips on an
     * operation that just spent seconds installing an IPK.
     */
    private async replaceIcon(device: Device, path: string, content: Uint8Array): Promise<void> {
        const original = await this.file.read(device, path, undefined, 'buffer').catch(() => null);
        // appinstalld unpacks the IPK as root, so the icon it leaves behind cannot be opened for
        // writing by `prisoner` — SFTP answers "permission denied". Unlinking it and creating a
        // fresh one is what dev mode does have rights for, and what Change icon has always done.
        await this.file.rm(device, path, false).catch(() => undefined);
        try {
            await this.file.write(device, path, content);
        } catch (e) {
            if (original?.length) {
                await this.file.write(device, path, new Uint8Array(original)).catch(noop);
            }
            throw e;
        }
        const written = await this.file.read(device, path, undefined, 'buffer').catch(() => null);
        if (written?.length === content.length && written.every((byte, i) => byte === content[i])) {
            return;
        }
        const landed = `wrote ${content.length} bytes, read back ${written?.length ?? 'nothing'}`;
        if (original?.length) {
            await this.file.write(device, path, new Uint8Array(original))
                .then(() => installLog(`${path}: ${landed} — put the old icon back`))
                .catch(e => installLog(`${path}: ${landed}, and restoring it failed`, e));
        }
        throw new Error(`Icon ${path} did not survive the write: ${landed}`);
    }

    /**
     * Where an app's icon files actually are, asked of the TV rather than guessed.
     *
     * `icon` arrives in three shapes depending on who reported the app — a bare file name, an
     * absolute path, or an https URL on the TV's own port 3001 — and `dev/listApps` is happy to
     * report a name that is not what is on disk. Guessing `<folder>/icon.png` when it is unusable
     * is how an app ends up with no icon in the list and a stamp written to a file nothing reads.
     *
     * So this reads the app's own `appinfo.json` and lists its folder in one command, and returns
     * only paths that are really there, best first.
     *
     * `declared` is what the app calls its icon, and is the only thing safe to overwrite. The
     * folder scan in `candidates` exists so the list can still show *something* for an app whose
     * declared icon is missing — writing to those would clobber splash screens and logos.
     */
    async findIconPaths(device: Device, pkg: PackageInfo): Promise<IconPaths> {
        const folder = pkg.folderPath?.replace(/\/+$/, '');
        if (!folder) return {declared: [], candidates: [], missing: []};
        const quoted = `'${folder.replace(/'/g, `'\\''`)}'`;
        const output = await this.cmd.exec(device,
            `cat ${quoted}/appinfo.json 2>/dev/null; echo; echo '${ICON_SCAN_MARKER}'; ls -1 ${quoted} 2>/dev/null; true`,
            'utf-8').catch((e) => {
            installLog(`${pkg.id}: could not inspect ${folder}`, e);
            return '';
        });
        const exists = (path: string) =>
            !path.startsWith(`${folder}/`) || present.has(path.slice(folder.length + 1));
        const absolute = (name: string) => name.startsWith('/') ? name : `${folder}/${name}`;

        const [rawInfo = '', rawList = ''] = output.split(ICON_SCAN_MARKER);
        let declared: RawPackageInfo | undefined;
        try {
            declared = JSON.parse(rawInfo.trim());
        } catch {
            // An app without a readable appinfo.json still has its folder listing.
        }
        const present = new Set(rawList.split('\n').map(name => name.trim()).filter(Boolean));

        const named = [declared?.icon, declared?.largeIcon, pkg.icon, pkg.largeIcon]
            .filter((v): v is string => !!v && !/^https?:\/\//i.test(v))
            .map(v => v.replace(/^\.\//, ''));
        // Whatever the folder holds, icon-looking names first, as a last resort.
        const scanned = [...present]
            .filter(name => IMAGE_NAME.test(name))
            .sort((a, b) => Number(/icon/i.test(b)) - Number(/icon/i.test(a)));

        const declaredPaths = [...new Set(named.map(absolute))].filter(exists);
        const candidates = [...new Set([...named, ...scanned].map(absolute))].filter(exists);
        // Only with a listing to compare against: an empty one means `ls` failed, not an empty app.
        const missing = present.size ? missingIcons([declared?.icon, declared?.largeIcon], present) : [];
        return {declared: declaredPaths, candidates, missing};
    }

    async remove(device: Device, id: string): Promise<void> {
        const luna = await this.luna.subscribe(device, 'luna://com.webos.appInstallService/dev/remove', {
            id, subscribe: true,
        });
        await lastValueFrom(luna.asObservable().pipe(
            map(v => mapAppinstalldResponse(v, /removed/i)),
            filter(v => v)/* Only pick finish event */,
            mergeMap(() => luna.unsubscribe()) /* Unsubscribe when done */,
            catchError((e) => fromPromise(luna.unsubscribe().then(() => {
                throw e;
            })))/* Unsubscribe when failed, and throw the error */)
        );
        await this.load(device);
    }

    async launch(device: Device, appId: string, params?: Record<string, any>): Promise<void> {
        await this.luna.call(device, 'luna://com.webos.applicationManager/launch', {
            id: appId, subscribe: false, params
        }, true);
    }

    /**
     * Whether the app is open on the TV right now; `null` when the TV can't say (an older webOS
     * without the `running` method), so the caller decides what to assume.
     */
    async isRunning(device: Device, appId: string): Promise<boolean | null> {
        try {
            const resp = await this.luna.call(device, 'luna://com.webos.applicationManager/running', {subscribe: false}, true);
            const running = resp['running'] as {id?: string}[] | undefined;
            return Array.isArray(running) ? running.some(app => app.id === appId) : null;
        } catch {
            return null;
        }
    }

    async close(device: Device, appId: string): Promise<void> {
        await this.luna.call(device, 'luna://com.webos.applicationManager/dev/closeByAppId', {id: appId}, true)
            .catch(e => {
                if (e instanceof LunaUnknownMethodError) {
                    return this.luna.call(device, 'luna://com.webos.service.applicationManager/closeByAppId', {id: appId}, true);
                }
                throw e;
            });
    }

    private obtainSubject(device: Device): Subject<PackageInfo[] | null> {
        let subject = this.packagesSubjects.get(device.name);
        if (!subject) {
            subject = new BehaviorSubject<PackageInfo[] | null>(null);
            this.packagesSubjects.set(device.name, subject);
        }
        return subject;
    }

    /**
     * Icons are not addressed by URL: the `remote-file://` scheme puts the device name in the URL
     * authority, and most device names ("Home - 2024") don't survive that. The list view reads the
     * icon files over SFTP instead.
     */
    private toPackageInfo(info: RawPackageInfo, source: PackageSource): PackageInfo {
        return {...info, source};
    }

    private async tempDownloadIpk(device: Device, location: string | URL, progress?: InstallProgressHandler): Promise<string> {
        // Stage in the developer home, not /tmp: newer webOS builds ship /tmp as
        // d--x--x--x root:root, so the `prisoner` user cannot create files there.
        const targetPath = `/media/developer/temp/qa-tool_dl_${Date.now()}.ipk`
        let localPath: string;
        let deleteLocal = false;
        switch (typeof location) {
            case 'string': {
                localPath = location;
                break;
            }
            default: {
                localPath = await this.localFile.tempPath('.ipk');
                deleteLocal = true;
                progress?.(undefined, 'Downloading IPK to computer...');
                let downloaded: number = 0;
                await download(location.toString(), localPath, prog => {
                    downloaded += prog.progress;
                    progress?.(prog.total ? (100 * downloaded / prog.total) : undefined, 'Downloading IPK to computer...');
                });
                break;
            }
        }
        progress?.(undefined, 'Sending IPK to device...');
        await this.file.put(device, targetPath, localPath, (copied, total) => {
            progress?.(total ? copied / total * 100 : undefined, 'Sending IPK to device...');
        }).finally(() =>
            deleteLocal && this.localFile.remove(localPath).catch(noop));
        return targetPath;
    }

    private async devInstall(device: Device, path: string): Promise<void> {
        console.log(`[Install] Starting dev install on ${device.name}: ${path}`);
        const INSTALL_TIMEOUT = 300000; // 5 minutes timeout

        const luna = await this.luna.subscribe(device, 'luna://com.webos.appInstallService/dev/install', {
            id: 'com.ares.defaultName',
            ipkUrl: path,
            subscribe: true,
        });

        try {
            await lastValueFrom(luna.asObservable().pipe(
                map(v => {
                    console.log(`[Install] Response: `, v);
                    return mapAppinstalldResponse(v, /installed/i);
                }),
                timeout(INSTALL_TIMEOUT),
                filter(v => v)/* Only pick finish event */,
                mergeMap(() => luna.unsubscribe()) /* Unsubscribe when done */,
                catchError((e) => fromPromise(luna.unsubscribe().then(() => {
                    throw e;
                })))/* Unsubscribe when failed, and throw the error */)
            );
            console.log(`[Install] Installation completed successfully on ${device.name}`);
        } catch (error) {
            console.error(`[Install] Installation failed on ${device.name}:`, error);
            throw error;
        }
    }

    private async hbChannelInstall(device: Device, url: string, sha256sum?: string, progress?: InstallProgressHandler) {
        console.log(`[Install] Starting Homebrew Channel install on ${device.name}: ${url}`);
        const INSTALL_TIMEOUT = 300000; // 5 minutes timeout

        const luna = await this.luna.subscribe(device, 'luna://org.webosbrew.hbchannel.service/install', {
            ipkUrl: url,
            ipkHash: sha256sum,
            subscribe: true,
        });

        try {
            await lastValueFrom(luna.asObservable().pipe(
                map((v: LunaResponse): boolean => {
                    console.log(`[Install] Progress:`, v['progress'], `Status:`, v['statusText']);
                    if (v.returnValue === false) {
                        // If returnValue is false, then it must be a failure.
                        throw new LunaResponseError(v);
                    } else if (v['finished']) {
                        console.log(`[Install] Installation finished`);
                        return true;
                    } else if (v.subscribed === false && v.returnValue) {
                        // We didn't get any positive result, but there was no error either. Treat it as success.
                        console.log(`[Install] Installation succeeded (no finish event)`);
                        return true;
                    }
                    progress?.(v['progress'], v['statusText']);
                    console.debug('install output', v);
                    return false;
                }),
                timeout(INSTALL_TIMEOUT),
                filter(v => v)/* Only pick finish event */,
                mergeMap(() => luna.unsubscribe()) /* Unsubscribe when done */,
                catchError((e) => fromPromise(luna.unsubscribe().then(() => {
                    const match = e instanceof LunaResponseError && e.details?.match(/(-?\d+): +(\w+)/);
                    if (!match) {
                        throw e;
                    }
                    if (match[2] === 'FAILED_IPKG_INSTALL') {
                        if (match[1] === '-5') {
                            throw InstallError.insufficientSpace(e.details);
                        }
                    }
                    throw e;
                })))/* Unsubscribe when failed, and throw the error */)
            );
            console.log(`[Install] Installation completed successfully on ${device.name}`);
        } catch (error) {
            console.error(`[Install] Installation failed on ${device.name}:`, error);
            throw error;
        }
    }

}

/**
 * Reports an install step to the devtools console *and* to the app's own log.
 *
 * Stamping an icon is best-effort and swallows its own failures, which makes it invisible unless
 * someone happens to have devtools open on a dev build. Everything it decides goes to the Tauri
 * log too, where `npm run start` prints it and a packaged build keeps it in the log file.
 */
function installLog(message: string, error?: unknown): void {
    if (error === undefined) {
        console.log(`[Install] ${message}`);
        logInfo(`[Install] ${message}`).catch(noop);
        return;
    }
    console.warn(`[Install] ${message}`, error);
    logWarn(`[Install] ${message}: ${error instanceof Error ? error.message : String(error)}`).catch(noop);
}

/** The 8-byte PNG signature — every bundled icon is a PNG. */
function isPng(content: Uint8Array): boolean {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return content.length > signature.length && signature.every((byte, i) => content[i] === byte);
}

function mapAppinstalldResponse(v: LunaResponse, expectResult: string | RegExp): boolean {
    const resultValue: string = _.get(v, ['details', 'state']) || '';
    if (resultValue.match(/FAILED/i)) {
        let details = v['details'];
        if (details && details.reason) {
            if (details.reason === 'FAILED_IPKG_INSTALL') {
                if (details.errorCode === -5) {
                    throw InstallError.insufficientSpace(details.reason);
                }
            }
            throw new Error(`${details.errorCode}: ${details.reason}`);
        }
        throw new Error(resultValue);
    } else if (resultValue.match(/^SUCCESS/i) || resultValue.match(expectResult)) {
        return true;
    }
    console.debug('appinstalld output', v);
    return false;
}

/** Where an app's icon lives, split by how safe each path is to write to. */
export interface IconPaths {
    /** What the app's own appinfo.json calls its icon — the only files a stamp may overwrite. */
    declared: string[];
    /** Everything that might hold the icon, declared first — for reading only. */
    candidates: string[];
    /** Icons appinfo.json declares that the folder does not hold — see `repairMissingIcons`. */
    missing: MissingIcon[];
}

/** What `applyEnvironmentIcons` did, so the caller can tell the user rather than only the log. */
export interface IconStampResult {
    /**
     * `"tv.freetv.portal.preprod → PreProd"` for each app that got its icon replaced, and
     * `"cellcom-tv → largeIcon.png (was largeicon.png) from …"` for each one whose missing icon
     * file was created.
     */
    stamped: string[];
    /** Why a FreeTV build did not get one, in words a person can act on. */
    problems: string[];
}

export interface InstallProgressHandler {
    (progress?: number, statusText?: string): void;
}

export class InstallError extends Error {
    constructor(message: string, public details: string) {
        super(message);
    }

    static insufficientSpace(details: string): InstallError {
        return new InstallError('Can\'t install because of insufficient space', details);
    }
}
