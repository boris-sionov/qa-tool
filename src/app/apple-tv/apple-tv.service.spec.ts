import {atvLabel} from './apple-tv.service';

describe('atvLabel', () => {
    it('shows the model and tvOS, and only the model while the TV is not reachable', () => {
        expect(atvLabel({udid: 'u', name: 'gen4', model: 'Apple TV 4K (4th generation)', osVersion: '27.3', connected: true})).toBe('Apple TV 4K (4th generation) · tvOS 27.3');
        expect(atvLabel({udid: 'u', name: 'gen4', model: 'Apple TV', osVersion: '', connected: false})).toBe('Apple TV');
    });
});
