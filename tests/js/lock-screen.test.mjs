// The brightness the user sets must survive locking and unlocking, also when it
// is set right before locking, on the lock screen or right after unlocking.
// The Shell may keep the extension enabled while locked (metadata.json lists
// 'unlock-dialog') or disable and enable it when another extension goes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, test } from 'node:test';

import Gio from './mocks/gio.mjs';
import { testing as clock } from './mocks/glib.mjs';
import { FakeIdleMonitor } from './mocks/idle-monitor.mjs';
import * as Main from './mocks/main.mjs';
import { FakeSettings } from './fake-settings.mjs';

import BrightnessRestoreExtension from '../../extension/extension.js';

const { brightnessManager: manager, layoutManager, sessionMode } = Main;
const monitor = (name, hardware, limits = {}) => ({
    name,
    physical: [{ vendor: 'V', product: name, serial: 'S1', connector: name, ...limits }],
    hardware,
});
const id = name => `V|${name}|S1`;
const scaleOf = name => manager.scales.find(s => s.name === name);
const close = (actual, expected, message) =>
    assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} != ${expected}`);
const overlayShown = () => layoutManager.uiGroup.get_children().some(actor => actor.visible);

// The displays as switched over D-Bus: 0 is on, 3 is off.
let powerSaveModes = [];
let ext = null;
let settings = null;
let idle = null;

/**
 * Enable the extension, without waiting for anything.
 *
 * @param {object} values - Initial settings.
 * @param {object[]} monitors - Initial monitor layout.
 */
function enable(values, monitors) {
    manager.setMonitors(monitors);
    settings = new FakeSettings(values);
    ext = new BrightnessRestoreExtension();
    ext.testSettings = settings;
    ext.enable();
}

beforeEach(() => {
    clock.clear();
    sessionMode.reset();
    layoutManager.reset();
    Main.quickSettings.reset();
    manager.reset();
    manager.hasUserUpdate = true;
    idle = new FakeIdleMonitor();
    globalThis.backend = { get_core_idle_monitor: () => idle };
    powerSaveModes = [];
    Gio.DBus.session.call = (...args) => powerSaveModes.push(args[4].value[2].value);
});

afterEach(() => {
    if (ext?._settings) ext.disable();
    ext = null;
    delete globalThis.backend;
    delete Gio.DBus.session.call;
});

describe('brightness across locking', () => {
    test('the extension stays enabled on the lock screen', () => {
        const metadata = JSON.parse(readFileSync(new URL('../../extension/metadata.json', import.meta.url)));
        assert.deepEqual([...metadata['session-modes']].sort(), ['unlock-dialog', 'user']);
    });

    test('a change on the lock screen is kept after unlocking', () => {
        enable({ 'monitor-brightness': { [id('A')]: 0.8 } }, [monitor('A', 0.8)]);
        clock.advance(2000);
        sessionMode.setLocked(true);
        scaleOf('A').value = 0.3;
        clock.advance(5000);
        sessionMode.setLocked(false);
        clock.advance(5000);
        close(scaleOf('A').value, 0.3, 'brightness');
        close(settings.values['monitor-brightness'][id('A')], 0.3, 'saved');
    });

    for (const pause of [0, 300, 900]) {
        test(`a change ${pause} ms before the Shell disables the extension is kept`, () => {
            enable({ 'monitor-brightness': { [id('A')]: 0.8 } }, [monitor('A', 0.8)]);
            clock.advance(2000);
            scaleOf('A').value = 0.4;
            clock.advance(pause);
            ext.disable();
            close(settings.values['monitor-brightness'][id('A')], 0.4, 'saved');
            assert.equal(clock.pending(), 0);
            ext.enable();
            clock.advance(5000);
            close(scaleOf('A').value, 0.4, 'brightness');
        });
    }

    test('disabling without a change writes no brightness', () => {
        enable({ 'monitor-brightness': { [id('A')]: 0.8 }, 'last-brightness': 0.8 }, [monitor('A', 0.8)]);
        clock.advance(3000);
        const before = settings.writes.length;
        ext.disable();
        assert.deepEqual(
            settings.writes.slice(before).filter(key => key.endsWith('-brightness')),
            [],
        );
    });
});

describe('brightness changed right after enabling', () => {
    test('a change by the user in the first second is kept', () => {
        enable({ 'monitor-brightness': { [id('A')]: 0.8 } }, [monitor('A', 0.8)]);
        clock.advance(400);
        scaleOf('A').value = 0.3;
        clock.advance(5000);
        close(scaleOf('A').value, 0.3, 'brightness');
        close(settings.values['monitor-brightness'][id('A')], 0.3, 'saved');
    });

    test('a change of the global slider in the first second is kept on every monitor', () => {
        enable({ 'monitor-brightness': { [id('A')]: 0.8, [id('B')]: 0.4 } }, [monitor('A', 0.8), monitor('B', 0.4)]);
        clock.advance(400);
        manager.globalScale.value = 0.5;
        const wanted = [scaleOf('A').value, scaleOf('B').value];
        assert.notEqual(wanted[0], 0.8);
        clock.advance(5000);
        close(scaleOf('A').value, wanted[0], 'A');
        close(scaleOf('B').value, wanted[1], 'B');
    });

    test('monitors the user did not change are still restored', () => {
        enable({ 'monitor-brightness': { [id('A')]: 0.8, [id('B')]: 0.4 } }, [monitor('A', 0.8), monitor('B', 1)]);
        clock.advance(400);
        scaleOf('A').value = 0.3;
        clock.advance(5000);
        close(scaleOf('A').value, 0.3, 'changed by the user');
        close(scaleOf('B').value, 0.4, 'restored');
        close(settings.values['monitor-brightness'][id('B')], 0.4, 'B still saved');
    });

    test('a value set by the system in the first second is not taken for the user\'s', () => {
        enable({ 'monitor-brightness': { [id('A')]: 0.8 } }, [monitor('A', 0.8)]);
        clock.advance(400);
        manager.setHardware('A', 1);
        clock.advance(5000);
        close(scaleOf('A').value, 0.8, 'restored');
        close(settings.values['monitor-brightness'][id('A')], 0.8, 'saved');
    });

    // Between two events the main loop runs what the first one left to do.
    const nextEvent = () => new Promise(resolve => setImmediate(resolve));

    test('a value set by the system before the user changes another monitor is not saved', async () => {
        enable({ 'monitor-brightness': { [id('A')]: 0.8, [id('B')]: 0.4 } }, [monitor('A', 0.8), monitor('B', 0.4)]);
        clock.advance(200);
        manager.setHardware('B', 1);
        await nextEvent();
        clock.advance(200);
        scaleOf('A').value = 0.3;
        await nextEvent();
        clock.advance(5000);
        close(scaleOf('A').value, 0.3, 'changed by the user');
        close(scaleOf('B').value, 0.4, 'restored');
        close(settings.values['monitor-brightness'][id('B')], 0.4, 'B still saved');
    });

    test('a value set by the system together with a new monitor is not saved either', async () => {
        enable({ 'monitor-brightness': { [id('A')]: 0.8, [id('B')]: 0.4 } }, [monitor('A', 0.8)]);
        clock.advance(200);
        manager.setHardware('A', 0.9);
        manager.setMonitors([monitor('A', 0.9), monitor('B', 1)]);
        await nextEvent();
        clock.advance(200);
        manager.setHardware('B', 0.7);
        await nextEvent();
        scaleOf('A').value = 0.3;
        await nextEvent();
        clock.advance(5000);
        close(scaleOf('A').value, 0.3, 'changed by the user');
        close(scaleOf('B').value, 0.4, 'restored');
    });

    test('the saved value of a new monitor is kept when the user changes another one', async () => {
        enable({ 'monitor-brightness': { [id('A')]: 0.8, [id('B')]: 0.4 } }, [monitor('A', 0.8)]);
        clock.advance(200);
        manager.setHardware('A', 0.9);
        manager.setMonitors([monitor('A', 0.9), monitor('B', 1)]);
        await nextEvent();
        clock.advance(200);
        scaleOf('A').value = 0.3;
        await nextEvent();
        clock.advance(5000);
        close(scaleOf('A').value, 0.3, 'changed by the user');
        close(scaleOf('B').value, 0.4, 'restored');
        close(settings.values['monitor-brightness'][id('B')], 0.4, 'B still saved');
    });

    test('a change of one of two equal monitors, connected alone, is kept', () => {
        const twin = { vendor: 'V', product: 'P', serial: 'S9', connector: 'DP-2' };
        enable({ 'monitor-brightness': { 'V|P|S9|@DP-1': 0.7, 'V|P|S9|@DP-2': 0.8 } }, [monitor('Twin', 0.8, twin)]);
        clock.advance(400);
        scaleOf('Twin').value = 0.3;
        clock.advance(5000);
        close(scaleOf('Twin').value, 0.3, 'changed by the user');
        assert.deepEqual(settings.values['monitor-brightness'], { 'V|P|S9|@DP-1': 0.7, 'V|P|S9|@DP-2': 0.3 });
    });

    test('dragging the global slider in the first second is kept on every monitor', async () => {
        enable({ 'monitor-brightness': { [id('A')]: 0.8, [id('B')]: 0.4 } }, [monitor('A', 0.8), monitor('B', 0.4)]);
        clock.advance(200);
        for (const value of [0.7, 0.6, 0.5]) {
            manager.globalScale.value = value;
            await nextEvent();
        }
        clock.advance(5000);
        close(scaleOf('A').value, 0.5, 'A');
        close(scaleOf('B').value, 0.25, 'B');
        close(settings.values['monitor-brightness'][id('B')], 0.25, 'B saved');
    });

    test('a monitor connected in the first second is restored, the user\'s change kept', () => {
        enable({ 'monitor-brightness': { [id('A')]: 0.8, [id('B')]: 0.4 } }, [monitor('A', 0.8)]);
        clock.advance(200);
        scaleOf('A').value = 0.3;
        clock.advance(200);
        manager.setMonitors([monitor('A', 0.3), monitor('B', 1)]);
        clock.advance(5000);
        close(scaleOf('A').value, 0.3, 'changed by the user');
        close(scaleOf('B').value, 0.4, 'restored');
    });

    test('a monitor connected before the user\'s change in the first second is restored', () => {
        enable({ 'monitor-brightness': { [id('A')]: 0.8, [id('B')]: 0.4 } }, [monitor('A', 0.8)]);
        clock.advance(200);
        manager.setMonitors([monitor('B', 1), monitor('A', 0.8)]);
        clock.advance(200);
        scaleOf('A').value = 0.3;
        clock.advance(5000);
        close(scaleOf('A').value, 0.3, 'changed by the user');
        close(scaleOf('B').value, 0.4, 'restored');
        close(settings.values['monitor-brightness'][id('B')], 0.4, 'B still saved');
    });

    test('the last of several changes in the first second is kept, also back to the first value', () => {
        enable({ 'monitor-brightness': { [id('A')]: 0.8 } }, [monitor('A', 1)]);
        clock.advance(200);
        scaleOf('A').value = 0.3;
        clock.advance(200);
        scaleOf('A').value = 1;
        clock.advance(5000);
        close(scaleOf('A').value, 1, 'brightness');
        close(settings.values['monitor-brightness'][id('A')], 1, 'saved');
    });

    test('a change in the first second is kept when the extension is disabled in it', async () => {
        enable({ 'monitor-brightness': { [id('A')]: 0.8 } }, [monitor('A', 0.8)]);
        const shellHandlers = scaleOf('A').handlerCount() - 1;
        clock.advance(400);
        scaleOf('A').value = 0.3;
        ext.disable();
        await nextEvent();
        assert.equal(scaleOf('A').handlerCount(), shellHandlers);
        close(settings.values['monitor-brightness'][id('A')], 0.3, 'saved');
        assert.equal(manager.handlerCount(), 0);
        assert.equal(sessionMode.handlerCount(), 0);
        assert.equal(clock.pending(), 0);
    });

    test('a Shell without the user-update signal still restores', () => {
        manager.hasUserUpdate = false;
        enable({ 'monitor-brightness': { [id('A')]: 0.8 } }, [monitor('A', 1)]);
        clock.advance(5000);
        close(scaleOf('A').value, 0.8, 'restored');
        scaleOf('A').value = 0.3;
        clock.advance(5000);
        close(settings.values['monitor-brightness'][id('A')], 0.3, 'saved');
        ext.disable();
        assert.equal(manager.handlerCount(), 0);
    });

    test('nothing keeps listening after the first second but the running connection', () => {
        manager.setMonitors([monitor('A', 0.8)]);
        const shellHandlers = scaleOf('A').handlerCount();
        enable({ 'monitor-brightness': { [id('A')]: 0.8 } }, [monitor('A', 0.8)]);
        const replaced = scaleOf('A');
        manager.setMonitors([monitor('A', 0.8)]);
        clock.advance(5000);
        assert.equal(manager.handlerCount(), 1);
        assert.equal(replaced.handlerCount(), shellHandlers, 'a scale replaced in the first second');
        assert.equal(scaleOf('A').handlerCount(), shellHandlers + 1);
    });
});

describe('brightness across locking on GNOME 45-48 (D-Bus)', () => {
    let panel;

    /**
     * The settings daemon's brightness of the internal panel, in percent.
     *
     * @param {number} percent - Brightness at the start.
     */
    function connectPanel(percent) {
        const handlers = new Map();
        panel = {
            percent,
            init_async: () => Promise.resolve(),
            get_cached_property: () => ({ get_int32: () => panel.percent }),
            set_cached_property: () => {},
            call(...args) {
                panel.set(args[1].value[2].value);
            },
            connect(_signal, handler) {
                handlers.set(handlers.size + 1, handler);
                return handlers.size;
            },
            disconnect: id => handlers.delete(id),
            set(value) {
                panel.percent = value;
                for (const handler of handlers.values()) handler();
            },
        };
        Gio.DBusProxy.factory = () => panel;
        Main.setBrightnessManager(null);
    }

    const connected = async () => {
        clock.advance(1000);
        await new Promise(resolve => setImmediate(resolve));
        clock.advance(2000);
    };

    afterEach(() => {
        Main.setBrightnessManager(manager);
        delete Gio.DBusProxy.factory;
    });

    test('a change on the lock screen is kept after unlocking', async () => {
        connectPanel(80);
        enable({ 'last-brightness': 0.8 }, []);
        await connected();
        sessionMode.setLocked(true);
        panel.set(30);
        clock.advance(5000);
        sessionMode.setLocked(false);
        clock.advance(5000);
        assert.equal(panel.percent, 30);
        close(settings.values['last-brightness'], 0.3, 'saved');
    });

    test('a change shortly before the Shell disables the extension is kept', async () => {
        connectPanel(80);
        enable({ 'last-brightness': 0.8 }, []);
        await connected();
        panel.set(40);
        clock.advance(300);
        ext.disable();
        close(settings.values['last-brightness'], 0.4, 'saved');
        assert.equal(clock.pending(), 0);
        ext.enable();
        await connected();
        assert.equal(panel.percent, 40);
    });
});

describe('the lock screen', () => {
    test('shows no brightness button, and the button returns after unlocking', () => {
        enable({ 'indicator-style': 'standalone', 'last-brightness': 0.8 }, [monitor('A', 0.8)]);
        clock.advance(2000);
        const button = ext._ui;
        assert.equal(button.visible, true);
        button.menu.open();
        sessionMode.setLocked(true);
        assert.equal(button.visible, false);
        assert.equal(button.menu.isOpen, false);
        manager.setMonitors([monitor('A', 0.8), monitor('B', 0.8)]);
        clock.advance(2000);
        assert.equal(button.visible, false, 'after a monitor is connected');
        sessionMode.setLocked(false);
        assert.equal(button.visible, true);
    });

    test('a button created while locked stays hidden until unlocking', () => {
        sessionMode.setLocked(true);
        enable({ 'indicator-style': 'standalone', 'last-brightness': 0.8 }, [monitor('A', 0.8)]);
        clock.advance(2000);
        assert.equal(ext._ui.visible, false);
        sessionMode.setLocked(false);
        assert.equal(ext._ui.visible, true);
    });

    test('a removed button stops following the session mode', () => {
        enable({ 'indicator-style': 'standalone', 'last-brightness': 0.8 }, [monitor('A', 0.8)]);
        clock.advance(2000);
        ext.disable();
        assert.equal(sessionMode.handlerCount(), 0);
        sessionMode.setLocked(true);
    });

    const blanking = {
        'last-brightness': 0.8,
        'idle-timeout-enabled': true,
        'idle-timeout-seconds': 60,
        'idle-timeout-action': 'overlay',
    };

    test('is never covered by the idle timeout', () => {
        enable(blanking, [monitor('A', 0.8)]);
        clock.advance(2000);
        sessionMode.setLocked(true);
        idle.wait(300_000);
        assert.equal(overlayShown(), false);
        assert.equal(idle.watchCount(), 0);
        idle.activity();
        sessionMode.setLocked(false);
        idle.wait(61_000);
        assert.equal(overlayShown(), true, 'works again after unlocking');
    });

    test('is never covered when the extension is enabled while locked', () => {
        sessionMode.setLocked(true);
        enable(blanking, [monitor('A', 0.8)]);
        idle.wait(300_000);
        assert.equal(overlayShown(), false);
        idle.activity();
        sessionMode.setLocked(false);
        idle.wait(61_000);
        assert.equal(overlayShown(), true, 'works after unlocking');
    });

    test('is uncovered when the screen was blank at locking', () => {
        enable(blanking, [monitor('A', 0.8)]);
        idle.wait(61_000);
        assert.equal(overlayShown(), true);
        sessionMode.setLocked(true);
        assert.equal(overlayShown(), false);
    });

    test('other session mode updates keep a blank screen', () => {
        enable(blanking, [monitor('A', 0.8)]);
        idle.wait(61_000);
        sessionMode.setLocked(false);
        assert.equal(overlayShown(), true);
    });

    test('is not covered by the test button', () => {
        enable({ 'last-brightness': 0.8, 'screen-test-action': 'overlay' }, [monitor('A', 0.8)]);
        clock.advance(2000);
        sessionMode.setLocked(true);
        settings.set_int('screen-test-sequence', 1);
        assert.equal(overlayShown(), false);
    });
});

describe('switching the displays off', () => {
    test('input after the idle timeout switches them on again', () => {
        enable(
            { 'idle-timeout-enabled': true, 'idle-timeout-seconds': 60, 'idle-timeout-action': 'dbus' },
            [monitor('A', 0.8)],
        );
        idle.wait(61_000);
        assert.deepEqual(powerSaveModes, [3]);
        idle.activity();
        assert.deepEqual(powerSaveModes, [3, 0]);
    });

    test('locking switches them on again', () => {
        enable({ 'screen-test-action': 'dbus' }, [monitor('A', 0.8)]);
        clock.advance(2000);
        settings.set_int('screen-test-sequence', 1);
        assert.deepEqual(powerSaveModes, [3]);
        sessionMode.setLocked(true);
        assert.deepEqual(powerSaveModes, [3, 0]);
    });

    test('an idle timeout during a screen test does not leave them off', () => {
        enable(
            {
                'idle-timeout-enabled': true,
                'idle-timeout-seconds': 60,
                'idle-timeout-action': 'overlay',
                'screen-test-action': 'dbus',
            },
            [monitor('A', 0.8)],
        );
        clock.advance(2000);
        settings.set_int('screen-test-sequence', 1);
        idle.wait(61_000);
        idle.activity();
        assert.equal(powerSaveModes.at(-1), 0, 'displays on');
        assert.equal(overlayShown(), false);
    });
});
