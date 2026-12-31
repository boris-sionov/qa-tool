import {listWithout, mergeApps} from './merge-apps';

describe('mergeApps', () => {
    const devkit = [{Id: 'debug-FreeTV UAT', AppName: 'FreeTV UAT', URL: 'https://x/index.html'}];
    const tv = (appId: string, name: string, httpIcon?: string) => ({appId, name, url: 'u', httpIcon});

    it('lists each app once, developer installs first', () => {
        const rows = mergeApps(devkit, [
            tv('3', 'YouTube', 'data:image/png;base64,iconDownloadhttps://i/y.png'),
            tv('1', 'Netflix'),
            tv('debug-FreeTV UAT', 'FreeTV UAT'),
            tv('debug-removed', 'Removed'),
        ]);
        expect(rows.map(r => r.Id)).toEqual(['debug-FreeTV UAT', '1', '3']);
        expect(rows[2].IconURL).toBe('https://i/y.png');
        expect(rows[0].tv).toBeUndefined();
    });

    it('keeps the TV copy of developer installs without DevKit', () => {
        expect(mergeApps([], [tv('debug-UAT', 'UAT')], false).map(r => r.Id)).toEqual(['debug-UAT']);
    });

    it('is the DevKit list alone without MQTT', () => {
        expect(mergeApps(devkit, [])).toEqual(devkit);
    });
});

describe('listWithout', () => {
    const app = (appId: string) => ({appId, name: appId, url: 'u'});

    it('waits for the app to leave the list, and ignores an empty read', async () => {
        const reads = [[app('1'), app('2')], [], [app('2')]];
        expect(await listWithout('1', async () => reads.shift()!, 3, 0)).toEqual([app('2')]);
    });

    it('gives up when the app stays', async () => {
        expect(await listWithout('1', async () => [app('1')], 2, 0)).toBeNull();
    });
});
