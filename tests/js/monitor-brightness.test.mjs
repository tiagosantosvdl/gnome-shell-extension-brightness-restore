// Per-monitor brightness memory. Run with:
//   node --import ./tests/js/register.mjs --test tests/js/
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

import GLib, { testing as timers } from './mocks/glib.mjs';
import Gio from './mocks/gio.mjs';
import * as Main from './mocks/main.mjs';
import { FakeSettings } from './fake-settings.mjs';

const manager = Main.brightnessManager;
const { setBrightnessManager } = Main;

import BrightnessRestoreExtension from '../../extension/extension.js';
import {
    mergeSaved,
    monitorIdentity,
    planRestore,
    sanitizeSaved,
} from '../../extension/library/monitor-brightness.js';

const BENQ_ID = 'BNQ|BenQ RD280U|B9R0010401Q';
const LAPTOP_ID = 'CSW|MNE007ZA3-2|@eDP-1';
const BENQ_PHYSICAL = { vendor: 'BNQ', product: 'BenQ RD280U', serial: 'B9R0010401Q', connector: 'DP-2' };
const LAPTOP_PHYSICAL = { vendor: 'CSW', product: 'MNE007ZA3-2', serial: '0x00000000', connector: 'eDP-1' };
const benq = hardware => ({ name: 'BenQ RD280U', physical: [BENQ_PHYSICAL], hardware });
const laptop = hardware => ({ name: 'Built-in display', physical: [LAPTOP_PHYSICAL], hardware });

