import {atvAppRows} from './atv-app-rows';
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

    it('gives other brands their bundled artwork', () => {
        expect(rows[2].icon).toBe('assets/brand-icons/netflix.png');
        expect(rows[3].icon).toBe('assets/brand-icons/yes-plus.png');
    });
});
