/** Why Android refused to put an APK over the app already on the TV. */
export type InstallRefusal = 'downgrade' | 'signature';

/** Reads adb's answer to a failed install; `null` when it was refused for another reason. */
export function installRefusal(message: string): InstallRefusal | null {
    if (message.includes('INSTALL_FAILED_VERSION_DOWNGRADE')) return 'downgrade';
    if (message.includes('INSTALL_FAILED_UPDATE_INCOMPATIBLE')) return 'signature';
    return null;
}

/** The install-refused dialog's words: short, no adb text, no version codes. */
export function refusalDialog(kind: InstallRefusal, appName: string): {title: string; message: string} {
    return kind === 'downgrade'
        ? {title: 'Newer version on the TV', message: `${appName} on the TV is newer than this file. Android only downgrades after removing it.`}
        : {title: 'Different signature', message: `${appName} on the TV is signed differently. It has to be deleted first.`};
}
