import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import * as Logger from './library/logger.js';
import { setPercentLabel } from './library/label.js';
import { BrightnessPanelIndicator } from './library/indicators/panel.js';
import { BrightnessQuickSettingsIndicator } from './library/indicators/quick-settings.js';
import {
    getIndicatorStyle,
    getLastBrightness,
    isDebugEnabled,
    isRestoreOnStartup,
    setLastBrightness,
    isIdleTimeoutEnabled,
    getIdleTimeoutSeconds,
    getIdleTimeoutAction,
    getScreenTestAction,
    getMonitorBrightness,
    setMonitorBrightness,
    setActiveMonitors,
    isSyncMonitors,
    createChangeFilter,
} from './library/settings.js';
import {
    CHANGE_EPSILON,
    globalValueOf,
    identifyMonitors,
    isValidBrightness,
    mergeSaved,
    planRestore,
    sanitizeSaved,
} from './library/monitor-brightness.js';
import { startIdleMonitoring, startWakeMonitoring, stopIdleMonitor } from './library/idle-monitor.js';
import { screenOff, screenOn } from './library/screen-off.js';
import { showOverlay, hideOverlay, destroyOverlay } from './library/indicators/screen-off-overlay.js';

/**
 * Schedule a one-shot timeout with fallback for older GLib APIs.
 *
 * @param {number} priority - GLib priority for the timeout source.
 * @param {number} delayMs - Delay in milliseconds before running the callback.
 * @param {() => void} callback - Function to execute once when the timeout fires.
 * @returns {number} GLib source ID for the scheduled timeout.
 */
function scheduleTimeoutOnce(priority, delayMs, callback) {
    if (typeof GLib.timeout_add_once === 'function') {
        return GLib.timeout_add_once(priority, delayMs, callback);
    }

    return GLib.timeout_add(priority, delayMs, () => {
        callback();
        return GLib.SOURCE_REMOVE;
    });
}

/**
 * Read the physical monitors with a backlight behind a logical monitor. A
 * mirrored logical monitor has several.
 *
 * @param {object} logicalMonitor - Meta.LogicalMonitor of a brightness scale.
 * @returns {object[]} Identifying properties and backlight steps of each; empty
 *   when they cannot be read.
 */
function readMonitors(logicalMonitor) {
    try {
        return logicalMonitor
            .get_monitors()
            .filter(m => m.get_backlight() && m.is_active())
            .map(m => {
                const backlight = m.get_backlight();
                return {
                    vendor: m.get_vendor(),
                    product: m.get_product(),
                    serial: m.get_serial(),
                    connector: m.get_connector(),
                    steps: backlight.brightnessMax - backlight.brightnessMin,
                };
            });
    } catch (e) {
        Logger.warn(`Cannot identify monitor: ${e.message}`);
        return [];
    }
}

