// Minimal GObject-style signal support.
export class Signals {
    connect(name, callback) {
        this._handlers ??= new Map();
        Signals._nextId = (Signals._nextId ?? 0) + 1;
        this._handlers.set(Signals._nextId, { name, callback });
        return Signals._nextId;
    }

    // The last argument owns the handlers; destroying it removes them.
    connectObject(...args) {
        const owner = args.length % 2 === 1 ? args.at(-1) : null;
        for (let i = 0; i + 1 < args.length; i += 2) {
            const id = this.connect(args[i], args[i + 1]);
            this._handlers.get(id).owner = owner;
        }
    }

    _dropDestroyedOwners() {
        for (const [id, { owner }] of this._handlers ?? []) {
            if (owner?.destroyed) this._handlers.delete(id);
        }
    }

    disconnect(id) {
        if (!this._handlers?.delete(id)) throw new Error(`Unknown handler ${id}`);
    }

    emit(name, ...args) {
        this._dropDestroyedOwners();
        for (const { name: n, callback } of [...(this._handlers?.values() ?? [])]) {
            if (n === name) callback(this, ...args);
        }
    }

    handlerCount() {
        this._dropDestroyedOwners();
        return this._handlers?.size ?? 0;
    }
}
