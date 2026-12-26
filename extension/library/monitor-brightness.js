/**
 * Per-monitor brightness memory: monitor identity, restore planning and
 * merging of saved values. Free of GI imports so it can be tested with Node.
 */

export const CHANGE_EPSILON = 0.01;

/**
 * Check whether a value is a usable normalized brightness.
 *
 * @param {number} value - Normalized brightness.
 * @returns {boolean} Whether the value is finite and within 0..1.
 */
export function isValidBrightness(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

/**
 * Trim a monitor property, treating non-strings as empty.
 *
 * @param {unknown} value - Raw property.
 * @returns {string} Trimmed string.
 */
function clean(value) {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * Check whether an EDID serial identifies a unit. Panels often report zero.
 *
 * @param {string} serial - Serial reported by Mutter.
 * @returns {boolean} Whether the serial is usable.
 */
function hasSerial(serial) {
    const value = clean(serial);
    return value !== '' && !/^(0x)?0+$/i.test(value) && !/^unknown$/i.test(value);
}

/**
 * Build a stable identity for a physical monitor. Vendor, product and serial
 * follow the monitor across ports and docks; without a usable serial the
 * connector distinguishes it instead.
 *
 * @param {object} monitor - Monitor properties.
 * @param {string} monitor.vendor - EDID vendor.
 * @param {string} monitor.product - EDID product.
 * @param {string} monitor.serial - EDID serial.
 * @param {string} monitor.connector - Connector name, such as eDP-1.
 * @returns {string} Identity key.
 */
export function monitorIdentity({ vendor, product, serial, connector }) {
    const base = `${clean(vendor)}|${clean(product)}`;
    if (hasSerial(serial)) return `${base}|${clean(serial)}`;
    return `${base}|@${clean(connector)}`;
}

/**
 * Identify the monitors behind each brightness scale. Some vendors put the same
 * serial into every unit: monitors that would share an identity get their
 * connector added to it. One of them on its own keeps the identity its value
 * was saved under on that connector.
 *
 * @param {{vendor: string, product: string, serial: string, connector: string}[][]} groups -
 *   Physical monitors of each scale; a mirrored scale has several.
 * @param {object} [saved] - Identity to brightness map.
 * @returns {string[][]} Identities of each scale.
 */
export function identifyMonitors(groups, saved) {
    const counts = new Map();
    for (const monitor of groups.flat()) {
        const id = monitorIdentity(monitor);
        counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return groups.map(group =>
        group.map(monitor => {
            const id = monitorIdentity(monitor);
            const idOnPort = `${id}|@${clean(monitor.connector)}`;
            return counts.get(id) > 1 || isValidBrightness(saved?.[idOnPort]) ? idOnPort : id;
        }),
    );
}

/**
 * Keep only valid saved values.
 *
 * @param {object} saved - Identity to brightness map.
 * @returns {object} Sanitized map.
 */
export function sanitizeSaved(saved) {
    const result = {};
    if (!saved || typeof saved !== 'object') return result;
    for (const [id, value] of Object.entries(saved)) {
        if (id && isValidBrightness(value)) result[id] = value;
    }
    return result;
}

/**
 * Find the saved value of a monitor entry. A mirrored entry has several
 * identities; the first one with a saved value wins.
 *
 * @param {string[]} ids - Identities of the entry.
 * @param {object} saved - Identity to brightness map.
 * @returns {number|null} Saved value, or null when none is saved.
 */
export function savedValueFor(ids, saved) {
    for (const id of ids) {
        const value = saved?.[id];
        if (isValidBrightness(value)) return value;
    }
    return null;
}

/**
 * Check whether a monitor shows another brightness than wanted. A backlight
 * rounds down to whole steps, so a reading less than one step below the target
 * is the target.
 *
 * @param {number} value - Current brightness.
 * @param {number} target - Wanted brightness.
 * @param {number} [steps] - Number of steps of the backlight, when known.
 * @returns {boolean} Whether the target must be written.
 */
function differs(value, target, steps) {
    const step = Number.isFinite(steps) && steps > 0 ? 1 / steps - 1e-6 : 0;
    return value - target > CHANGE_EPSILON || target - value > Math.max(CHANGE_EPSILON, step);
}

/**
 * Plan which monitors to set. Saved values win; monitors without one get the
 * fallback when it is valid. Monitors with an unavailable reading are skipped.
 *
 * @param {{ids: string[], value: number, steps?: number}[]} monitors - Active monitor entries;
 *   `steps` for readings taken from the backlight.
 * @param {object} saved - Identity to brightness map.
 * @param {number} fallback - Value for unknown monitors, or invalid for none.
 * @returns {{index: number, target: number, apply: boolean}[]} Steps; `apply`
 *   when the value must change.
 */
export function planRestore(monitors, saved, fallback) {
    const plan = [];
    monitors.forEach((monitor, index) => {
        if (!isValidBrightness(monitor.value) || monitor.ids.length === 0) return;
        const stored = savedValueFor(monitor.ids, saved);
        const target = stored ?? (isValidBrightness(fallback) ? fallback : null);
        if (target === null) return;
        plan.push({
            index,
            target,
            apply: differs(monitor.value, target, monitor.steps),
        });
    });
    return plan;
}

/**
 * Merge updated values into the saved map.
 *
 * @param {object} saved - Current identity to brightness map.
 * @param {{ids: string[], value: number}[]} updates - Entries to store.
 * @returns {object|null} New map, or null when nothing changed.
 */
export function mergeSaved(saved, updates) {
    const next = { ...sanitizeSaved(saved) };
    let changed = false;
    for (const { ids, value } of updates) {
        if (!isValidBrightness(value)) continue;
        for (const id of ids) {
            const old = next[id];
            if (isValidBrightness(old) && Math.abs(old - value) <= CHANGE_EPSILON) continue;
            next[id] = value;
            changed = true;
        }
    }
    return changed ? next : null;
}

/**
 * Brightness the global slider corresponds to: GNOME keeps it at the maximum
 * of the monitor values.
 *
 * @param {number[]} values - Monitor values.
 * @returns {number} Maximum valid value, or -1 when there is none.
 */
export function globalValueOf(values) {
    const valid = values.filter(isValidBrightness);
    return valid.length > 0 ? Math.max(...valid) : -1;
}
