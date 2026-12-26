// In-memory files for the GLib and Gio mocks. `files` maps a path to its text,
// to DIRECTORY, or to FIFO (opening a FIFO without a writer never returns).
export const DIRECTORY = Symbol('directory');
export const FIFO = Symbol('fifo');
export const files = new Map();
// Paths whose writes fail, as on a full or read-only file system.
export const readOnly = new Set();
// Paths this user may not read.
export const unreadable = new Set();
export const FileType = { UNKNOWN: 0, REGULAR: 1, DIRECTORY: 2, SYMBOLIC_LINK: 3, SPECIAL: 4 };

export const isDirectory = path => files.get(path.replace(/(.)\/$/, '$1')) === DIRECTORY;

export function resetFiles(entries = {}) {
    files.clear();
    readOnly.clear();
    unreadable.clear();
    files.set('/', DIRECTORY);
    for (const [path, content] of Object.entries(entries)) files.set(path, content);
}

export class File {
    constructor(path) {
        this._path = path;
    }

    static new_for_path(path) {
        return new File(path);
    }

    get_path() {
        return this._path;
    }

    get_parent() {
        if (this._path === '/') return null;
        return new File(this._path.slice(0, this._path.lastIndexOf('/')) || '/');
    }

    query_exists() {
        return files.has(this._path);
    }

    _content() {
        if (!files.has(this._path)) throw new Error(`${this._path}: No such file or directory`);
        return files.get(this._path);
    }

    query_info() {
        const content = this._content();
        const text = typeof content === 'string';
        return {
            get_file_type: () => (text ? FileType.REGULAR : content === DIRECTORY ? FileType.DIRECTORY : FileType.SPECIAL),
            get_size: () => (text ? Buffer.byteLength(content) : 0),
        };
    }

    make_directory_with_parents() {
        for (let file = this; file; file = file.get_parent()) files.set(file._path, DIRECTORY);
    }

    read() {
        const content = this._content();
        if (typeof content !== 'string') throw new Error(`${this._path}: opened a directory or a FIFO`);
        if (unreadable.has(this._path)) throw new Error(`${this._path}: Permission denied`);
        return {
            read_bytes: count => ({ toArray: () => new Uint8Array(Buffer.from(content).subarray(0, count)) }),
            close() {},
        };
    }

    append_to() {
        const content = files.get(this._path) ?? '';
        if (typeof content !== 'string') throw new Error(`${this._path}: opened a directory or a FIFO`);
        if (readOnly.has(this._path)) throw new Error(`${this._path}: No space left on device`);
        if (files.get(this.get_parent().get_path()) !== DIRECTORY) throw new Error(`${this._path}: No such file or directory`);
        return {
            write_all: text => files.set(this._path, (files.get(this._path) ?? '') + text),
            close() {},
        };
    }

    move(target, flags) {
        const content = this._content();
        if (files.has(target._path) && !(flags & 1)) throw new Error(`${target._path}: exists`);
        files.set(target._path, content);
        files.delete(this._path);
    }

    delete() {
        this._content();
        files.delete(this._path);
    }
}
