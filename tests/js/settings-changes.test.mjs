// Settings act on new values only. `dconf update` (run by package upgrades)
// notifies every key of every schema in running sessions without changing a
// value; that must not blank the screen, rebuild the indicator or touch the
// brightness. The Preferences test button must still blank the screen.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { testing as timers } from './mocks/glib.mjs';
import Gio from './mocks/gio.mjs';
import { FakeIdleMonitor } from './mocks/idle-monitor.mjs';
import * as Main from './mocks/main.mjs';
import { FakeSettings } from './fake-settings.mjs';

import BrightnessRestoreExtension from '../../extension/extension.js';

const { layoutManager } = Main;
const manager = Main.brightnessManager;
const BENQ = { name: 'BenQ', physical: [{ vendor: 'BNQ', product: 'P', serial: 'S', connector: 'DP-2' }], hardware: 0.5 };
let current = null;
let powerSaveCalls = [];
let idle = null;

/**
 * Enable the extension with one monitor at 50%.
 *
 * @param {object} values - Initial settings.
 * @returns {{ext: object, settings: FakeSettings}} Running extension.
 */
function start(values = {}) {
    timers.clear();
    layoutManager.reset();
    Main.quickSettings.reset();
    manager.reset();
    manager.setMonitors([BENQ]);
    powerSaveCalls = [];
    Gio.DBus.session.call = (...args) => powerSaveCalls.push(args);
    idle = new FakeIdleMonitor();
    globalThis.backend = { get_core_idle_monitor: () => idle };
    const settings = new FakeSettings({ 'last-brightness': 0.5, ...values });
    const ext = new BrightnessRestoreExtension();
    ext.testSettings = settings;
    ext.enable();
    timers.runOnce();
    current = ext;
    return { ext, settings };
}

const overlayShown = () => layoutManager.uiGroup.get_children().some(actor => actor.visible);

afterEach(() => {
    if (current?._settings) current.disable();
    current = null;
    delete Gio.DBus.session.call;
    delete globalThis.backend;
});

test('a dconf update does not blank the screen with the overlay', () => {
    const { settings } = start({ 'screen-test-action': 'overlay' });
    settings.notifyAll();
    assert.equal(overlayShown(), false);
    assert.equal(layoutManager.uiGroup.get_children().length, 0);
});

test('a dconf update does not switch the displays off', () => {
    const { settings } = start({ 'screen-test-action': 'dbus' });
    settings.notifyAll();
    assert.equal(powerSaveCalls.length, 0);
});

test('a dconf update keeps the indicator and writes no setting', () => {
    const { ext, settings } = start({ 'indicator-style': 'standalone' });
    const ui = ext._ui;
    const writes = settings.writes.length;
    settings.notifyAll();
    timers.runOnce();
    assert.ok(ext._ui === ui);
    assert.equal(ui.destroyed, undefined);
    assert.equal(settings.writes.length, writes);
});

test('a dconf update does not undo a brightness change that is not saved yet', () => {
    const { settings } = start();
    const scale = manager.scales[0];
    scale.value = 0.8;
    settings.notifyAll();
    assert.equal(scale.value, 0.8);
    timers.runOnce();
    assert.equal(settings.values['last-brightness'], 0.8);
});

test('the Preferences test button blanks the screen, every time', () => {
    const { settings } = start({ 'screen-test-action': 'overlay' });
    for (let press = 1; press <= 2; press++) {
        settings.set_int('screen-test-sequence', settings.get_int('screen-test-sequence') + 1);
        assert.equal(overlayShown(), true, `press ${press}`);
        idle.wait(1000);
        idle.activity();
        assert.equal(overlayShown(), false, `wake ${press}`);
    }
});

test('the test button still works after a dconf update', () => {
    const { settings } = start({ 'screen-test-action': 'dbus' });
    settings.notifyAll();
    settings.set_int('screen-test-sequence', 1);
    assert.equal(powerSaveCalls.length, 1);
});

test('a changed value is still applied after a dconf update', () => {
    const { ext, settings } = start({ 'indicator-style': 'quick-settings' });
    const ui = ext._ui;
    settings.notifyAll();
    settings.set_string('indicator-style', 'standalone');
    assert.ok(ext._ui !== ui);
    settings.set_double('last-brightness', 0.2);
    assert.equal(manager.globalScale.value, 0.2);
});
