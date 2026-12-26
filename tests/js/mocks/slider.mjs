import { Actor } from './actor.mjs';

export class Slider extends Actor {
    constructor(value) {
        super();
        this._value = value;
    }

    get value() {
        return this._value;
    }

    set value(value) {
        this._value = value;
        this.emit('notify::value');
    }
}