export default class BrightnessRestoreExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._generation = (this._generation ?? 0) + 1;
        this._monitors = [];
        this._lastWrittenBrightness = null;
        this._lastWrittenMonitorJson = null;

        // Initialize Logger
        Logger.init('Brightness Restore');
        Logger.updateSettings(this._settings);

        Logger.info('Enabling Brightness Restore...');

        // Setup UI based on Settings
        this._setupUI();

        // Connect Settings Listener. Act only on a new value: a `dconf update`
        // notifies every key, and screen-test-sequence would blank the screen.
        const valueChanged = createChangeFilter(this._settings);
        this._settingsSignal = this._settings.connect('changed', (_settings, key) => {
            if (!valueChanged(key)) return;

            if (['debug', 'loglevel', 'logtofile', 'logfilepath'].includes(key)) {
                Logger.updateSettings(this._settings);
                if (key === 'debug') this._startWatchdog();
            } else if (key === 'last-brightness') {
                this._onManualBrightnessRequest(); // Sync external changes
            } else if (key === 'monitor-brightness') {
                this._applyMonitorRequests();
            } else if (key === 'sync-monitors') {
                this._refreshMonitorUI();
            } else if (key === 'indicator-position') {
                if (this._ui && this._ui.ensurePosition) this._ui.ensurePosition();
            } else if (key === 'indicator-style') {
                Logger.info('Indicator style changed. Reloading UI...');
                this._teardownUI();
                this._setupUI();
                this._refreshMonitorUI();
                this._onChanged(); // Refresh value
            } else if (['idle-timeout-enabled', 'idle-timeout-seconds', 'idle-timeout-action'].includes(key)) {
                this._setupIdleMonitor();
            } else if (key === 'screen-test-sequence') {
                this._runScreenAction(getScreenTestAction(this._settings), 'manual');
            }
        });

        // The extension stays enabled on the lock screen, but never blanks it.
        this._locked = Main.sessionMode.isLocked;
        this._sessionModeId = Main.sessionMode.connect('updated', () => this._onSessionModeUpdated());

        // Setup Idle Monitor
        this._setupIdleMonitor();

        this._watchEarlyChanges();

        // Connect Brightness & Restore
        // Wait for system to settle slightly
        this._timeoutId = scheduleTimeoutOnce(GLib.PRIORITY_DEFAULT, 1000, () => {
            this._timeoutId = null;
            this._connectBrightness();
        });
    }

    _setupUI() {
        const style = getIndicatorStyle(this._settings);
        Logger.info(`Initializing UI Mode: ${style}`);

        if (style === 'standalone') {
            // Revert strict equality if unknown string comes in? No, standard enum or fallback.
            // Using existing class
            this._ui = new BrightnessPanelIndicator(this);
            Main.panel.addToStatusArea('brightness-restore', this._ui);
            this._ui.ensurePosition();
        } else {
            // Default: Quick Settings
            this._ui = new BrightnessQuickSettingsIndicator(this);
        }
    }

    _teardownUI() {
        if (this._ui) {
            this._ui.destroy();
            this._ui = null;
        }
    }

    _onSessionModeUpdated() {
        if (this._locked === Main.sessionMode.isLocked) return;
        this._locked = Main.sessionMode.isLocked;
        this._setupIdleMonitor();
    }

    /**
     * Record what the user sets before the brightness is connected; restoring
     * the saved value would undo it. 'user-update' tells these changes from the
     * system's. Shell 49.0 to 49.2 lack that signal and are not watched.
     */
    _watchEarlyChanges() {
        const bm = Main.brightnessManager;
        if (!bm) return;

        let userUpdateId;
        try {
            userUpdateId = bm.connect('user-update', () => this._recordUserChange());
        } catch {
            return;
        }
        const changedId = bm.connect('changed', () => this._watchEarlyScales());
        this._early = { manager: bm, handlers: [userUpdateId, changedId], scaleHandlers: [], changed: new Map() };
        this._watchEarlyScales();
    }

    // Follow the current scales; the Shell replaces them when the monitors change.
    _watchEarlyScales() {
        const early = this._early;
        const scales = early.manager.scales ?? [];
        // Reads the scales again: they may have been replaced when a promise runs.
        const readValues = () => {
            early.values = new Map((early.manager.scales ?? []).map(scale => [scale, scale.value]));
        };

        this._unwatchEarlyScales();
        early.ids = identifyMonitors(
            scales.map(scale => readMonitors(scale.monitor)),
            getMonitorBrightness(this._settings),
        );
        early.scaleHandlers = scales.map(scale => {
            // The Shell changes every scale first and emits 'user-update' last. The
            // promise runs after that, so a value set by the system is known before
            // the next change by the user.
            const id = scale.connect('notify::value', () => {
                Promise.resolve().then(readValues);
            });
            return [scale, id];
        });
        readValues();
    }

    _unwatchEarlyScales() {
        for (const [scale, id] of this._early.scaleHandlers) scale.disconnect(id);
        this._early.scaleHandlers = [];
    }

    _recordUserChange() {
        const { manager, values, ids, changed } = this._early;
        const scales = manager.scales ?? [];
        scales.forEach((scale, index) => {
            if (scale.value === values.get(scale) || !isValidBrightness(scale.value)) return;
            for (const id of ids[index] ?? []) changed.set(id, scale.value);
        });
        this._early.values = new Map(scales.map(scale => [scale, scale.value]));
    }

    // Save what the user set before the connection, and stop recording.
    _saveEarlyChanges() {
        if (!this._early) return;
        const { manager, handlers, changed } = this._early;
        this._unwatchEarlyScales();
        for (const id of handlers) manager.disconnect(id);
        this._early = null;
        this._saveMonitorValues([...changed].map(([id, value]) => ({ ids: [id], value })));
    }

    async _connectBrightness() {
        if (this._mode || this._connecting) return;

        // GNOME 49+ manages brightness per monitor in the shell; gsd no longer exposes it.
        const bm = Main.brightnessManager;
        if (bm) {
            this._mode = 'software';
            this._brightnessManager = bm;
            this._managerChangedId = bm.connect('changed', () => this._onMonitorsChanged());
            Logger.info('Connected via Main.brightnessManager (Software).');
            this._saveEarlyChanges();
            this._onMonitorsChanged();
            this._startWatchdog();
            return;
        }

        // Older shells expose the internal panel through the gsd D-Bus interface.
        const generation = this._generation;
        this._connecting = true;
        try {
            const proxy = new Gio.DBusProxy({
                g_connection: Gio.DBus.session,
                g_name: 'org.gnome.SettingsDaemon.Power',
                g_object_path: '/org/gnome/SettingsDaemon/Power',
                g_interface_name: 'org.gnome.SettingsDaemon.Power.Screen',
                g_flags: Gio.DBusProxyFlags.NONE,
            });

            await proxy.init_async(GLib.PRIORITY_DEFAULT, null);
            if (generation !== this._generation || !this._settings) return;

            const brightness = proxy.get_cached_property('Brightness');
            if (brightness === null) {
                throw new Error('No Brightness property on DBus interface');
            }

            this._mode = 'hardware';
            this._proxy = proxy;
            Logger.info(`Connected via DBus (Hardware). Current Brightness: ${brightness.get_int32()}%`);
            this._proxyId = this._proxy.connect('g-properties-changed', () => this._onChanged());
        } catch (e) {
            if (generation !== this._generation || !this._settings) return;
            Logger.warn(`Brightness connection failed: ${e.message}.`);
            this._proxy = null;
            this._mode = null;
        } finally {
            if (generation === this._generation) this._connecting = false;
        }

        if (!this._proxy) {
            Logger.warn('No usable brightness backend found.');
            this._onChanged();
            return;
        }

        this._restoreBrightness();
        this._onChanged(); // Initial Sync
        this._startWatchdog();
    }

    _onMonitorsChanged() {
        const bm = this._brightnessManager;
        if (!this._settings || !bm) return;

        // GNOME has already rebuilt its scales from the new layout. Save pending
        // changes from the previous scales first; they still hold the user's values.
        if (this._saveTimeoutId) {
            GLib.source_remove(this._saveTimeoutId);
            this._saveTimeoutId = null;
            this._flushSave();
        }

        this._unbindScales();

        this._proxy = bm.globalScale ?? null;
        if (this._proxy) this._proxyId = this._proxy.connect('notify::value', () => this._onChanged());

        const scales = bm.scales ?? [];
        const physical = scales.map(scale => readMonitors(scale.monitor));
        const ids = identifyMonitors(physical, getMonitorBrightness(this._settings));
        this._monitors = scales.map((scale, index) => {
            const entry = {
                scale,
                ids: ids[index],
                // Of mirrored monitors only the first is read; the finest decides, so
                // that none is left at another brightness.
                steps: Math.max(...physical[index].map(m => m.steps)),
                name: scale.name || 'Monitor',
                dirty: false,
                signalId: 0,
            };
            entry.signalId = scale.connect('notify::value', () => this._onMonitorScaleChanged(entry));
            return entry;
        });
        Logger.info(
            `Monitors with adjustable brightness: ${this._monitors.map(m => `${m.name} [${m.ids.join(', ')}]`).join('; ') || 'none'}`,
        );

        setActiveMonitors(
            this._settings,
            this._monitors.filter(m => m.ids.length > 0).map(m => ({ name: m.name, ids: m.ids })),
        );

        const restore = isRestoreOnStartup(this._settings);
        if (restore) this._restoreMonitors(getLastBrightness(this._settings));

        // Record monitors without a saved value (all of them without restore),
        // so the saved values match what the monitors show.
        const saved = getMonitorBrightness(this._settings);
        for (const entry of this._monitors) {
            if (restore && entry.ids.every(id => isValidBrightness(saved[id]))) continue;
            if (isValidBrightness(entry.scale.value)) entry.dirty = true;
        }
        if (this._monitors.some(m => m.dirty)) this._scheduleSave();

        this._refreshMonitorUI();
        this._onChanged();
    }

    _unbindScales() {
        if (this._mode === 'software') {
            if (this._proxyId && this._proxy) this._proxy.disconnect(this._proxyId);
            this._proxyId = null;
            this._proxy = null;
        }
        for (const entry of this._monitors ?? []) {
            if (entry.signalId) entry.scale.disconnect(entry.signalId);
            entry.signalId = 0;
        }
        this._monitors = [];
    }

    _monitorReadings() {
        return this._monitors.map(m => ({ ids: m.ids, value: m.scale.value }));
    }

    _restoreMonitors(fallback) {
        const readings = this._monitors.map(m => ({ ids: m.ids, value: m.scale.value, steps: m.steps }));
        const plan = planRestore(readings, getMonitorBrightness(this._settings), fallback);
        for (const step of plan) {
            if (!step.apply) continue;
            const entry = this._monitors[step.index];
            Logger.info(`Restoring ${entry.name} to ${Math.round(step.target * 100)}%`);
            entry.scale.value = step.target;
        }
    }

    // Preferences request per-monitor values by writing monitor-brightness.
    _applyMonitorRequests() {
        if (this._mode !== 'software' || !this._settings) return;

        const saved = getMonitorBrightness(this._settings);
        const json = JSON.stringify(saved);
        if (json === this._lastWrittenMonitorJson) {
            this._lastWrittenMonitorJson = null; // Our own write
            return;
        }

        for (const step of planRestore(this._monitorReadings(), saved, -1)) {
            if (!step.apply) continue;
            const entry = this._monitors[step.index];
            Logger.info(`Setting ${entry.name} from Prefs to ${Math.round(step.target * 100)}%`);
            entry.scale.value = step.target;
        }
    }

    _onMonitorScaleChanged(entry) {
        const index = this._monitors.indexOf(entry);
        if (index < 0) return;

        const value = entry.scale.value;
        if (!isValidBrightness(value)) return;

        entry.dirty = true;
        if (this._ui?.updateMonitor) this._ui.updateMonitor(index, value);
        this._scheduleSave();
    }

    _onMonitorSliderChanged(index, value) {
        const entry = this._monitors[index];
        if (!entry || !isValidBrightness(value) || !isValidBrightness(entry.scale.value)) return;
        if (Math.abs(entry.scale.value - value) <= CHANGE_EPSILON / 10) return;
        entry.scale.value = value;
    }

    _setSyncMonitors(sync) {
        if (this._settings && isSyncMonitors(this._settings) !== sync)
            this._settings.set_boolean('sync-monitors', sync);
    }

    _refreshMonitorUI() {
        if (!this._settings || !this._ui?.setMonitors) return;
        this._ui.setMonitors(
            this._monitors.map(m => ({ name: m.name, value: m.scale.value })),
            isSyncMonitors(this._settings),
        );
    }

    _restoreBrightness() {
        if (!isRestoreOnStartup(this._settings)) return;

        const saved = getLastBrightness(this._settings); // Saved as 0.0 - 1.0
        if (saved < 0 || saved > 1.0) return;

        Logger.info(`Restoring brightness to ${Math.round(saved * 100)}% (${this._mode})`);
        this._setBrightness(saved);
    }

    _getBrightness() {
        if (!this._proxy) return -1;

        if (this._mode === 'hardware') {
            // DBus returns Variant<int32> (0-100)
            const val = this._proxy.get_cached_property('Brightness');
            return val ? val.get_int32() / 100.0 : -1;
        } else {
            // Software is Float (0.0-1.0)
            return this._proxy.value;
        }
    }

    _setBrightness(targetFloat) {
        if (!isValidBrightness(targetFloat) || !isValidBrightness(this._getBrightness())) return;

        try {
            if (this._mode === 'hardware') {
                const targetInt = Math.round(targetFloat * 100);
                // DBus set property
                this._proxy.set_cached_property('Brightness', new GLib.Variant('i', targetInt));
                this._proxy.call(
                    'org.freedesktop.DBus.Properties.Set',
                    new GLib.Variant('(ssv)', [
                        'org.gnome.SettingsDaemon.Power.Screen',
                        'Brightness',
                        new GLib.Variant('i', targetInt),
                    ]),
                    Gio.DBusCallFlags.NONE,
                    -1,
                    null,
                    (proxy, res) => {
                        try {
                            proxy.call_finish(res);
                        } catch (e) {
                            Logger.error(`DBus Set failed: ${e.message}`);
                        }
                    },
                );
            } else {
                this._proxy.value = targetFloat;
            }
        } catch (e) {
            Logger.error(`Set Brightness (${this._mode}) failed: ${e.message}`);
        }
    }

    _onChanged() {
        const val = this._getBrightness();
        Logger.debug(`_onChanged triggered. Mode: ${this._mode} | Value: ${val}`);
        this._updateUI(val);
        if (!isValidBrightness(val)) {
            if (this._saveTimeoutId) {
                GLib.source_remove(this._saveTimeoutId);
                this._saveTimeoutId = null;
            }
            return;
        }
        this._scheduleSave();
    }

    // Called when the SLIDER is moved by the user in the menu
    _onSliderChanged(value) {
        if (!isValidBrightness(this._getBrightness())) return;

        // Update Hardware immediately
        this._setBrightness(value);

        // Update Label immediately (responsive UI)
        const pct = Math.round(value * 100);
        if (this._ui && this._ui instanceof BrightnessPanelIndicator) {
            setPercentLabel(this._ui._label, pct);
        } else if (this._ui && this._ui instanceof BrightnessQuickSettingsIndicator) {
            if (this._ui._slider) this._ui._slider.label = `Brightness: ${pct}%`;
        }
    }

    _onManualBrightnessRequest() {
        // Triggered by Settings changes (legacy/redundant path now if using slider, but kept for Prefs sync)
        if (!this._proxy) return;

        const target = getLastBrightness(this._settings);
        if (target === this._lastWrittenBrightness) {
            this._lastWrittenBrightness = null; // Our own write
            return;
        }
        const current = this._getBrightness();

        if (Math.abs(current - target) > 0.01) {
            Logger.info(`Setting brightness from Prefs to ${target}`);
            this._setBrightness(target);
        }
    }

    _scheduleSave() {
        // Save to GSettings (Debounced)
        if (this._saveTimeoutId) GLib.source_remove(this._saveTimeoutId);
        this._saveTimeoutId = scheduleTimeoutOnce(GLib.PRIORITY_LOW, 1000, () => {
            this._saveTimeoutId = null;
            this._flushSave();
        });
    }

    _saveMonitorValues(updates) {
        const next = updates.length > 0 ? mergeSaved(getMonitorBrightness(this._settings), updates) : null;
        if (!next) return;
        Logger.info(`Saving monitor brightness: ${JSON.stringify(next)}`);
        this._lastWrittenMonitorJson = JSON.stringify(sanitizeSaved(next));
        setMonitorBrightness(this._settings, next);
    }

    _flushSave() {
        if (!this._settings) return;

        let last;
        if (this._mode === 'software') {
            const updates = this._monitors.filter(m => m.dirty).map(m => ({ ids: m.ids, value: m.scale.value }));
            for (const entry of this._monitors) entry.dirty = false;
            this._saveMonitorValues(updates);
            // The global slider follows the brightest monitor.
            last = globalValueOf(this._monitors.map(m => m.scale.value));
        } else {
            last = this._getBrightness();
        }

        if (!isValidBrightness(last)) return;
        const stored = getLastBrightness(this._settings);
        if (Math.abs(stored - last) > 0.01) {
            Logger.info(`Saving new brightness persistence: ${last}`);
            this._lastWrittenBrightness = last;
            setLastBrightness(this._settings, last);
        }
    }

    _updateUI(value) {
        const available = isValidBrightness(value);
        if (this._ui) this._ui.setAvailable(available);
        if (!available) return;

        const pct = Math.round(value * 100);
        if (this._ui && this._ui.update) this._ui.update(pct, value);
    }

    _startWatchdog() {
        if (this._watchdogId) {
            GLib.source_remove(this._watchdogId);
            this._watchdogId = null;
        }

        if (!this._settings || !isDebugEnabled(this._settings)) {
            Logger.info('Watchdog stopped (Debug disabled).');
            return;
        }

        Logger.info('Watchdog started (Debug enabled).');
        this._watchdogId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 60, () => {
            if (!this._proxy && !this._brightnessManager) {
                Logger.error('WATCHDOG: Proxy is NULL! Re-connecting...');
                this._connectBrightness();
                return GLib.SOURCE_CONTINUE;
            }
            // Just a keep-alive check logic
            return GLib.SOURCE_CONTINUE;
        });
    }

    _setupIdleMonitor() {
        if (!this._settings) return;

        // Stop any existing idle monitor
        stopIdleMonitor();
        this._restoreScreenAction();
        if (this._locked) return;

        if (!isIdleTimeoutEnabled(this._settings)) {
            Logger.debug('Idle monitor disabled');
            return;
        }

        const timeoutSeconds = getIdleTimeoutSeconds(this._settings);
        const action = getIdleTimeoutAction(this._settings);

        Logger.info(`Idle monitor: ${timeoutSeconds}s, action=${action}`);

        startIdleMonitoring(
            timeoutSeconds,
            () => {
                this._onIdleTimeout();
            },
            () => {
                this._onUserActive();
            },
        );
    }

    _onIdleTimeout() {
        if (!this._settings) return;

        const action = getIdleTimeoutAction(this._settings);
        Logger.info(`Idle timeout triggered: action=${action}`);

        this._runScreenAction(action, 'idle');
    }

    _runScreenAction(action, source = 'unknown') {
        // Not on the lock screen, and not again while the screen is blank.
        if (this._locked || this._lastScreenAction) return;
        Logger.info(`Screen action requested: action=${action} source=${source}`);

        if (action === 'overlay') showOverlay();
        else if (action === 'dbus') screenOff();
        else return;
        this._lastScreenAction = action;

        if (source === 'manual') startWakeMonitoring(() => this._onUserActive());
    }

    _restoreScreenAction() {
        const lastAction = this._lastScreenAction;
        this._lastScreenAction = null;

        hideOverlay();

        if (lastAction === 'dbus') {
            screenOn();
        }
    }

    _onUserActive() {
        if (!this._settings) return;

        Logger.info(`User activity detected after action=${this._lastScreenAction ?? 'none'}`);
        this._restoreScreenAction();
    }

    disable() {
        Logger.info('Disabling Brightness Restore...');
        this._teardownUI();

        // Cleanup idle monitor
        stopIdleMonitor();
        this._restoreScreenAction();
        destroyOverlay();

        if (this._settingsSignal) {
            this._settings.disconnect(this._settingsSignal);
            this._settingsSignal = null;
        }

        if (this._sessionModeId) {
            Main.sessionMode.disconnect(this._sessionModeId);
            this._sessionModeId = null;
        }

        // Save what is not saved yet: enabling again restores the saved values.
        this._saveEarlyChanges();
        if (this._saveTimeoutId) {
            GLib.source_remove(this._saveTimeoutId);
            this._saveTimeoutId = null;
            this._flushSave();
        }

        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = null;
        }

        if (this._watchdogId) {
            GLib.source_remove(this._watchdogId);
            this._watchdogId = null;
        }

        this._unbindScales();
        if (this._managerChangedId && this._brightnessManager) {
            this._brightnessManager.disconnect(this._managerChangedId);
            this._managerChangedId = null;
        }
        this._brightnessManager = null;
        // Preferences show per-monitor sliders only while the extension runs.
        setActiveMonitors(this._settings, []);

        if (this._proxyId && this._proxy) {
            this._proxy.disconnect(this._proxyId);
            this._proxyId = null;
        }
        this._proxy = null;
        this._mode = null;
        this._connecting = false;
        this._generation++;

        this._settings = null;
    }
}
