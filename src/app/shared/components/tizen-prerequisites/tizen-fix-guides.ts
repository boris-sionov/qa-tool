import {TizenPrerequisites} from '../../../core/services/sdb.service';

/**
 * Install steps shown under the Samsung requirements list for whatever failed, written for the
 * computer the check ran on.
 *
 * The SDK guide links straight to the Tizen Studio 6.1 CLI installer (14 April 2025, the last
 * release — Tizen Studio is deprecated, so the files should stay put), with the folder listing
 * beside them in case they move. Every other link is a page. All were checked on 2026-10-28.
 * tizen.org's download pages now redirect to samsungtizenos.com, and the "Installation guide"
 * link on its tools page is a GitHub 404, so neither is used.
 */

export interface FixLink {
    label: string;
    url: string;
}

export interface FixGuide {
    key: 'sdk' | 'java' | 'bundled-sdb' | 'device-manager' | 'certificate-manager';
    title: string;
    /** What to download, when the fix is a download. */
    download?: string;
    links: FixLink[];
    steps: string[];
}

export type HostOs = 'macos' | 'windows' | 'linux';

const LINKS = {
    tizenArchive: {label: 'All Tizen Studio installers (download.tizen.org)', url: 'https://download.tizen.org/sdk/Installer/'},
    tvSdk: {
        label: 'Samsung: Installing TV SDK',
        url: 'https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html',
    },
    certificates: {
        label: 'Samsung: Creating certificates',
        url: 'https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/creating-certificates.html',
    },
    rosetta: {label: 'Apple: Install Rosetta on your Mac', url: 'https://support.apple.com/en-us/102527'},
    java: {label: 'Eclipse Temurin (Java) downloads', url: 'https://adoptium.net/temurin/releases/'},
    latestRelease: {label: 'QA Tool: latest release', url: 'https://github.com/boris-sionov/qa-tool/releases/latest'},
} satisfies Record<string, FixLink>;

/** The Tizen Studio location each OS's installer defaults to, which is where the app looks. */
function studioDir(os: HostOs): string {
    return os === 'windows' ? 'C:\\tizen-studio' : '~/tizen-studio';
}

/**
 * Where the one-click install puts Tizen Studio — the same default folder the written steps use
 * (`tizen_install_studio` in Rust installs there).
 */
export function studioInstallDir(os: string): string {
    return studioDir(os === 'windows' || os === 'linux' ? os : 'macos');
}

/** Where Samsung explains the Tizen SDK licence that the one-click install accepts for the user. */
export const TIZEN_LICENCE_LINK: FixLink = LINKS.tvSdk;

export function osLabel(os: string, arch: string): string {
    switch (os) {
        case 'macos':
            return arch === 'aarch64' ? 'macOS (Apple Silicon)' : 'macOS (Intel)';
        case 'windows':
            return 'Windows';
        case 'linux':
            return 'Linux';
        default:
            return os;
    }
}

const STUDIO_VERSION = '6.1';
const STUDIO_BASE = `https://download.tizen.org/sdk/Installer/tizen-studio_${STUDIO_VERSION}/`;

/** The Tizen Studio installers for an OS: the CLI-only one (recommended) and the full IDE. */
function studioInstallers(os: HostOs): {cli: FixLink; ide: FixLink; cliFile: string} {
    const [suffix, ideExt, ideSize, cliExt, cliSize] = {
        macos: ['macos-64', 'dmg', '650 MB', 'bin', '280 MB'],
        windows: ['windows-64', 'exe', '660 MB', 'exe', '295 MB'],
        linux: ['ubuntu-64', 'bin', '670 MB', 'bin', '280 MB'],
    }[os];
    const file = (kind: string, ext: string) => `web-${kind}_Tizen_Studio_${STUDIO_VERSION}_${suffix}.${ext}`;
    return {
        cli: {label: `${file('cli', cliExt)} (CLI only, ${cliSize})`, url: STUDIO_BASE + file('cli', cliExt)},
        ide: {label: `${file('ide', ideExt)} (full IDE, ${ideSize})`, url: STUDIO_BASE + file('ide', ideExt)},
        cliFile: file('cli', cliExt),
    };
}

