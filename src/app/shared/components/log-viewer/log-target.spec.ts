import {convertToParamMap} from '@angular/router';
import {readLogTarget} from './log-target';

describe('readLogTarget', () => {
    it('reads serial, pkg and name', () => {
        const q = convertToParamMap({serial: 'R5CX', pkg: 'tv.freetv.mobile.android', name: 'FreeTV'});
        expect(readLogTarget(q, {})).toEqual({serial: 'R5CX', pkg: 'tv.freetv.mobile.android', name: 'FreeTV', logsOnly: false});
    });

    it('name falls back to the package id', () => {
        const q = convertToParamMap({serial: 'R5CX', pkg: 'tv.freetv.mobile.android'});
        expect(readLogTarget(q, {})?.name).toBe('tv.freetv.mobile.android');
    });

    it('returns null without a serial', () => {
        expect(readLogTarget(convertToParamMap({pkg: 'a.b'}), {})).toBeNull();
    });

    it('returns null without a pkg', () => {
        expect(readLogTarget(convertToParamMap({serial: 'R5CX'}), {})).toBeNull();
    });

    it('logsOnly comes from route data', () => {
        const q = convertToParamMap({serial: 'R5CX', pkg: 'a.b'});
        expect(readLogTarget(q, {logsOnly: true})?.logsOnly).toBeTrue();
        expect(readLogTarget(q, {})?.logsOnly).toBeFalse();
    });
});
