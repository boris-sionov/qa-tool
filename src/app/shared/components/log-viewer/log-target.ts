import {Data, ParamMap} from '@angular/router';

/** What the log viewer is opened on: one app on one device, read from the route. */
export interface LogTarget {
    serial: string;
    pkg: string;
    name: string;
    /** The Network tab is hidden: the app writes no request lines (the phone builds). */
    logsOnly: boolean;
}

/** What the viewer is opened on for a web TV (Samsung, LG): the TV's DevTools port, read from the route. */
export interface CdpLogTarget {
    host: string;
    port: number;
    name: string;
    /** Picks the page among several by URL or title; empty takes the first. */
    match: string;
}

/** The DevTools target from the URL's `host`, `port`, `name` and `match`, or `null` without a usable host and port. */
export function readCdpTarget(query: ParamMap): CdpLogTarget | null {
    const host = query.get('host') ?? '';
    const port = Number(query.get('port'));
    if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
    return {host, port, name: query.get('name') || host, match: query.get('match') ?? ''};
}

/** The target from the URL's `serial`, `pkg` and `name`, or `null` when the device or the app is missing. */
export function readLogTarget(query: ParamMap, data: Data): LogTarget | null {
    const serial = query.get('serial') ?? '';
    const pkg = query.get('pkg') ?? '';
    if (!serial || !pkg) return null;
    return {serial, pkg, name: query.get('name') || pkg, logsOnly: data['logsOnly'] === true};
}
