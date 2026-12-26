/**
 * Rules for the log file, shared by the extension and its preferences. The path
 * is free text, so an existing file may belong to something else.
 */
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const HEAD_BYTES = 256;

/**
 * Resolve the configured log path.
 *
 * @param {string} configured - Value of the `logfilepath` setting: empty for the
 *   cache directory, absolute, or relative to the home directory. A directory
 *   gets the default file name.
 * @param {string} name - Log prefix, which also gives the default file name.
 * @returns {string} Absolute path.
 */
export function resolveLogPath(configured, name) {
    const path = (configured || '').trim();
    const fileName = `${name.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.log`;
    if (path === '') return `${GLib.get_user_cache_dir()}/${fileName}`;

    const fullPath = path.startsWith('/') ? path : `${GLib.get_home_dir()}/${path}`;
    if (GLib.file_test(fullPath, GLib.FileTest.IS_DIR)) return `${fullPath.replace(/\/$/, '')}/${fileName}`;
    return fullPath;
}

/**
 * Find out what is at a path before using it as a log file. Only an own log may
 * be renamed or deleted; a missing or an empty file may be written or replaced.
 *
 * @param {string} path - Absolute path.
 * @param {string} name - Log prefix.
 * @returns {'missing'|'empty'|'own'|'foreign'} `own` for a regular file that
 *   starts with a log line of this name; `foreign` also when it cannot be read.
 */
export function logFileState(path, name) {
    const file = Gio.File.new_for_path(path);
    try {
        // The type comes first: opening a FIFO would block.
        const info = file.query_info('standard::type,standard::size', Gio.FileQueryInfoFlags.NONE, null);
        if (info.get_file_type() !== Gio.FileType.REGULAR) return 'foreign';
        if (info.get_size() === 0) return 'empty';

        const stream = file.read(null);
        const head = new TextDecoder().decode(stream.read_bytes(HEAD_BYTES, null).toArray());
        stream.close(null);
        const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const ownLine = new RegExp(`^\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z \\[[A-Z]+\\] ${escapedName} `);
        return ownLine.test(head) ? 'own' : 'foreign';
    } catch {
        return file.query_exists(null) ? 'foreign' : 'missing';
    }
}
