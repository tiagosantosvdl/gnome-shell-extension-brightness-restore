import GLib from 'gi://GLib';
import * as Logger from './logger.js';

// Input within this time after the test button is still part of the click.
const WAKE_SETTLE_MS = 500;

// Watches of Mutter's idle monitor and the timeout before the wake watch; 0
// when not set.
let _idleWatchId = 0;
let _activeWatchId = 0;
let _wakeWatchId = 0;
let _wakeTimeoutId = 0;

/**
 * Get Mutter's idle monitor.
 *
 * @returns {object|null} Meta.IdleMonitor, or null when there is none.
 */
function getIdleMonitor() {
    return global.backend?.get_core_idle_monitor?.() ?? null;
}

/**
 * Call back each time the user has been idle for a while and on the first input
 * after that. An application that inhibits idle, such as a video player, holds
 * the timeout.
 *
 * @param {number} timeoutSeconds - Idle timeout in seconds, above 0.
 * @param {() => void} idleCallback - Called when the timeout is reached.
 * @param {() => void} activeCallback - Called on the next input after it.
 */
export function startIdleMonitoring(timeoutSeconds, idleCallback, activeCallback) {
    stopIdleMonitor();

    const monitor = getIdleMonitor();
    if (!monitor) {
        Logger.warn('No idle monitor: the idle timeout does not work.');
        return;
    }

    _idleWatchId = monitor.add_idle_watch(timeoutSeconds * 1000, () => {
        // The end of an inhibitor restarts the timeout without any input.
        if (_activeWatchId) monitor.remove_watch(_activeWatchId);
        // Mutter removes this watch after its first call.
        _activeWatchId = monitor.add_user_active_watch(() => {
            _activeWatchId = 0;
            activeCallback();
        });
        idleCallback();
    });
}

/**
 * Call back once, on the first input after the user has let go of the mouse or
 * keyboard. The end of the click that blanked the screen does not count.
 *
 * @param {() => void} activeCallback - Called on that input, or at once when the
 *   input cannot be watched.
 */
export function startWakeMonitoring(activeCallback) {
    stopWakeMonitoring();

    const monitor = getIdleMonitor();
    if (!monitor) {
        Logger.warn('No idle monitor: the screen test ends at once.');
        activeCallback();
        return;
    }

    const waitUntilSettled = () => {
        _wakeTimeoutId = 0;
        const remaining = WAKE_SETTLE_MS - monitor.get_idletime();
        if (remaining > 0) {
            _wakeTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, remaining, () => {
                waitUntilSettled();
                return GLib.SOURCE_REMOVE;
            });
            return;
        }
        _wakeWatchId = monitor.add_user_active_watch(() => {
            _wakeWatchId = 0;
            activeCallback();
        });
    };
    waitUntilSettled();
}

/**
 * Stop waiting for the input that ends a screen test.
 */
function stopWakeMonitoring() {
    if (_wakeTimeoutId) GLib.source_remove(_wakeTimeoutId);
    _wakeTimeoutId = 0;
    if (_wakeWatchId) getIdleMonitor()?.remove_watch(_wakeWatchId);
    _wakeWatchId = 0;
}

/**
 * Remove all watches and timeouts.
 */
export function stopIdleMonitor() {
    stopWakeMonitoring();
    const monitor = getIdleMonitor();
    if (_idleWatchId) monitor?.remove_watch(_idleWatchId);
    _idleWatchId = 0;
    if (_activeWatchId) monitor?.remove_watch(_activeWatchId);
    _activeWatchId = 0;
}
