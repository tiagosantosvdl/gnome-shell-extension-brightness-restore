// Quick Settings placement: 'left' is first in the icon area; 'right' (the
// default, also for the former 'default' value) is directly before GNOME's
// system (battery) indicator, or last without it.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { testing as timers } from './mocks/glib.mjs';
import * as Main from './mocks/main.mjs';
import { FakeSettings } from './fake-settings.mjs';

import BrightnessRestoreExtension from '../../extension/extension.js';

const { quickSettings } = Main;
const GNOME_ORDER = ['camera', 'brightness', 'network', 'volume'];
let current = null;

/**
 * Enable the extension in Quick Settings style with a valid brightness.
 *
 * @param {object} values - Initial settings.
 * @param {object} options - Quick Settings mock options.
 * @returns {{ext: object, settings: FakeSettings}} Running extension.
 */
function start(values, options = {}) {
    timers.clear();
    quickSettings.reset(options);
    Main.brightnessManager.reset();
    Main.brightnessManager.setMonitors([
        { name: 'BenQ', physical: [{ vendor: 'BNQ', product: 'P', serial: 'S', connector: 'DP-2' }], hardware: 0.5 },
    ]);
    const settings = new FakeSettings({ 'indicator-style': 'quick-settings', ...values });
    const ext = new BrightnessRestoreExtension();
    ext.testSettings = settings;
    ext.enable();
    timers.runOnce();
    current = ext;
    return { ext, settings };
}

afterEach(() => {
    if (current?._settings) current.disable();
    current = null;
});

test('right is the schema default and sits directly before the battery', () => {
    const { settings } = start({});
    assert.equal(settings.values['indicator-position'], 'right');
    assert.deepEqual(quickSettings.order(), [...GNOME_ORDER, 'extension', 'system']);
});

test('the former default value and unknown values mean right', () => {
    for (const value of ['default', 'center', '']) {
        start({ 'indicator-position': value });
        assert.deepEqual(quickSettings.order(), [...GNOME_ORDER, 'extension', 'system'], value);
        current.disable();
    }
});

test('left is first in the icon area', () => {
    start({ 'indicator-position': 'left' });
    assert.deepEqual(quickSettings.order(), ['extension', ...GNOME_ORDER, 'system']);
});

test('changing the setting moves the indicator', () => {
    const { settings } = start({ 'indicator-position': 'left' });
    settings.set_string('indicator-position', 'right');
    assert.deepEqual(quickSettings.order(), [...GNOME_ORDER, 'extension', 'system']);
    settings.set_string('indicator-position', 'left');
    assert.deepEqual(quickSettings.order(), ['extension', ...GNOME_ORDER, 'system']);
});

test('without a system indicator, right is last', () => {
    start({}, { withSystem: false });
    assert.deepEqual(quickSettings.order(), [...GNOME_ORDER, 'extension']);
});

test('an indicator already in place is not moved again on relayout', () => {
    const { ext } = start({});
    const moves = quickSettings._indicators.moves;
    ext._ui.ensurePosition();
    ext._ui.ensurePosition();
    assert.equal(quickSettings._indicators.moves, moves);
});

test('disable removes the indicator', () => {
    const { ext } = start({});
    ext.disable();
    assert.deepEqual(quickSettings.order(), [...GNOME_ORDER, 'system']);
});