/**
 * The CLI-only install, start to finish, without opening a window: the installer and the package
 * manager both take `--accept-license`. The CLI install already carries everything a signed install
 * needs — Samsung's package list has it as `COMMON-CLI` → `new-common-cli` → `embedded-java`, `sdb`,
 * `certificate-generator`, `sdk-utils` — so that is the whole required part. Certificate Manager and
 * the Samsung Certificate Extension (`cert-add-on`) only create a new certificate, and cost about
 * 2 GB and 10 minutes, so they are a last, optional step. The CLI install was run on macOS on
 * 2026-10-29 into an empty home and on Windows 11 x64 on 2026-11-29, from PowerShell into
 * `C:\tizen-studio` (about 3 minutes, 422 MB; `tizen version` → 2.5.25, `sdb version` → 4.2.25, bundled
 * OpenJDK 1.8.0_242). The optional Certificate Manager step failed there on 2026-12-02 ("Network disconnected": Samsung's
 * server stopped sending file sizes that day); Linux not run.
 */
function sdkGuide(os: HostOs, arch: string): FixGuide {
    const dir = studioDir(os);
    const {cli, ide, cliFile} = studioInstallers(os);
    const rosetta = os === 'macos' && arch === 'aarch64';
    const install = {
        macos: `chmod +x ~/Downloads/${cliFile} && ~/Downloads/${cliFile} --accept-license ${dir}`,
        // PowerShell: `&` runs a quoted path, and `$env:` is its spelling of %USERPROFILE% — which
        // PowerShell does not expand (it fails with "The module '%USERPROFILE%' could not be loaded").
        windows: `& "$env:USERPROFILE\\Downloads\\${cliFile}" --accept-license ${dir}`,
        linux: `chmod +x ~/Downloads/${cliFile} && ~/Downloads/${cliFile} --accept-license ${dir}`,
    }[os];
    const packageManager = os === 'windows'
        ? `${dir}\\package-manager\\package-manager-cli.exe`
        : `${dir}/package-manager/package-manager-cli.bin`;
    const shell = os === 'windows' ? 'PowerShell' : 'Terminal';

    const steps = [
        ...(rosetta
            ? ['Tizen Studio is built for Intel Macs. Install Rosetta first — in Terminal: ' +
               'softwareupdate --install-rosetta --agree-to-license']
            : []),
        `Download the Tizen Studio ${STUDIO_VERSION} CLI installer below (${cliFile}). ` +
        'It is the last Tizen Studio release, and the IDE is not needed.',
        `Install it without any window — in ${shell}: ${install}. It brings the Tizen CLI, sdb, ` +
        'its own Java and the certificate tools the signed install needs. It prints almost nothing ' +
        `and takes a few minutes (about 3 on Windows) — wait until ${shell} gives the prompt back.`,
        `--accept-license accepts Samsung's Tizen SDK licence for you. To read it first, run the ` +
        `installer with --show-license.`,
        `Keep the location ${dir} — the QA tool looks there. Then press "Check again".`,
        `Optional — only to create a new Samsung certificate (about 2 GB, over 10 minutes; importing ` +
        `an existing profile does not need it). In ${shell}: ${packageManager} install --accept-license ` +
        'Certificate-Manager,cert-add-on',
    ];
    return {
        key: 'sdk',
        title: `Install Tizen Studio ${STUDIO_VERSION} (CLI)`,
        download: cli.label,
        links: [cli, ide, LINKS.tizenArchive, LINKS.tvSdk, LINKS.certificates, ...(rosetta ? [LINKS.rosetta] : [])],
        steps,
    };
}

function javaGuide(os: HostOs, arch: string): FixGuide {
    const build = {
        macos: arch === 'aarch64' ? 'macOS, x64 .pkg (it runs under Rosetta, like Tizen Studio)' : 'macOS, x64 .pkg',
        windows: 'Windows, x64 .msi',
        linux: 'Linux, x64 .tar.gz',
    }[os];
    return {
        key: 'java',
        title: 'Give the Tizen CLI a Java to run on',
        download: `Temurin JDK 11 (LTS) — ${build}`,
        links: [LINKS.java],
        steps: [
            `Tizen Studio ships its own Java in ${studioDir(os)}${os === 'windows' ? '\\' : '/'}jdk. ` +
            'If that folder is missing, reinstalling the Tizen SDK (above) puts it back — try that first.',
            'Otherwise install a JDK from Temurin: pick version 11, your OS and the x64 build.',
            os === 'windows'
                ? 'In the installer, enable "Add to PATH" so the Tizen CLI finds java.'
                : 'Run the installer; it puts java on the PATH, where the Tizen CLI looks for it.',
            'Press "Check again".',
        ],
    };
}

/**
 * Device Manager comes with Tizen Studio's CLI installer. On Windows it is a 32-bit program and also
 * needs Microsoft's Visual C++ 2013 runtime (x86), which the QA Tool setup installs.
 */
