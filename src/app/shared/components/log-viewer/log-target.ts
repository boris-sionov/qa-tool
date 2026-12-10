import {Data, ParamMap} from '@angular/router';

/** What the log viewer is opened on: one app on one device, read from the route. */
export interface LogTarget {
    serial: string;
    pkg: string;
    name: string;
    /** The Network tab is hidden: the app writes no request lines (the phone builds). */
    logsOnly: boolean;
}

/** The target from the URL's `serial`, `pkg` and `name`, or `null` when the device or the app is missing. */
export function readLogTarget(query: ParamMap, data: Data): LogTarget | null {
    const serial = query.get('serial') ?? '';
    const pkg = query.get('pkg') ?? '';
    if (!serial || !pkg) return null;
    return {serial, pkg, name: query.get('name') || pkg, logsOnly: data['logsOnly'] === true};
}
