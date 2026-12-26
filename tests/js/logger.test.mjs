// The log file path is free text from the preferences. A file that this
// extension did not write must never be renamed, overwritten or appended to.
// Warnings and errors are always in the journal.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';

import { DIRECTORY, FIFO, files, readOnly, resetFiles, unreadable } from './mocks/file-system.mjs';
import { FakeSettings } from './fake-settings.mjs';

import { logFileState, resolveLogPath } from '../../extension/library/log-file.js';
import * as Logger from '../../extension/library/logger.js';

const NAME = 'Brightness Restore';
const DEFAULT_PATH = '/nonexistent-cache/brightness_restore.log';
const OWN = '2026-12-01T10:00:00.000Z [INFO] Brightness Restore Enabling Brightness Restore...\n';
const realConsole = { log: console.log, warn: console.warn, error: console.error };
let journal = [];

/**
 * Point the logger at fresh settings, as enabling the extension does.
 *
 * @param {object} values - Log settings.
 * @returns {FakeSettings} The settings.
 */
function configure(values) {
    const settings = new FakeSettings({ debug: true, loglevel: 1, logtofile: true, ...values });
    Logger.init(NAME);
    Logger.updateSettings(settings);
    return settings;
}

const atLevel = level => journal.filter(([l]) => l === level).map(([, text]) => text);

beforeEach(() => {
    // A new path makes the logger forget the file of the test before.
    resetFiles();
    configure({ logfilepath: '/reset', debug: false });
    journal = [];
    for (const level of Object.keys(realConsole)) console[level] = text => journal.push([level, text]);
});

afterEach(() => Object.assign(console, realConsole));

describe('journal', () => {
    test('warnings and errors are reported whatever the log settings', () => {
        for (const values of [{ debug: false }, { debug: false, loglevel: 4 }, { debug: true, loglevel: 4 }]) {
            journal = [];
            configure({ logtofile: false, ...values });
            Logger.warn('a warning');
            Logger.error('an error');
            assert.equal(atLevel('warn').length, 1);
            assert.match(atLevel('warn')[0], /Brightness Restore a warning$/);
            assert.equal(atLevel('error').length, 1);
            assert.match(atLevel('error')[0], /Brightness Restore an error$/);
        }
    });

    test('other messages need debug logging and the log level', () => {
        configure({ debug: false, loglevel: 0 });
        Logger.info('hidden');
        Logger.debug('hidden');
        configure({ debug: true, loglevel: 2 });
        Logger.debug('hidden');
        assert.deepEqual(journal, []);
        Logger.info('shown');
        assert.equal(atLevel('log').length, 1);
    });

    test('without debug logging nothing is written to a file', () => {
        configure({ debug: false });
        Logger.error('an error');
        assert.deepEqual([...files.keys()], ['/']);
    });

    test('with the log file switched off, debug logging reaches the journal only', () => {
        configure({ logtofile: false });
        Logger.info('one');
        Logger.error('two');
        assert.equal(journal.length, 2);
        assert.deepEqual([...files.keys()], ['/']);
    });
});

