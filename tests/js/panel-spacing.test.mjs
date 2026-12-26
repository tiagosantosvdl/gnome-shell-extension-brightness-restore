// Shared item spacing with Dash to Panel: while it is active with a status item
// spacing set, the icon and percentage get that margin on each side, no
// padding, and their box no spacing; otherwise the extension's own styles apply.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { testing as timers } from './mocks/glib.mjs';
import { dashToPanelSettings } from './mocks/gio.mjs';
import * as Main from './mocks/main.mjs';
import { FakeSettings } from './fake-settings.mjs';

import BrightnessRestoreExtension from '../../extension/extension.js';

const DTP = 'dash-to-panel@tiagosantosvdl.github.io';
const dtpDir = { get_child: () => ({ query_exists: () => true, get_path: () => '/dtp/schemas' }) };
let current = null;

function setDashToPanel(state) {
    Main.extensionManager.set(DTP, state === undefined ? undefined : { state, dir: dtpDir });
}

function start(values = {}) {
    timers.clear();
    Main.quickSettings.reset();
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
    return ext;
}

afterEach(() => {
    if (current?._settings) current.disable();
    current = null;
    setDashToPanel(undefined);
    dashToPanelSettings.reset();
});

const styles = ui => [ui._icon.style, ui._label.style];

test('quick settings: icon and percentage sit directly in the marked indicator', () => {
    const ui = start()._ui;
    const children = ui._indicator.get_children();
    assert.equal(children.length, 2);
    assert.ok(children[0] === ui._icon);
    assert.ok(children[1] === ui._label);
    assert.ok(ui._indicator.has_style_class_name('dtp-spacing-managed'));
});

test('own styles without Dash to Panel, when it is disabled, or at theme default', () => {
    dashToPanelSettings.values['status-icon-padding'] = 4;
    const ui = start()._ui;
    assert.deepEqual(styles(ui), [null, null], 'not installed');

    setDashToPanel(2);
    assert.deepEqual(styles(ui), [null, null], 'disabled');

    dashToPanelSettings.values['status-icon-padding'] = -1;
    setDashToPanel(1);
    assert.deepEqual(styles(ui), [null, null], 'theme default');
});

test('follows the Dash to Panel spacing while it is active, and live changes', () => {
    setDashToPanel(1);
    dashToPanelSettings.set('status-icon-padding', 4);
    const ui = start()._ui;
    assert.deepEqual(styles(ui), ['padding: 0; margin: 0 2px 0 4px;', 'padding: 0; margin: 0 4px 0 2px;']);
    assert.equal(ui._indicator.style, 'spacing: 0;');

    dashToPanelSettings.set('status-icon-padding', 2);
    assert.deepEqual(styles(ui), ['padding: 0; margin: 0 1px 0 2px;', 'padding: 0; margin: 0 2px 0 1px;']);

    dashToPanelSettings.set('status-icon-padding', -1);
    assert.deepEqual(styles(ui), [null, null]);
    assert.equal(ui._indicator.style, null);

    dashToPanelSettings.set('status-icon-padding', 4);
    setDashToPanel(2);
    assert.deepEqual(styles(ui), [null, null], 'Dash to Panel disabled');
    setDashToPanel(1);
    assert.equal(ui._label.style, 'padding: 0; margin: 0 4px 0 2px;', 'enabled again');
});

test('Dash to Panel enabled after the extension is picked up', () => {
    dashToPanelSettings.values['status-icon-padding'] = 3;
    const ui = start()._ui;
    assert.equal(ui._label.style, null);
    setDashToPanel(1);
    assert.equal(ui._label.style, 'padding: 0; margin: 0 3px 0 2px;');
});

test('standalone: the content box is marked and spaced, the button is left to Dash to Panel', () => {
    setDashToPanel(1);
    dashToPanelSettings.set('status-icon-padding', 4);
    const ui = start({ 'indicator-style': 'standalone' })._ui;
    assert.ok(ui._box.has_style_class_name('dtp-spacing-managed'));
    assert.ok(!ui.has_style_class_name('dtp-spacing-managed'));
    assert.deepEqual(styles(ui), ['padding: 0; margin: 0 2px 0 4px;', 'padding: 0; margin: 0 4px 0 2px;']);
    assert.equal(ui._box.style, 'spacing: 0;');
});

test('disable stops following Dash to Panel', () => {
    setDashToPanel(1);
    const ext = start();
    const before = Main.extensionManager.handlerCount();
    ext.disable();
    assert.equal(Main.extensionManager.handlerCount(), before - 1);
    assert.equal(dashToPanelSettings.handlerCount(), 0);
});