function deviceManagerGuide(os: HostOs): FixGuide {
    return {
        key: 'device-manager',
        title: 'Get Device Manager working',
        links: [],
        steps: os === 'windows'
            ? [
                'If the check says the Visual C++ runtime is missing, install it — in PowerShell: ' +
                'winget install Microsoft.VCRedist.2013.x86 (the QA Tool setup does this too).',
                `If Device Manager itself is missing, reinstall Tizen Studio (above) into ${studioDir(os)}.`,
                'Press "Check again".',
            ]
            : [
                `Device Manager comes with the Tizen Studio install: reinstall it (above) into ${studioDir(os)}.`,
                'Press "Check again".',
            ],
    };
}

/**
 * Certificate Manager is not in Tizen Studio's CLI installer; Samsung's package manager (which the
 * installer put in the studio folder) adds it. The package pulls in a lot of other Samsung packages
 * (about 2 GB, over 10 minutes), and it needs a network that lets Samsung's package manager through.
 */
function certificateManagerGuide(os: HostOs): FixGuide {
    const dir = studioDir(os);
    const packageManager = os === 'windows'
        ? `${dir}\\package-manager\\package-manager-cli.exe`
        : `${dir}/package-manager/package-manager-cli.bin`;
    const shell = os === 'windows' ? 'PowerShell (run as administrator)' : 'Terminal';
    return {
        key: 'certificate-manager',
        title: 'Install Certificate Manager',
        links: [LINKS.certificates],
        steps: [
            ...(os === 'windows'
                ? [`Samsung's package manager needs Tizen Studio's Java on the PATH. In the same PowerShell: ` +
                   `$env:Path = "${dir}\\jdk\\bin;$env:Path"`]
                : []),
            `In ${shell}: ${os === 'windows' ? '& "' + packageManager + '"' : packageManager} install --accept-license Certificate-Manager,cert-add-on`,
            '--accept-license accepts Samsung\'s Tizen SDK licence for you. It downloads about 2 GB and ' +
            'takes more than 10 minutes. cert-add-on is Samsung\'s Certificate Extension: without it ' +
            'Certificate Manager can only make a plain Tizen certificate, which a Samsung TV refuses.',
            'If it stops with "Network disconnected", that is often not your network: on 2026-12-02 ' +
            'download.tizen.org answered every file without a size, which this old package manager ' +
            'rejects (it worked the day before, over the same connection). Wait and try again later. ' +
            'A firewall that blocks download.tizen.org (plain http) gives the same message.',
            'Certificate Manager is only needed to create or import a signing certificate. Press "Check again".',
        ],
    };
}

function bundledSdbGuide(): FixGuide {
    return {
        key: 'bundled-sdb',
        title: 'Restore the sdb that ships with the QA tool',
        links: [LINKS.latestRelease],
        steps: [
            'Reinstall the Smart TV QA Tool from the latest release.',
            'Developers running from source: run npm run setup (npm run setup:win on Windows), which ' +
            'downloads sdb into src-tauri/binaries/.',
        ],
    };
}

/**
 * The guides for every check that did not pass, in list order, each once.
 *
 * Without Tizen Studio the CLI, its sdb and Java all fail too; installing the SDK fixes all four,
 * so that is the one guide shown. A Studio that was found but is not the saved one needs no
 * install — the check's own hint says what to do.
 */
export function fixGuidesFor({checks, studioPath, os, arch}: TizenPrerequisites): FixGuide[] {
    const host: HostOs = os === 'windows' || os === 'linux' ? os : 'macos';
    const guides: FixGuide[] = [];
    const add = (guide: FixGuide) => {
        if (!guides.some(g => g.key === guide.key)) guides.push(guide);
    };
    for (const check of checks) {
        if (check.status === 'ok') continue;
        switch (check.id) {
            case 'sdb':
                add(bundledSdbGuide());
                break;
            case 'studio':
                if (!studioPath) add(sdkGuide(host, arch));
                break;
            case 'tizen-cli':
            case 'studio-sdb':
                add(sdkGuide(host, arch));
                break;
            case 'java':
                add(studioPath ? javaGuide(host, arch) : sdkGuide(host, arch));
                break;
            case 'device-manager':
                add(studioPath ? deviceManagerGuide(host) : sdkGuide(host, arch));
                break;
            case 'certificate-manager':
                add(studioPath ? certificateManagerGuide(host) : sdkGuide(host, arch));
                break;
        }
    }
    return guides;
}
