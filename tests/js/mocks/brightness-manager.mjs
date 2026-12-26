// Model of GNOME Shell 49/50 js/misc/brightnessManager.js: one scale per
// logical monitor with a backlight and a global scale that follows the
// brightest monitor while keeping the ratios between monitors. 'user-update'
// (GNOME 49.3 and later) follows a change made by the user or an extension.
import { Signals } from './signals.mjs';

export class FakeScale extends Signals {
    constructor(name, value) {
        super();
        this.name = name;
        this._value = value;
    }

    get value() {
        return this._value;
    }

    set value(value) {
        this._value = Math.min(1, Math.max(0, value));
        this.emit('notify::value');
    }
}

class FakeMonitor {
    constructor({ vendor, product, serial, connector, brightnessMin = 0, brightnessMax = 100 }) {
        Object.assign(this, { vendor, product, serial, connector });
        this._backlight = { brightnessMin, brightnessMax };
    }

    get_backlight() {
        return this._backlight;
    }

    is_active() {
        return true;
    }

    get_vendor() {
        return this.vendor;
    }

    get_product() {
        return this.product;
    }

    get_serial() {
        return this.serial;
    }

    get_connector() {
        return this.connector;
    }
}

class FakeLogicalMonitor {
    constructor(physical) {
        this._monitors = physical.map(p => new FakeMonitor(p));
    }

    get_monitors() {
        return this._monitors;
    }
}

export class FakeBrightnessManager extends Signals {
    constructor() {
        super();
        this.reset();
    }

    reset() {
        this._handlers = new Map();
        this._globalScale = null;
        this._scales = [];
        this._inhibit = false;
        this._globalChanged = false;
        this.hasUserUpdate = true;
    }

    // Connecting to a signal the GObject class does not have throws.
    connect(name, callback) {
        if (name === 'user-update' && !this.hasUserUpdate) throw new Error(`No signal '${name}'`);
        return super.connect(name, callback);
    }

    get globalScale() {
        return this._globalScale;
    }

    get scales() {
        return [...this._scales];
    }

    /**
     * Replace the monitor layout, as on hotplug: new scales start from the
     * hardware value, then 'changed' is emitted.
     *
     * @param {{name: string, physical: object[], hardware: number}[]} defs - Monitors.
     */
    setMonitors(defs) {
        this._scales = defs.map(def => {
            const scale = new FakeScale(def.name, def.hardware);
            scale.monitor = new FakeLogicalMonitor(def.physical);
            scale._changed = true;
            scale._factor = 1;
            scale.connect('notify::value', () => {
                if (this._inhibit) return;
                scale._changed = true;
                this._sync();
                this.emit('user-update');
            });
            return scale;
        });

        if (defs.length === 0) {
            this._globalScale = null;
        } else if (!this._globalScale) {
            this._globalScale = new FakeScale('Brightness', 1);
            this._globalScale.connect('notify::value', () => {
                if (this._inhibit) return;
                this._globalChanged = true;
                this._sync();
                this.emit('user-update');
            });
        }

        this._sync();
        this.emit('changed');
    }

    /**
     * Change the brightness as the hardware or the system does, such as a late
     * reading of the backlight at login: no 'user-update'.
     *
     * @param {string} name - Monitor name.
     * @param {number} value - New hardware value.
     */
    setHardware(name, value) {
        const scale = this._scales.find(s => s.name === name);
        this._inhibit = true;
        scale.value = value;
        this._inhibit = false;
        scale._changed = true;
        this._sync();
    }

    _sync() {
        if (!this._globalScale || this._inhibit) return;
        this._inhibit = true;

        const changed = this._scales.filter(s => {
            const c = s._changed;
            s._changed = false;
            return c;
        });

        if (changed.length > 0) {
            const max = Math.max(...this._scales.map(s => s.value));
            if (max > 0.01) {
                for (const s of this._scales) s._factor = s.value / max;
            }
            this._globalScale.value = max;
        } else if (this._globalChanged) {
            this._globalChanged = false;
            for (const s of this._scales) s.value = this._globalScale.value * s._factor;
        }

        this._inhibit = false;
    }
}
