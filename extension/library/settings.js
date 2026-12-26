import GLib from 'gi://GLib';

import { mergeSaved, sanitizeSaved } from './monitor-brightness.js';

const INDICATOR_STYLES = new Set(['standalone', 'quick-settings']);
const INDICATOR_POSITIONS = new Set(['left', 'right']);
const IDLE_ACTIONS = new Set(['overlay', 'dbus']);

/**
 * Normalize indicator style to a valid value.
 *
 * @param {string} value - Raw setting value.
 * @returns {string} Normalized style string.
 */
function normalizeIndicatorStyle(value) {
    return INDICATOR_STYLES.has(value) ? value : 'quick-settings';
}

/**
 * Normalize indicator position to a valid value. The former 'default'
 * (GNOME's placement) and unknown values mean 'right'.
 *
 * @param {string} value - Raw setting value.
 * @returns {string} Normalized position string.
 */
function normalizeIndicatorPosition(value) {
    return INDICATOR_POSITIONS.has(value) ? value : 'right';
}

/**
 * Clamp brightness to 0..1 and preserve -1 sentinel.
 *
 * @param {number} value - Raw brightness value.
 * @returns {number} Clamped brightness value.
 */
function clampBrightness(value) {
    if (typeof value !== 'number' || Number.isNaN(value)) return -1;
    if (value < 0) return -1;
    return Math.max(0, Math.min(1, value));
}

/**
 * Build a normalized settings snapshot for hot paths.
 *
 * @param {object} settings - GSettings object.
 * @returns {object} Snapshot of normalized settings values.
 */
export function getSettingsSnapshot(settings) {
    const indicatorStyle = normalizeIndicatorStyle(settings.get_string('indicator-style'));
    const indicatorPosition = normalizeIndicatorPosition(settings.get_string('indicator-position'));
    const lastBrightness = clampBrightness(settings.get_double('last-brightness'));
    const restoreOnStartup = settings.get_boolean('restore-on-startup');
    const debug = settings.get_boolean('debug');

    return {
        indicatorStyle,
        indicatorPosition,
        lastBrightness,
        restoreOnStartup,
        debug,
    };
}

/**
 * Get normalized indicator style.
 *
 * @param {object} settings - GSettings object.
 * @returns {string} Indicator style.
 */
export function getIndicatorStyle(settings) {
    return normalizeIndicatorStyle(settings.get_string('indicator-style'));
}

/**
 * Get normalized indicator position.
 *
 * @param {object} settings - GSettings object.
 * @returns {string} Indicator position.
 */
export function getIndicatorPosition(settings) {
    return normalizeIndicatorPosition(settings.get_string('indicator-position'));
}

/**
 * Get last brightness value.
 *
 * @param {object} settings - GSettings object.
 * @returns {number} Brightness value (0..1 or -1).
 */
export function getLastBrightness(settings) {
    return clampBrightness(settings.get_double('last-brightness'));
}

/**
 * Set last brightness value.
 *
 * @param {object} settings - GSettings object.
 * @param {number} value - Brightness value.
 */
export function setLastBrightness(settings, value) {
    settings.set_double('last-brightness', clampBrightness(value));
}

/**
 * Check if restore-on-startup is enabled.
 *
 * @param {object} settings - GSettings object.
 * @returns {boolean} True if restore is enabled.
 */
export function isRestoreOnStartup(settings) {
    return settings.get_boolean('restore-on-startup');
}

/**
 * Check if debug logging is enabled.
 *
 * @param {object} settings - GSettings object.
 * @returns {boolean} True if debug is enabled.
 */
export function isDebugEnabled(settings) {
    return settings.get_boolean('debug');
}

/**
 * Normalize idle timeout action to a valid value.
 *
 * @param {string} value - Raw setting value.
 * @returns {string} Normalized action string.
 */
function normalizeIdleAction(value) {
    return IDLE_ACTIONS.has(value) ? value : 'overlay';
}

