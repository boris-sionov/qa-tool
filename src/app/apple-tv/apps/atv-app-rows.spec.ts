import {ATV_LOG_VIEWS, atvAppRows, atvProcessName} from './atv-app-rows';
import {AtvApp} from '../apple-tv.service';

describe('atvAppRows', () => {
    const app = (bundleId: string, name: string): AtvApp => ({bundleId, name, version: '1', build: '1', path: `file:///${bundleId}/`});
    const rows = atvAppRows([
        app('com.netflix.Netflix', 'Netflix'),
        app('tv.freetv.ios.uat', 'UAT FreeTV'),
        app('il.co.yes.bttf', 'yes'),
        app('tv.freetv.ios', 'FreeTV'),
    ]);

    it('puts FreeTV builds first, then the rest by name', () => {
        expect(rows.map(r => r.bundleId)).toEqual(['tv.freetv.ios', 'tv.freetv.ios.uat', 'com.netflix.Netflix', 'il.co.yes.bttf']);
    });

    it('gives FreeTV prod the store icon and UAT the UAT icon', () => {
        expect(rows[0].icon).toBe('assets/android-tv-icons/freetv-atv-store-icon.png');
        expect(rows[1].icon).toBe('assets/android-tv-icons/freetv-atv-uat-icon.png');
    });

    it('names the process from the bundle folder, the same for both FreeTV builds', () => {
        const at = (path: string) => atvProcessName({bundleId: 'x', name: 'x', version: '1', build: '1', path});
        expect(at('file:///private/var/containers/Bundle/Application/BF45/FreeTV.app/')).toBe('FreeTV');
        expect(at('file:///private/var/containers/Bundle/Application/8C8F/FreeTV.app/')).toBe('FreeTV');
        expect(at('file:///private/var/containers/Bundle/Application/7F59/Hopper.app/')).toBe('Hopper');
        expect(at('file:///x/Some%20App.app')).toBe('Some App');
    });

    it('offers Everything first, then the network, then only the per-request summaries', () => {
        expect(ATV_LOG_VIEWS.map(v => v.label.split(' ')[0])).toEqual(['Everything', 'Network', 'Requests']);
        expect(ATV_LOG_VIEWS[0].topics).toEqual([]);
        // a start ending in `:` takes the whole subsystem, which `com.apple.network` would also do to `networkextension`
        expect(ATV_LOG_VIEWS[1].topics).toEqual(['com.apple.cfnetwork:', 'com.apple.network:']);
        expect(ATV_LOG_VIEWS[2].topics).toEqual(['com.apple.cfnetwork:summary']);
        expect(ATV_LOG_VIEWS.flatMap(v => v.topics).every(t => t === t.toLowerCase())).toBeTrue();
    });

    it('gives other brands their bundled artwork', () => {
        expect(rows[2].icon).toBe('assets/brand-icons/netflix.png');
        expect(rows[3].icon).toBe('assets/brand-icons/yes-plus.png');
    });
});
