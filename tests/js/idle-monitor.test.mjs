// Blanking after inactivity and the wake-up after it, against a model of
// Mutter's idle monitor.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';

import { testing as clock } from './mocks/glib.mjs';
import { FakeIdleMonitor } from './mocks/idle-monitor.mjs';

import { startIdleMonitoring, startWakeMonitoring, stopIdleMonitor } from '../../extension/library/idle-monitor.js';

let idle = null;
let events = [];
const onIdle = () => events.push('idle');
const onActive = () => events.push('active');
const realWarn = console.warn;

beforeEach(() => {
    clock.clear();
    idle = new FakeIdleMonitor();
    events = [];
    globalThis.backend = { get_core_idle_monitor: () => idle };
});

afterEach(() => {
    stopIdleMonitor();
    assert.equal(idle.watchCount(), 0, 'watches left');
    assert.equal(clock.pending(), 0, 'timeouts left');
    delete globalThis.backend;
    console.warn = realWarn;
});

describe('idle timeout', () => {
    test('blanks after the timeout and wakes on the next input, every time', () => {
        startIdleMonitoring(60, onIdle, onActive);
        idle.wait(59_000);
        assert.deepEqual(events, []);
        idle.wait(1500);
        assert.deepEqual(events, ['idle']);
        idle.wait(600_000);
        assert.deepEqual(events, ['idle']);
        idle.activity();
        assert.deepEqual(events, ['idle', 'active']);
        idle.activity();
        idle.wait(30_000);
        idle.activity();
        idle.wait(59_000);
        assert.deepEqual(events, ['idle', 'active']);
        idle.wait(1500);
        idle.activity();
        assert.deepEqual(events, ['idle', 'active', 'idle', 'active']);
    });

    test('wakes at once, without a polling delay', () => {
        startIdleMonitoring(60, onIdle, onActive);
        idle.wait(61_000);
        const before = clock.now();
        idle.activity();
        assert.deepEqual(events, ['idle', 'active']);
        assert.equal(clock.now(), before);
    });

    test('causes no wake-ups while waiting', () => {
        startIdleMonitoring(60, onIdle, onActive);
        assert.equal(clock.pending(), 0);
        idle.wait(61_000);
        assert.equal(clock.pending(), 0);
    });

    test('does not blank while a video or Caffeine inhibits idle', () => {
        startIdleMonitoring(60, onIdle, onActive);
        idle.setInhibited(true);
        idle.wait(600_000);
        assert.deepEqual(events, []);
        idle.setInhibited(false);
        idle.wait(59_000);
        assert.deepEqual(events, []);
        idle.wait(1500);
        assert.deepEqual(events, ['idle']);
    });

    test('wakes once when a video starts and ends while the screen is blank', () => {
        startIdleMonitoring(60, onIdle, onActive);
        idle.wait(61_000);
        idle.setInhibited(true);
        idle.wait(10_000);
        idle.setInhibited(false);
        idle.wait(61_000);
        events = [];
        idle.activity();
        assert.deepEqual(events, ['active']);
    });

    test('a new timeout replaces the old one', () => {
        startIdleMonitoring(60, onIdle, onActive);
        startIdleMonitoring(120, onIdle, onActive);
        idle.wait(61_000);
        assert.deepEqual(events, []);
        idle.wait(60_000);
        assert.deepEqual(events, ['idle']);
    });

    test('may be stopped from its own callbacks', () => {
        startIdleMonitoring(60, () => stopIdleMonitor(), onActive);
        idle.wait(61_000);
        assert.equal(idle.watchCount(), 0);
        startIdleMonitoring(60, onIdle, () => stopIdleMonitor());
        idle.activity();
        idle.wait(61_000);
        idle.activity();
        assert.equal(idle.watchCount(), 0);
    });
});

describe('wake-up after the test button', () => {
    test('the end of the click does not wake the screen; the next input does', () => {
        startWakeMonitoring(onActive);
        idle.wait(100);
        idle.activity(); // the button is released
        idle.wait(200);
        idle.activity(); // the pointer drifts
        assert.deepEqual(events, []);
        idle.wait(1000);
        assert.deepEqual(events, []);
        idle.activity();
        assert.deepEqual(events, ['active']);
        idle.activity();
        assert.deepEqual(events, ['active']);
    });

    test('works while a video inhibits idle', () => {
        idle.setInhibited(true);
        startWakeMonitoring(onActive);
        idle.wait(1000);
        idle.activity();
        assert.deepEqual(events, ['active']);
    });

    test('keeps the idle timeout running', () => {
        startIdleMonitoring(60, onIdle, onActive);
        startWakeMonitoring(onActive);
        idle.wait(1000);
        idle.activity();
        assert.deepEqual(events, ['active']);
        idle.wait(61_000);
        assert.deepEqual(events, ['active', 'idle']);
    });

    test('is cancelled by stopping, before and after the click has ended', () => {
        for (const settled of [0, 1000]) {
            startWakeMonitoring(onActive);
            idle.wait(settled);
            stopIdleMonitor();
            idle.wait(1000);
            idle.activity();
            assert.deepEqual(events, [], `stopped after ${settled} ms`);
        }
    });

    test('a second test replaces the first', () => {
        for (const settled of [0, 1000]) {
            events = [];
            startWakeMonitoring(() => events.push('first'));
            idle.wait(settled);
            startWakeMonitoring(onActive);
            idle.wait(1000);
            idle.activity();
            assert.deepEqual(events, ['active'], `replaced after ${settled} ms`);
        }
    });
});

describe('without an idle monitor', () => {
    test('the idle timeout does nothing and the test ends at once', () => {
        const warnings = [];
        console.warn = text => warnings.push(text);
        delete globalThis.backend;
        startIdleMonitoring(60, onIdle, onActive);
        assert.deepEqual(events, []);
        startWakeMonitoring(onActive);
        assert.deepEqual(events, ['active'], 'the screen would stay black');
        assert.equal(warnings.length, 2);
    });
});