const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} != ${expected}`);
const scaleOf = name => manager.scales.find(s => s.name === name);
const saved = settings => settings.values['monitor-brightness'];

let current = null;

/**
 * Enable the extension against the given settings and monitors and let the
 * startup connection and debounced saves run.
 *
 * @param {object} values - Initial settings.
 * @param {object[]} monitors - Initial monitor layout.
 * @param {object} options - FakeSettings options.
 * @returns {{ext: object, settings: FakeSettings}} Running extension.
 */
function start(values, monitors, options = {}) {
    timers.clear();
    manager.reset();
    manager.setMonitors(monitors);
    const settings = new FakeSettings(values, options);
    const ext = new BrightnessRestoreExtension();
    ext.testSettings = settings;
    ext.enable();
    timers.runOnce();
    settings.deliver();
    timers.runOnce();
    current = ext;
    return { ext, settings };
}

afterEach(() => {
    if (current?._settings) current.disable();
    current = null;
    setBrightnessManager(manager);
});

describe('monitor identity', () => {
    test('a monitor keeps its identity on another connector', () => {
        assert.equal(monitorIdentity(BENQ_PHYSICAL), BENQ_ID);
        assert.equal(monitorIdentity({ ...BENQ_PHYSICAL, connector: 'HDMI-1' }), BENQ_ID);
    });

    test('monitors without a usable serial are told apart by connector', () => {
        assert.equal(monitorIdentity(LAPTOP_PHYSICAL), LAPTOP_ID);
        for (const serial of ['', '0', '0x0', 'Unknown', undefined]) {
            assert.equal(monitorIdentity({ ...LAPTOP_PHYSICAL, serial }), LAPTOP_ID);
        }
        assert.notEqual(
            monitorIdentity({ ...LAPTOP_PHYSICAL, connector: 'DP-1' }),
            monitorIdentity({ ...LAPTOP_PHYSICAL, connector: 'DP-3' }),
        );
    });
});

describe('restore planning and merging', () => {
    test('saved values win and unknown monitors get the fallback', () => {
        const plan = planRestore(
            [
                { ids: ['a'], value: 1 },
                { ids: ['b'], value: 1 },
            ],
            { a: 0.3 },
            0.6,
        );
        assert.deepEqual(plan, [
            { index: 0, target: 0.3, apply: true },
            { index: 1, target: 0.6, apply: true },
        ]);
    });

    test('nothing is applied without a saved value or valid fallback', () => {
        assert.deepEqual(planRestore([{ ids: ['a'], value: 1 }], {}, -1), []);
    });

    test('unavailable readings and unidentified monitors are never written', () => {
        for (const value of [-1, NaN, Infinity, 1.5]) {
            assert.deepEqual(planRestore([{ ids: ['a'], value }], { a: 0.3 }, 0.5), []);
        }
        assert.deepEqual(planRestore([{ ids: [], value: 0.5 }], {}, 0.5), []);
        assert.equal(mergeSaved({}, [{ ids: ['a'], value: -1 }]), null);
        assert.equal(mergeSaved({}, [{ ids: ['a'], value: NaN }]), null);
    });

    test('zero is a valid brightness', () => {
        assert.deepEqual(planRestore([{ ids: ['a'], value: 0.5 }], { a: 0 }, 0.9), [
            { index: 0, target: 0, apply: true },
        ]);
        assert.deepEqual(mergeSaved({}, [{ ids: ['a'], value: 0 }]), { a: 0 });
    });

    test('mirrored monitors use the first saved value and store under every identity', () => {
        assert.deepEqual(planRestore([{ ids: ['a', 'b'], value: 1 }], { b: 0.4 }, 0.9), [
            { index: 0, target: 0.4, apply: true },
        ]);
        assert.deepEqual(mergeSaved({ b: 0.4 }, [{ ids: ['a', 'b'], value: 0.7 }]), { a: 0.7, b: 0.7 });
    });

    test('unchanged values cause no write; invalid stored values are dropped', () => {
        assert.equal(mergeSaved({ a: 0.5 }, [{ ids: ['a'], value: 0.505 }]), null);
        assert.deepEqual(sanitizeSaved({ a: 0.5, b: -1, c: 2, d: NaN }), { a: 0.5 });
    });
});

describe('extension on GNOME 49+', () => {
    test('first run sets a new monitor to the last used brightness and remembers it', () => {
        const { settings } = start({ 'last-brightness': 0.4 }, [benq(1)]);
        close(scaleOf('BenQ RD280U').value, 0.4, 'BenQ');
        assert.deepEqual(saved(settings), { [BENQ_ID]: 0.4 });
        assert.deepEqual(settings.values['active-monitors'], [['BenQ RD280U', [BENQ_ID]]]);
    });

    test('a new monitor already at the last used brightness is still remembered', () => {
        const { settings } = start({ 'last-brightness': 0.4 }, [benq(0.4)]);
        assert.deepEqual(saved(settings), { [BENQ_ID]: 0.4 });
    });

    test('without any saved brightness a new monitor keeps its value and is remembered', () => {
        const { settings } = start({}, [benq(0.65)]);
        close(scaleOf('BenQ RD280U').value, 0.65, 'BenQ');
        assert.deepEqual(saved(settings), { [BENQ_ID]: 0.65 });
    });

    test('startup restores the saved value of each monitor', () => {
        start({ 'last-brightness': 0.5, 'monitor-brightness': { [BENQ_ID]: 0.3, [LAPTOP_ID]: 0.7 } }, [
            benq(1),
            laptop(0.2),
        ]);
        close(scaleOf('BenQ RD280U').value, 0.3, 'BenQ');
        close(scaleOf('Built-in display').value, 0.7, 'laptop');
    });

    test('hotplug restores each monitor without touching the others', () => {
        const { settings } = start(
            { 'last-brightness': 0.3, 'monitor-brightness': { [BENQ_ID]: 0.3, [LAPTOP_ID]: 0.6 } },
            [benq(1)],
        );
        close(scaleOf('BenQ RD280U').value, 0.3, 'BenQ at login');

        manager.setMonitors([laptop(0.9)]); // undock
        close(scaleOf('Built-in display').value, 0.6, 'laptop after undock');

        manager.setMonitors([benq(1), laptop(0.9)]); // dock with lid open
        close(scaleOf('BenQ RD280U').value, 0.3, 'BenQ after dock');
        close(scaleOf('Built-in display').value, 0.6, 'laptop after dock');

        timers.runOnce();
        assert.deepEqual(saved(settings), { [BENQ_ID]: 0.3, [LAPTOP_ID]: 0.6 });
        assert.deepEqual(settings.values['active-monitors'], [
            ['BenQ RD280U', [BENQ_ID]],
            ['Built-in display', [LAPTOP_ID]],
        ]);
    });

    test('a change just before hotplug is saved and becomes the last used brightness', () => {
        const { settings } = start({ 'last-brightness': 0.3, 'monitor-brightness': { [BENQ_ID]: 0.3 } }, [benq(1)]);

        scaleOf('BenQ RD280U').value = 0.7; // user, debounce still pending
        manager.setMonitors([laptop(0.9)]); // undock within the debounce

        assert.equal(saved(settings)[BENQ_ID], 0.7);
        close(scaleOf('Built-in display').value, 0.7, 'new laptop gets the last used brightness');
        timers.runOnce();
        assert.deepEqual(saved(settings), { [BENQ_ID]: 0.7, [LAPTOP_ID]: 0.7 });
        close(settings.values['last-brightness'], 0.7, 'last-brightness');
    });

    test('without restore, monitors keep their brightness and it is recorded', () => {
        const { settings } = start(
            { 'restore-on-startup': false, 'last-brightness': 0.3, 'monitor-brightness': { [BENQ_ID]: 0.3 } },
            [benq(0.8)],
        );
        close(scaleOf('BenQ RD280U').value, 0.8, 'BenQ');
        manager.setMonitors([benq(0.8), laptop(0.5)]);
        close(scaleOf('Built-in display').value, 0.5, 'laptop');
        timers.runOnce();
        assert.deepEqual(saved(settings), { [BENQ_ID]: 0.8, [LAPTOP_ID]: 0.5 });
    });

    test('preferences set one monitor through monitor-brightness', () => {
        const { settings } = start({ 'monitor-brightness': { [BENQ_ID]: 0.8, [LAPTOP_ID]: 0.4 } }, [
            benq(0.8),
            laptop(0.4),
        ]);
        settings.set_value('monitor-brightness', new GLib.Variant('a{sd}', { [BENQ_ID]: 0.5, [LAPTOP_ID]: 0.4 }));
        close(scaleOf('BenQ RD280U').value, 0.5, 'BenQ');
        close(scaleOf('Built-in display').value, 0.4, 'laptop');
    });

    test('the synchronized slider keeps the relative brightness', () => {
        const { settings } = start({ 'monitor-brightness': { [BENQ_ID]: 0.8, [LAPTOP_ID]: 0.4 } }, [
            benq(0.8),
            laptop(0.4),
        ]);
        settings.set_double('last-brightness', 0.5);
        close(scaleOf('BenQ RD280U').value, 0.5, 'BenQ');
        close(scaleOf('Built-in display').value, 0.25, 'laptop');
        timers.runOnce();
        assert.deepEqual(saved(settings), { [BENQ_ID]: 0.5, [LAPTOP_ID]: 0.25 });
    });

    test('a delayed echo of our own save does not revert a newer change', () => {
        const { settings } = start(
            { 'last-brightness': 0.3, 'monitor-brightness': { [BENQ_ID]: 0.3 } },
            [benq(0.3)],
            { asyncChanges: true },
        );
        const scale = scaleOf('BenQ RD280U');
        scale.value = 0.5;
        timers.runOnce(); // saves 0.5; notification still queued
        scale.value = 0.9;
        settings.deliver();
        close(scale.value, 0.9, 'BenQ after echo');
        timers.runOnce();
        settings.deliver();
        assert.deepEqual(saved(settings), { [BENQ_ID]: 0.9 });
        close(manager.globalScale.value, 0.9, 'global');
    });

    test('a mirrored monitor is saved under both identities', () => {
        const { settings } = start({ 'last-brightness': 0.5 }, [
            { name: 'Mirror', physical: [BENQ_PHYSICAL, LAPTOP_PHYSICAL], hardware: 0.5 },
        ]);
        scaleOf('Mirror').value = 0.6;
        timers.runOnce();
        assert.deepEqual(saved(settings), { [BENQ_ID]: 0.6, [LAPTOP_ID]: 0.6 });
    });

    test('losing every backlight makes brightness unavailable; a new global scale is followed', () => {
        const { ext, settings } = start({ 'monitor-brightness': { [BENQ_ID]: 0.3 } }, [benq(0.3)]);
        manager.setMonitors([]);
        assert.equal(ext._getBrightness(), -1);
        assert.deepEqual(settings.values['active-monitors'], []);

        manager.setMonitors([benq(1)]);
        close(scaleOf('BenQ RD280U').value, 0.3, 'BenQ');
        settings.set_double('last-brightness', 0.6);
        close(scaleOf('BenQ RD280U').value, 0.6, 'BenQ follows the new global scale');
    });

    test('disable disconnects everything and clears the published monitors; enable works again', () => {
        const { ext, settings } = start({ 'monitor-brightness': { [BENQ_ID]: 0.3 } }, [benq(0.3)]);
        const scale = scaleOf('BenQ RD280U');
        scale.value = 0.4;
        ext.disable();
        close(saved(settings)[BENQ_ID], 0.4, 'a change waiting to be saved is saved on disable');
        assert.equal(manager.handlerCount(), 0);
        assert.equal(scale.handlerCount(), 1); // only GNOME's own handler
        assert.equal(manager.globalScale.handlerCount(), 1);
        assert.equal(settings.handlerCount(), 0);
        assert.equal(timers.pending(), 0);
        assert.deepEqual(settings.values['active-monitors'], []);

        ext.enable();
        timers.runOnce();
        close(scaleOf('BenQ RD280U').value, 0.4, 'kept after re-enable');
        assert.deepEqual(settings.values['active-monitors'], [['BenQ RD280U', [BENQ_ID]]]);
    });
});

describe('two monitors with the same serial number', () => {
    // Some vendors put one serial number into every unit.
    const twin = (connector, hardware) => ({
        name: `Twin ${connector}`,
        physical: [{ vendor: 'ACM', product: 'Twin', serial: '12345', connector }],
        hardware,
    });
    const PLAIN = 'ACM|Twin|12345';

    test('keep their own brightness', () => {
        const { ext, settings } = start({ 'sync-monitors': false }, [twin('DP-1', 0.5), twin('DP-2', 0.5)]);
        scaleOf('Twin DP-1').value = 0.3;
        scaleOf('Twin DP-2').value = 0.9;
        timers.runOnce();
        ext.disable();

        const again = start(settings.values, [twin('DP-1', 1), twin('DP-2', 1)]);
        close(scaleOf('Twin DP-1').value, 0.3, 'first');
        close(scaleOf('Twin DP-2').value, 0.9, 'second');
        const ids = again.settings.values['active-monitors'].map(([, monitorIds]) => monitorIds[0]);
        assert.equal(new Set(ids).size, 2, 'the preferences can tell them apart');
    });

    test('one of them on its own keeps its brightness, and so do both when connected again', () => {
        // The plain value is one saved by release 8, which could not tell them apart.
        const { settings } = start({ 'monitor-brightness': { [PLAIN]: 0.6 }, 'sync-monitors': false }, [
            twin('DP-1', 0.5),
            twin('DP-2', 0.5),
        ]);
        scaleOf('Twin DP-1').value = 0.3;
        scaleOf('Twin DP-2').value = 0.9;
        timers.runOnce();

        manager.setMonitors([twin('DP-2', 0.9)]);
        timers.runOnce();
        close(scaleOf('Twin DP-2').value, 0.9, 'the second alone');
        manager.setMonitors([twin('DP-1', 1)]);
        timers.runOnce();
        close(scaleOf('Twin DP-1').value, 0.3, 'the first alone');
        scaleOf('Twin DP-1').value = 0.4;
        timers.runOnce();

        manager.setMonitors([twin('DP-1', 1), twin('DP-2', 1)]);
        timers.runOnce();
        close(scaleOf('Twin DP-1').value, 0.4, 'the first, changed while alone');
        close(scaleOf('Twin DP-2').value, 0.9, 'the second');
        assert.equal(settings.values['active-monitors'].length, 2);
    });

    test('a change just before one is unplugged is kept for each', () => {
        start({ 'sync-monitors': false }, [twin('DP-1', 0.5), twin('DP-2', 0.5)]);
        scaleOf('Twin DP-1').value = 0.3;
        scaleOf('Twin DP-2').value = 0.9;
        manager.setMonitors([twin('DP-1', 1)]);
        close(scaleOf('Twin DP-1').value, 0.3, 'the first alone');
        manager.setMonitors([twin('DP-1', 0.3), twin('DP-2', 1)]);
        close(scaleOf('Twin DP-2').value, 0.9, 'the second again');
    });

    test('are told apart in a mirrored group too', () => {
        const mirrored = { name: 'Mirror', physical: [...twin('DP-1').physical, ...twin('DP-2').physical], hardware: 0.5 };
        const { settings } = start({}, [mirrored]);
        assert.equal(new Set(settings.values['active-monitors'][0][1]).size, 2);
    });

    test('other monitors keep the identity they were saved under', () => {
        const { settings } = start({ 'monitor-brightness': { [BENQ_ID]: 0.3 } }, [twin('DP-1', 0.5), twin('DP-3', 0.5), benq(1)]);
        close(scaleOf('BenQ RD280U').value, 0.3, 'restored');
        assert.deepEqual(settings.values['active-monitors'].at(-1), ['BenQ RD280U', [BENQ_ID]]);
    });

    test('a single monitor keeps the plain identity', () => {
        const { settings } = start({ 'monitor-brightness': { [PLAIN]: 0.3 } }, [twin('DP-1', 1)]);
        close(scaleOf('Twin DP-1').value, 0.3, 'restored');
        assert.deepEqual(settings.values['active-monitors'], [['Twin DP-1', [PLAIN]]]);
    });
});

describe('backlights with few steps', () => {
    // The backlight stores whole steps, so after a hotplug the Shell reads back
    // a rounded value. Writing the saved value again only shows the OSD.
    const coarse = hardware => ({
        name: 'Coarse',
        physical: [{ vendor: 'C', product: 'P', serial: 'S', connector: 'eDP-1', brightnessMin: 0, brightnessMax: 15 }],
        hardware,
    });

    test('a rounded reading is not restored again', () => {
        const { settings } = start({ 'monitor-brightness': { 'C|P|S': 0.5 } }, [coarse(0.5)]);
        manager.setMonitors([coarse(7 / 15)]); // 0.5 truncated to a step
        timers.runOnce();
        close(scaleOf('Coarse').value, 7 / 15, 'left alone');
        close(saved(settings)['C|P|S'], 0.5, 'saved value kept');
    });

    test('a rounded reading of a backlight that does not start at 0 is not restored again', () => {
        const offset = hardware => {
            const def = coarse(hardware);
            Object.assign(def.physical[0], { brightnessMin: 85, brightnessMax: 100 });
            return def;
        };
        start({ 'monitor-brightness': { 'C|P|S': 0.5 } }, [offset(0.5)]);
        manager.setMonitors([offset(7 / 15)]);
        timers.runOnce();
        close(scaleOf('Coarse').value, 7 / 15, 'left alone');
    });

    test('a reading within 1% is left alone, whatever is known about the backlight', () => {
        for (const steps of [undefined, 0, NaN, 100, 1000, 96000]) {
            for (const [value, apply] of [[0.495, false], [0.505, false], [0.48, true], [0.52, true]]) {
                const [step] = planRestore([{ ids: ['a'], value, steps }], { a: 0.5 }, -1);
                assert.equal(step.apply, apply, `${value} with ${steps} steps`);
            }
        }
    });

    test('a difference of a whole step or more is restored', () => {
        // A reading above the saved value is not a rounded one, however close.
        for (const reading of [6 / 15, 8 / 15, 8 / 15 + 0.04, 1]) {
            start({ 'monitor-brightness': { 'C|P|S': 0.5 } }, [coarse(0.5)]);
            manager.setMonitors([coarse(reading)]);
            timers.runOnce();
            close(scaleOf('Coarse').value, 0.5, `from ${reading}`);
            current.disable();
        }
        start({ 'monitor-brightness': { 'C|P|S': 8 / 15 } }, [coarse(7 / 15)]);
        close(scaleOf('Coarse').value, 8 / 15, 'one step');
    });

    // The Shell reads the first monitor of a mirrored group and writes to all.
    const fine = { vendor: 'F', product: 'P', serial: 'S', connector: 'DP-1', brightnessMin: 0, brightnessMax: 100 };
    const eight = { vendor: 'E', product: 'P', serial: 'S', connector: 'DP-2', brightnessMin: 0, brightnessMax: 8 };
    for (const [order, physical] of [['fine first', [fine, eight]], ['coarse first', [eight, fine]]]) {
        test(`a mirrored group is restored when the finer monitor would differ, ${order}`, () => {
            const mirrored = hardware => ({ name: 'Mirror', physical, hardware });
            start({ 'monitor-brightness': { 'F|P|S': 0.5, 'E|P|S': 0.5 } }, [mirrored(0.5)]);
            manager.setMonitors([mirrored(0.42)]);
            timers.runOnce();
            close(scaleOf('Mirror').value, 0.5, 'restored');
        });
    }

    test('a request from the preferences is applied within a step', () => {
        const { settings } = start({ 'monitor-brightness': { 'C|P|S': 0.5 } }, [coarse(0.5)]);
        settings.set_value('monitor-brightness', { value: { 'C|P|S': 0.54 } });
        close(scaleOf('Coarse').value, 0.54, 'applied');
    });

    test('a fine backlight is still restored from 1%', () => {
        start({ 'monitor-brightness': { [BENQ_ID]: 0.5 } }, [benq(0.52)]);
        close(scaleOf('BenQ RD280U').value, 0.5, 'restored');
    });
});

describe('standalone menu', () => {
    const menuOf = ext => ext._ui;

    test('two monitors: one slider when synchronized, one per monitor otherwise', () => {
        const { ext, settings } = start(
            { 'indicator-style': 'standalone', 'monitor-brightness': { [BENQ_ID]: 0.8, [LAPTOP_ID]: 0.4 } },
            [benq(0.8), laptop(0.4)],
        );
        const ui = menuOf(ext);
        assert.equal(ui._syncItem.visible, true);
        assert.equal(ui._sliderItem.visible, true);
        assert.equal(ui._monitorSection.actor.visible, false);

        ui._syncItem.toggle();
        assert.equal(settings.values['sync-monitors'], false);
        assert.equal(ui._sliderItem.visible, false);
        assert.equal(ui._monitorSection.actor.visible, true);
        assert.equal(ui._monitorSliders.length, 2);

        ui._monitorSliders[1].value = 0.2;
        close(scaleOf('Built-in display').value, 0.2, 'laptop');
        close(scaleOf('BenQ RD280U').value, 0.8, 'BenQ unchanged');

        scaleOf('BenQ RD280U').value = 0.6; // e.g. keyboard
        close(ui._monitorSliders[0].value, 0.6, 'BenQ slider follows');
    });

    test('one monitor: no sync switch and a single slider', () => {
        const { ext } = start({ 'indicator-style': 'standalone', 'sync-monitors': false, 'last-brightness': 0.5 }, [
            benq(0.5),
        ]);
        const ui = menuOf(ext);
        assert.equal(ui._syncItem.visible, false);
        assert.equal(ui._sliderItem.visible, true);
        assert.equal(ui._monitorSection.actor.visible, false);
    });
});

describe('extension on GNOME 45-48 (D-Bus)', () => {
    /**
     * Fake gsd Power Screen proxy whose initialization the test completes.
     *
     * @returns {object} Proxy with a `finish()` method.
     */
    function fakeProxy() {
        let finish;
        const proxy = {
            brightness: 50,
            calls: [],
            handlers: 0,
            init_async: () => new Promise(resolve => (finish = resolve)),
            finish: () => finish(),
            get_cached_property: () => ({ get_int32: () => proxy.brightness }),
            set_cached_property: (_name, variant) => (proxy.brightness = variant.value),
            call: (...args) => proxy.calls.push(args),
            connect: () => ++proxy.handlers,
            disconnect: () => proxy.handlers--,
        };
        Gio.DBusProxy.factory = () => proxy;
        return proxy;
    }

    test('restores the single saved value', async () => {
        setBrightnessManager(null);
        const proxy = fakeProxy();
        const { ext } = start({ 'last-brightness': 0.7 }, []);
        proxy.finish();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(ext._mode, 'hardware');
        assert.equal(proxy.brightness, 70);
        assert.equal(proxy.calls.length, 1);
    });

    test('disable during connection leaves nothing connected', async () => {
        setBrightnessManager(null);
        const proxy = fakeProxy();
        const { ext } = start({ 'last-brightness': 0.7 }, []);
        ext.disable();
        proxy.finish();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(proxy.handlers, 0);
        assert.equal(proxy.calls.length, 0);
        assert.ok(ext._proxy === null);
    });
});
