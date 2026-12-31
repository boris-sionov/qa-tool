import {VIDAA_PORT, VidaaStateService} from './vidaa-state.service';

describe('VidaaStateService', () => {
    const KEYS = ['devices', 'mqtt-cert', 'mqtt-key', 'mqtt-host', 'mqtt-mac'].map(k => `smart-tv-qa-vidaa-${k}`);
    let saved: (string | null)[];
    // The specs run inside the app's own window, so the real saved TVs are put back afterwards.
    beforeEach(() => {
        saved = KEYS.map(k => localStorage.getItem(k));
        KEYS.forEach(k => localStorage.removeItem(k));
    });
    afterEach(() => KEYS.forEach((k, i) => saved[i] === null ? localStorage.removeItem(k) : localStorage.setItem(k, saved[i]!)));

    it('moves the TV of the old MQTT card into the list', () => {
        localStorage.setItem('smart-tv-qa-vidaa-mqtt-host', '192.168.1.5');
        localStorage.setItem('smart-tv-qa-vidaa-mqtt-mac', 'AA:BB:CC:DD:EE:FF');
        expect(new VidaaStateService().getSavedDevices())
            .toEqual([{name: 'Hisense TV', ip: '192.168.1.5', port: VIDAA_PORT, mac: 'AA:BB:CC:DD:EE:FF'}]);
    });

    it('keeps a picked TV picked through an address change', () => {
        const state = new VidaaStateService();
        const tv = {name: 'Lab', ip: '192.168.1.5', port: VIDAA_PORT, mac: 'AA'};
        state.saveDevice(tv);
        state.select(tv);
        state.replaceDevice(tv, {...tv, ip: '192.168.1.6'});
        expect(state.getSavedDevices().map(d => d.ip)).toEqual(['192.168.1.6']);
        expect(state.selected$.value?.ip).toBe('192.168.1.6');
    });

    it('has MQTT settings only with both certificate files', () => {
        const state = new VidaaStateService();
        expect(state.mqttSettings({ip: '1.2.3.4', mac: 'AA'})).toBeNull();
        state.setCertificate('/c.pem', '/k.pem');
        expect(state.mqttSettings({ip: '1.2.3.4', mac: 'AA'}))
            .toEqual({target: {host: '1.2.3.4', certPath: '/c.pem', keyPath: '/k.pem'}, mac: 'AA'});
    });
});
