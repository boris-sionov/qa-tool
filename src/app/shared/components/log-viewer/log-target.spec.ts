import {convertToParamMap} from '@angular/router';
import {readCdpTarget, readLogTarget} from './log-target';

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

describe('readCdpTarget', () => {
    it('reads host, port, name and match', () => {
        const q = convertToParamMap({host: '192.168.1.5', port: '9998', name: 'FreeTV', match: 'tv.freetv'});
        expect(readCdpTarget(q)).toEqual({host: '192.168.1.5', port: 9998, name: 'FreeTV', match: 'tv.freetv'});
    });

    it('name falls back to the host and match to empty', () => {
        expect(readCdpTarget(convertToParamMap({host: '10.0.0.2', port: '9998'}))).toEqual({host: '10.0.0.2', port: 9998, name: '10.0.0.2', match: ''});
    });

    it('returns null without a host or with a bad port', () => {
        expect(readCdpTarget(convertToParamMap({port: '9998'}))).toBeNull();
        expect(readCdpTarget(convertToParamMap({host: 'h'}))).toBeNull();
        expect(readCdpTarget(convertToParamMap({host: 'h', port: 'x'}))).toBeNull();
        expect(readCdpTarget(convertToParamMap({host: 'h', port: '70000'}))).toBeNull();
    });
});
