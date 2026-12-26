// Memory-backed Gio.Settings stand-in. With `asyncChanges`, change signals are
// queued until deliver(), like notifications arriving later from dconf.
// notifyAll() is a `dconf update`: every key is notified, no value changes.
import { isDeepStrictEqual } from 'node:util';

import { Signals } from './mocks/signals.mjs';

const DEFAULTS = {
    'last-brightness': -1,
    'monitor-brightness': {},
    'active-monitors': [],
    'sync-monitors': true,
    'restore-on-startup': true,
    'indicator-position': 'right',
    'indicator-style': 'quick-settings',
    interval: 2,
    debug: false,
    loglevel: 4,
    logtofile: false,
    logfilepath: '',
    'idle-timeout-enabled': false,
    'idle-timeout-seconds': 300,
    'idle-timeout-action': 'overlay',
    'screen-test-action': 'overlay',
    'screen-test-sequence': 0,
};

export class FakeSettings extends Signals {
    constructor(values = {}, { asyncChanges = false } = {}) {
        super();
        this.values = structuredClone({ ...DEFAULTS, ...values });
        this.asyncChanges = asyncChanges;
        this.queue = [];
        this.writes = [];
    }

    _get(key) {
        if (!(key in this.values)) throw new Error(`Unknown key ${key}`);
        return structuredClone(this.values[key]);
    }

    _set(key, value) {
        this._get(key);
        this.values[key] = structuredClone(value);
        this.writes.push(key);
        if (this.asyncChanges) this.queue.push(key);
        else this._notify(key);
    }

    _notify(key) {
        this.emit('changed', key);
        this.emit(`changed::${key}`, key);
    }

    notifyAll() {
        for (const key of Object.keys(this.values)) this._notify(key);
    }

    get settings_schema() {
        return { list_keys: () => Object.keys(this.values) };
    }

    deliver() {
        while (this.queue.length > 0) this._notify(this.queue.shift());
    }

    get_double(key) {
        return this._get(key);
    }

    get_boolean(key) {
        return this._get(key);
    }

    get_string(key) {
        return this._get(key);
    }

    get_int(key) {
        return this._get(key);
    }

    set_int(key, value) {
        this._set(key, value);
    }

    set_double(key, value) {
        this._set(key, value);
    }

    set_string(key, value) {
        this._set(key, value);
    }

    set_boolean(key, value) {
        this._set(key, value);
    }

    get_value(key) {
        const value = this._get(key);
        return { deepUnpack: () => value, equal: other => isDeepStrictEqual(value, other.deepUnpack()) };
    }

    set_value(key, variant) {
        this._set(key, variant.value);
    }
}
