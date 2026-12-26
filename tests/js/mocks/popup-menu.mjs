import { Actor } from './actor.mjs';

export class Menu {
    constructor() {
        this.items = [];
        this.isOpen = false;
    }

    addMenuItem(item) {
        this.items.push(item);
    }

    open() {
        this.isOpen = true;
    }

    close() {
        this.isOpen = false;
    }
}

export class PopupBaseMenuItem extends Actor {}
export class PopupMenuItem extends Actor {}
export class PopupSeparatorMenuItem extends Actor {}

export class PopupMenuSection extends Menu {
    constructor() {
        super();
        this.actor = new Actor();
    }

    removeAll() {
        for (const item of this.items) item.destroy();
        this.items = [];
    }
}

export class PopupSwitchMenuItem extends Actor {
    constructor(text, state) {
        super();
        this.text = text;
        this.state = state;
    }

    setToggleState(state) {
        this.state = state;
    }

    // Simulates the user clicking the switch.
    toggle() {
        this.state = !this.state;
        this.emit('toggled', this.state);
    }
}
