// GLib mock with manually driven timeouts.
import { isDirectory } from './file-system.mjs';

const timers = new Map();
let nextId = 0;
let now = 0;

function add(delay, callback, once) {
    nextId++;
    timers.set(nextId, { delay, callback, once, due: now + delay });
    return nextId;
}

export const testing = {
    pending: () => timers.size,
    // Fire one-shot timeouts (and their follow-ups) until none are left.
    runOnce() {
        for (let i = 0; i < 100; i++) {
            const entry = [...timers.entries()].find(([, t]) => t.once);
            if (!entry) return;
            const [id, timer] = entry;
            timers.delete(id);
            timer.callback();
        }
        throw new Error('Timeouts keep rescheduling');
    },
    now: () => now,
    // Let time pass; a timeout repeats while its callback returns true.
    advance(ms) {
        const end = now + ms;
        for (;;) {
            const [next] = [...timers.entries()].filter(([, t]) => t.due <= end).sort(([, a], [, b]) => a.due - b.due);
            if (!next) break;
            const [id, timer] = next;
            now = Math.max(now, timer.due);
            const again = timer.callback() === true;
            if (!timers.has(id)) continue;
            if (again) timer.due = now + Math.max(1, timer.delay);
            else timers.delete(id);
        }
        now = end;
    },
    clear: () => timers.clear(),
};

class Variant {
    constructor(type, value) {
        this.type = type;
        this.value = value;
    }
}

export default {
    PRIORITY_DEFAULT: 0,
    PRIORITY_LOW: 300,
    SOURCE_REMOVE: false,
    SOURCE_CONTINUE: true,
    FileTest: { IS_DIR: 4, EXISTS: 16 },
    Variant,
    timeout_add_once: (_priority, delay, callback) => add(delay, callback, true),
    timeout_add: (_priority, delay, callback) => add(delay, () => callback(), true),
    timeout_add_seconds: (_priority, seconds, callback) => add(seconds * 1000, callback, false),
    source_remove: id => {
        if (!timers.delete(id)) throw new Error(`Unknown source ${id}`);
    },
    get_user_cache_dir: () => '/nonexistent-cache',
    get_home_dir: () => '/nonexistent-home',
    file_test: (path, test) => test === 4 && isDirectory(path),
};
