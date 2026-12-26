import { Actor } from './actor.mjs';
import { Menu } from './popup-menu.mjs';

export class Button extends Actor {
    constructor(...args) {
        super();
        this._init(...args);
    }

    _init() {
        this.menu = new Menu();
    }
}
