// Model of Mutter's core idle monitor (src/backends/meta-idle-monitor.c) on the
// GLib mock's clock. An idle watch counts the idle time from before it was
// added, fires again after every activity and waits while an application
// inhibits idle; a user active watch fires once, on the next input.
import { testing as clock } from './glib.mjs';

const STEP = 50;

export class FakeIdleMonitor {
    constructor() {
        this._watches = new Map();
        this._nextId = 0;
        this._lastActivity = clock.now();
        this._inhibited = false;
    }

    add_idle_watch(interval, callback) {
        if (!(Number.isInteger(interval) && interval > 0)) throw new Error(`Invalid interval ${interval}`);
        const due = this._inhibited ? Infinity : this._lastActivity + interval;
        return this._add({ interval, callback, due });
    }

    add_user_active_watch(callback) {
        return this._add({ interval: 0, callback });
    }

    remove_watch(id) {
        this._watches.delete(id);
    }

    get_idletime() {
        return clock.now() - this._lastActivity;
    }

    _add(watch) {
        this._nextId++;
        this._watches.set(this._nextId, watch);
        return this._nextId;
    }

    watchCount() {
        return this._watches.size;
    }

    // Time passes without input.
    wait(ms) {
        for (let left = ms; left > 0; left -= STEP) {
            clock.advance(Math.min(STEP, left));
            for (const [id, watch] of [...this._watches]) {
                if (!this._watches.has(id) || watch.interval === 0 || watch.due > clock.now()) continue;
                watch.due = Infinity;
                watch.callback(this, id);
            }
        }
    }

    // The user moves the pointer or presses a key.
    activity() {
        this._lastActivity = clock.now();
        for (const [id, watch] of [...this._watches]) {
            if (!this._watches.has(id)) continue;
            if (watch.interval > 0) {
                if (!this._inhibited) watch.due = clock.now() + watch.interval;
                continue;
            }
            watch.callback(this, id);
            this._watches.delete(id);
        }
    }

    // A video or Caffeine inhibits idle; its end restarts the idle time.
    setInhibited(inhibited) {
        this._inhibited = inhibited;
        if (!inhibited) this._lastActivity = clock.now();
        for (const watch of this._watches.values()) {
            if (watch.interval > 0) watch.due = inhibited ? Infinity : clock.now() + watch.interval;
        }
    }
}