describe('log file', () => {
    test('messages are written to the default file', () => {
        configure({});
        Logger.info('one');
        Logger.info('two');
        assert.match(files.get(DEFAULT_PATH), /^\S+Z \[INFO\] Brightness Restore one\n\S+Z \[INFO\] Brightness Restore two\n$/);
    });

    test('an earlier log is kept once as .old', () => {
        resetFiles({ '/logs': DIRECTORY, '/logs/b.log': `${OWN}earlier\n`, '/logs/b.log.old': `${OWN}older\n` });
        configure({ logfilepath: '/logs/b.log' });
        Logger.info('new');
        assert.equal(files.get('/logs/b.log.old'), `${OWN}earlier\n`);
        assert.match(files.get('/logs/b.log'), /^\S+ \[INFO\] Brightness Restore new\n$/);
    });

    const foreign = {
        'a document': 'Dear reader,\n',
        'the log of another program': '2026-12-01T10:00:00.000Z [INFO] Caffeine started\n',
        'a text that quotes a log line later': `Notes\n${OWN}`,
        'a FIFO': FIFO,
    };
    for (const [what, content] of Object.entries(foreign)) {
        for (const suffix of ['', '.old']) {
            test(`${what} at the path${suffix} is left alone and reported once`, () => {
                resetFiles({ '/home': DIRECTORY, [`/home/notes${suffix}`]: content });
                configure({ logfilepath: '/home/notes' });
                Logger.info('one');
                Logger.info('two');
                assert.equal(files.get(`/home/notes${suffix}`), content);
                assert.deepEqual([...files.keys()], ['/', '/home', `/home/notes${suffix}`]);
                assert.equal(atLevel('error').length + atLevel('warn').length, 1);
                assert.match([...atLevel('error'), ...atLevel('warn')][0], /\/home\/notes/);
                assert.equal(atLevel('log').length, 2, 'messages still reach the journal');
            });
        }
    }

    test('an empty file at the path is written and not renamed', () => {
        resetFiles({ '/home': DIRECTORY, '/home/notes': '' });
        configure({ logfilepath: '/home/notes' });
        Logger.info('one');
        assert.match(files.get('/home/notes'), /^\S+ \[INFO\] Brightness Restore one\n$/);
        assert.equal(files.has('/home/notes.old'), false);
    });

    test('an empty file at the path.old does not stop the log and takes the earlier one', () => {
        for (const earlier of ['', `${OWN}earlier\n`]) {
            resetFiles({ '/home': DIRECTORY, '/home/b.log.old': '', ...(earlier && { '/home/b.log': earlier }) });
            configure({ logfilepath: '/reset' });
            configure({ logfilepath: '/home/b.log' });
            Logger.info('one');
            assert.equal(files.get('/home/b.log.old'), earlier);
            assert.match(files.get('/home/b.log'), /^\S+ \[INFO\] Brightness Restore one\n$/);
        }
        assert.deepEqual([...atLevel('error'), ...atLevel('warn')], []);
    });

    for (const [what, content] of Object.entries(foreign)) {
        test(`${what} that takes the path during the session is left alone and reported once`, () => {
            configure({ logfilepath: '/home/b.log' });
            Logger.info('one');
            files.set('/home/b.log', content);
            Logger.info('two');
            Logger.info('three');
            assert.equal(files.get('/home/b.log'), content);
            assert.equal(files.has('/home/b.log.old'), false);
            assert.equal(atLevel('error').length + atLevel('warn').length, 1);
            assert.equal(atLevel('log').length, 3);
        });
    }

    test('a log cleared during the session is started again, the earlier one kept', () => {
        resetFiles({ '/home': DIRECTORY, '/home/b.log': `${OWN}earlier\n` });
        configure({ logfilepath: '/home/b.log' });
        Logger.info('one');
        files.delete('/home/b.log');
        Logger.info('two');
        Logger.info('three');
        assert.match(files.get('/home/b.log'), /^\S+ \[INFO\] Brightness Restore two\n\S+ \[INFO\] Brightness Restore three\n$/);
        assert.equal(files.get('/home/b.log.old'), `${OWN}earlier\n`);
    });

    test('a file that cannot be read is left alone', () => {
        resetFiles({ '/home': DIRECTORY, '/home/notes': OWN });
        unreadable.add('/home/notes');
        configure({ logfilepath: '/home/notes' });
        Logger.info('one');
        assert.equal(files.get('/home/notes'), OWN);
        assert.equal(files.has('/home/notes.old'), false);
    });

    test('a missing folder is created', () => {
        configure({ logfilepath: '/home/logs/today/b.log' });
        Logger.info('one');
        assert.match(files.get('/home/logs/today/b.log'), /one\n$/);
    });

    test('once the other file is gone, a change of the log settings starts the log', () => {
        resetFiles({ '/home': DIRECTORY, '/home/notes': 'mine' });
        const settings = configure({ logfilepath: '/home/notes' });
        Logger.info('one');
        files.delete('/home/notes');
        Logger.updateSettings(settings);
        Logger.info('two');
        assert.match(files.get('/home/notes'), /^\S+ \[INFO\] Brightness Restore two\n$/);
    });

    test('a corrected path is used at once', () => {
        resetFiles({ '/home': DIRECTORY, '/home/notes': 'mine' });
        const settings = configure({ logfilepath: '/home/notes' });
        Logger.info('one');
        settings.set_string('logfilepath', '/home/b.log');
        Logger.updateSettings(settings);
        Logger.info('two');
        assert.match(files.get('/home/b.log'), /two\n$/);
        assert.equal(files.get('/home/notes'), 'mine');
    });

    test('changing the log level or disabling and enabling keeps one log', () => {
        const settings = configure({ logfilepath: '/home/b.log' });
        Logger.info('one');
        settings.set_int('loglevel', 0);
        Logger.updateSettings(settings);
        Logger.info('two');
        assert.equal(files.get('/home/b.log').split('\n').length, 3);
        assert.equal(files.has('/home/b.log.old'), false);
    });

    test('a failing write is reported once', () => {
        configure({ logfilepath: '/home/b.log' });
        readOnly.add('/home/b.log');
        for (let i = 0; i < 5; i++) Logger.info(`line ${i}`);
        assert.equal(atLevel('error').length + atLevel('warn').length, 1);
        assert.equal(atLevel('log').length, 5);
    });
});

describe('path rules shared with the preferences', () => {
    test('empty, absolute, home-relative and directory paths', () => {
        resetFiles({ '/var/logs': DIRECTORY });
        assert.equal(resolveLogPath('', NAME), DEFAULT_PATH);
        assert.equal(resolveLogPath('  ', NAME), DEFAULT_PATH);
        assert.equal(resolveLogPath('/a/b.log', NAME), '/a/b.log');
        assert.equal(resolveLogPath('b.log', NAME), '/nonexistent-home/b.log');
        assert.equal(resolveLogPath('/var/logs/', NAME), '/var/logs/brightness_restore.log');
    });

    test('only a file with our log lines is ours', () => {
        resetFiles({ '/d': DIRECTORY, '/own': OWN, '/empty': '', '/foreign': 'text\n', '/fifo': FIFO, '/secret': OWN });
        unreadable.add('/secret');
        const expected = { '/own': 'own', '/empty': 'empty', '/missing': 'missing' };
        for (const path of ['/own', '/empty', '/missing', '/foreign', '/fifo', '/d', '/secret']) {
            assert.equal(logFileState(path, NAME), expected[path] ?? 'foreign', path);
        }
    });
});
