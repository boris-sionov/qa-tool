/** Which package files each platform's Apps page installs, and the verdict for a dropped file. */
export type DropPlatform = 'android-tv' | 'android-phone' | 'tizen' | 'webos';

interface PlatformRule {
    /** How the platform is named in a message. */
    label: string;
    /** Extensions it installs, lower case, no dot. */
    accepts: string[];
    /** More than one file at once (the phone groups them by app). */
    multiple: boolean;
}

const RULES: Record<DropPlatform, PlatformRule> = {
    'android-tv': {label: 'Android TV', accepts: ['apk'], multiple: false},
    'android-phone': {label: 'Android phones', accepts: ['apk', 'xapk'], multiple: true},
    'tizen': {label: 'Samsung TVs', accepts: ['wgt', 'tmg', 'tpk'], multiple: false},
    'webos': {label: 'LG TVs', accepts: ['ipk'], multiple: false},
};

/** What a known extension is, for the "this is X, not for here" message. */
const KINDS: Record<string, string> = {
    apk: 'an Android app',
    xapk: 'an Android phone app bundle',
    wgt: 'a Samsung (Tizen) app',
    tmg: 'a Samsung (Tizen) app',
    tpk: 'a Samsung (Tizen) app',
    ipk: 'an LG (webOS) app',
};

export interface DropVerdict {
    ok: boolean;
    /** What to show when `ok` is false. */
    reason?: string;
}

export function fileName(path: string): string {
    return path.split(/[\\/]/).pop() ?? path;
}

export function extensionOf(path: string): string {
    const name = fileName(path);
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function list(exts: string[]): string {
    return exts.map(e => '.' + e).join(', ');
}

/** Whether every dropped path is a package the platform installs. A folder has no extension and fails. */
export function checkDroppedFiles(platform: DropPlatform, paths: string[]): DropVerdict {
    const rule = RULES[platform];
    if (!paths.length) return {ok: false, reason: 'Nothing to install'};
    if (!rule.multiple && paths.length > 1) {
        return {ok: false, reason: `Drop one file at a time — only the phone installs several packages at once`};
    }
    for (const path of paths) {
        const ext = extensionOf(path);
        if (rule.accepts.includes(ext)) continue;
        const name = fileName(path);
        const kind = KINDS[ext];
        const takes = `Installable here: ${list(rule.accepts)}`;
        return {
            ok: false,
            reason: kind
                ? `${name} is ${kind}, which ${rule.label} can't install — ${takes}`
                : `${name} is not an installable package — ${takes}`,
        };
    }
    return {ok: true};
}
