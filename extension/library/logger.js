/* eslint-disable no-console */
import Gio from 'gi://Gio';

import { logFileState, resolveLogPath } from './log-file.js';

export const LogLevel = {
    VERBOSE: 0,
    DEBUG: 1,
    INFO: 2,
    WARN: 3,
    ERROR: 4,
};

const LOG_LEVEL_NAMES = {
    [LogLevel.VERBOSE]: '[VERBOSE]',
    [LogLevel.DEBUG]: '[DEBUG]',
    [LogLevel.INFO]: '[INFO]',
    [LogLevel.WARN]: '[WARN]',
    [LogLevel.ERROR]: '[ERROR]',
};

let _debug = false;
let _logLevel = LogLevel.WARN;
let _logToFile = false;
let _logPath = '';
// File in use, or null before the first line: its path and whether it is written.
let _logFile = null;
let _prefix = '[Extension]';

/**
 * Initialize the logger.
 *
 * @param {string} prefix - Log prefix (e.g. '[MyExtension]')
 */
export function init(prefix) {
    _prefix = prefix;
}

/**
 * Update logger state from settings.
 *
 * @param {object} settings - Gio.Settings object
 */
export function updateSettings(settings) {
    if (!settings) return;
    _debug = settings.get_boolean('debug');
    _logLevel = settings.get_int('loglevel');
    _logToFile = settings.get_boolean('logtofile');
    const path = settings.get_string('logfilepath');

    // A new path, or another try after a failure.
    if (path !== _logPath || !_logFile?.usable) _logFile = null;
    _logPath = path;
}

/**
 * Ensure log directory exists.
 *
 * @param {string} path - Absolute path
 */
function ensureLogDirectory(path) {
    const file = Gio.File.new_for_path(path);
    const parent = file.get_parent();
    if (parent && !parent.query_exists(null)) {
        try {
            parent.make_directory_with_parents(null);
        } catch (e) {
            console.error(`${_prefix} Failed to create log dir: ${e.message}`);
        }
    }
}

/**
 * Fail when a path holds something else than a log of this extension.
 *
 * @param {string} path - Absolute path
 * @param {string[]} allowed - States of the path that may be used
 * @returns {string} State of the path
 */
function requireState(path, allowed) {
    const state = logFileState(path, _prefix);
    if (!allowed.includes(state)) throw new Error(`${path} is not a log file of this extension`);
    return state;
}

/**
 * Choose the log file and keep an earlier log as `.old`. A file that is not a
 * log of this extension is left alone; nothing is logged to a file then.
 *
 * @returns {{path: string, usable: boolean}} The file and whether to write it.
 */
function openLogFile() {
    const path = resolveLogPath(_logPath, _prefix);
    const oldPath = `${path}.old`;
    try {
        const state = requireState(path, ['missing', 'empty', 'own']);
        requireState(oldPath, ['missing', 'empty', 'own']);

        if (state === 'own') {
            const oldFile = Gio.File.new_for_path(oldPath);
            Gio.File.new_for_path(path).move(oldFile, Gio.FileCopyFlags.OVERWRITE, null, null);
        }
        return { path, usable: true };
    } catch (e) {
        console.error(`${_prefix} Not logging to a file: ${e.message}`);
        return { path, usable: false };
    }
}

/**
 * Append a line to the log file. After a failure the file is not tried again
 * until the log settings change or the extension is enabled again.
 *
 * @param {string} line - Text to append
 */
function appendLogLine(line) {
    _logFile ??= openLogFile();
    if (!_logFile.usable) return;

    try {
        // Another file may have taken the path since the last line.
        requireState(_logFile.path, ['missing', 'empty', 'own']);
        ensureLogDirectory(_logFile.path);
        const stream = Gio.File.new_for_path(_logFile.path).append_to(Gio.FileCreateFlags.NONE, null);
        stream.write_all(`${line}\n`, null);
        stream.close(null);
    } catch (e) {
        _logFile.usable = false;
        console.error(`${_prefix} Not logging to a file: ${e.message}`);
    }
}

/**
 * Report a message. Warnings and errors always reach the journal. The other
 * levels and the log file need debug logging and the configured level.
 *
 * @param {string} msg - Message
 * @param {number} level - LogLevel
 */
function logMessage(msg, level) {
    const verbose = _debug && level >= _logLevel;
    if (!verbose && level < LogLevel.WARN) return;

    const output = `${new Date().toISOString()} ${LOG_LEVEL_NAMES[level]} ${_prefix} ${msg}`;

    if (level >= LogLevel.ERROR) console.error(output);
    else if (level === LogLevel.WARN) console.warn(output);
    else console.log(output);

    if (verbose && _logToFile) appendLogLine(output);
}

/**
 *
 * @param {string} msg - Message
 */
export function debug(msg) {
    logMessage(msg, LogLevel.DEBUG);
}
/**
 *
 * @param {string} msg - Message
 */
export function info(msg) {
    logMessage(msg, LogLevel.INFO);
}
/**
 *
 * @param {string} msg - Message
 */
export function warn(msg) {
    logMessage(msg, LogLevel.WARN);
}
/**
 *
 * @param {string} msg - Message
 */
export function error(msg) {
    logMessage(msg, LogLevel.ERROR);
}