/**
 * Get idle timeout enabled state.
 *
 * @param {object} settings - GSettings object.
 * @returns {boolean} True if idle timeout is enabled.
 */
export function isIdleTimeoutEnabled(settings) {
    return settings.get_boolean('idle-timeout-enabled');
}

/**
 * Get idle timeout duration in seconds.
 *
 * @param {object} settings - GSettings object.
 * @returns {number} Idle timeout in seconds.
 */
export function getIdleTimeoutSeconds(settings) {
    const value = settings.get_int('idle-timeout-seconds');
    return typeof value === 'number' && value > 0 ? value : 300;
}

/**
 * Get idle timeout action.
 *
 * @param {object} settings - GSettings object.
 * @returns {string} Action: 'overlay' or 'dbus'.
 */
export function getIdleTimeoutAction(settings) {
    return normalizeIdleAction(settings.get_string('idle-timeout-action'));
}

/**
 * Get debug screen test action.
 *
 * @param {object} settings - GSettings object.
 * @returns {string} Action: 'overlay' or 'dbus'.
 */
export function getScreenTestAction(settings) {
    return normalizeIdleAction(settings.get_string('screen-test-action'));
}

/**
 * Get saved brightness per monitor identity.
 *
 * @param {object} settings - GSettings object.
 * @returns {object} Identity to brightness map with valid values only.
 */
export function getMonitorBrightness(settings) {
    return sanitizeSaved(settings.get_value('monitor-brightness').deepUnpack());
}

/**
 * Store brightness for monitor entries, writing only when a value changed.
 *
 * @param {object} settings - GSettings object.
 * @param {{ids: string[], value: number}[]} updates - Entries to store.
 * @returns {boolean} Whether the setting was written.
 */
export function updateMonitorBrightness(settings, updates) {
    const next = mergeSaved(getMonitorBrightness(settings), updates);
    if (!next) return false;
    setMonitorBrightness(settings, next);
    return true;
}

/**
 * Replace the saved brightness per monitor identity.
 *
 * @param {object} settings - GSettings object.
 * @param {object} map - Identity to brightness map.
 */
export function setMonitorBrightness(settings, map) {
    settings.set_value('monitor-brightness', new GLib.Variant('a{sd}', sanitizeSaved(map)));
}

/**
 * Get the active monitors published by the extension.
 *
 * @param {object} settings - GSettings object.
 * @returns {{name: string, ids: string[]}[]} Active monitors.
 */
export function getActiveMonitors(settings) {
    return settings
        .get_value('active-monitors')
        .deepUnpack()
        .map(([name, ids]) => ({ name, ids }));
}

/**
 * Publish the active monitors, writing only when the list changed.
 *
 * @param {object} settings - GSettings object.
 * @param {{name: string, ids: string[]}[]} monitors - Active monitors.
 */
export function setActiveMonitors(settings, monitors) {
    const current = getActiveMonitors(settings);
    if (JSON.stringify(current) === JSON.stringify(monitors)) return;
    settings.set_value(
        'active-monitors',
        new GLib.Variant(
            'a(sas)',
            monitors.map(m => [m.name, m.ids]),
        ),
    );
}

/**
 * Check whether one slider adjusts all monitors.
 *
 * @param {object} settings - GSettings object.
 * @returns {boolean} True when monitors are synchronized.
 */
export function isSyncMonitors(settings) {
    return settings.get_boolean('sync-monitors');
}

/**
 * Tell real value changes from change notifications that carry none:
 * `dconf update` notifies every key of every schema in running sessions.
 *
 * @param {object} settings - GSettings object.
 * @returns {(key: string) => boolean} True when the key's value differs from
 *   the one seen at the previous call (or at creation).
 */
export function createChangeFilter(settings) {
    const seen = new Map(settings.settings_schema.list_keys().map(key => [key, settings.get_value(key)]));

    return key => {
        const value = settings.get_value(key);
        const previous = seen.get(key);
        seen.set(key, value);
        return !previous || !previous.equal(value);
    };
}
