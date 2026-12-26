import { Actor } from './actor.mjs';
import { Signals } from './signals.mjs';
import { FakeBrightnessManager } from './brightness-manager.mjs';
import { PACKAGE_VERSION } from './config.mjs';

export let brightnessManager = new FakeBrightnessManager();

export function setBrightnessManager(manager) {
    brightnessManager = manager;
}

// GNOME 50 Quick Settings icon area: privacy icons, then (external icons
// inserted before) GNOME's own icons, with the system (battery) indicator last.
export const quickSettings = {
    reset({ withSystem = true } = {}) {
        this._indicators = new Actor({ name: 'indicators' });
        for (const name of ['camera', 'brightness', 'network', 'volume']) {
            const actor = new Actor({ name });
            this._indicators.add_child(actor);
            this[`_${name}`] = actor;
        }
        this._system = withSystem ? new Actor({ name: 'system' }) : null;
        if (this._system) this._indicators.add_child(this._system);
    },
    addExternalIndicator(indicator) {
        this._indicators.insert_child_below(indicator, this._brightness);
    },
    order() {
        return this._indicators.get_children().map(c => c.name ?? 'extension');
    },
};
quickSettings.reset();

export const panel = {
    statusArea: { quickSettings },
    addToStatusArea() {},
};

// Chrome tracking of ui/layout.js: the actor joins uiGroup before its
// parameters are checked and unknown parameters throw. GNOME 50 removed
// affectsInputRegion. A trackFullscreen actor follows fullscreen windows.
class LayoutManager extends Actor {
    constructor() {
        super();
        this.reset();
    }

    reset() {
        this.uiGroup = new Actor({ name: 'uiGroup' });
        this.tracked = [];
        this.inFullscreen = false;
    }

    addTopChrome(actor, params = {}) {
        this.uiGroup.add_child(actor);
        const known = ['trackFullscreen', 'affectsStruts'];
        if (parseInt(PACKAGE_VERSION) < 50) known.push('affectsInputRegion');
        for (const prop in params) {
            if (!known.includes(prop)) throw new Error(`Unrecognized parameter "${prop}"`);
        }
        this.tracked.push({ actor, params });
        this._updateVisibility();
    }

    removeChrome(actor) {
        this.uiGroup.remove_child(actor);
        this.tracked = this.tracked.filter(data => data.actor !== actor);
    }

    setFullscreen(inFullscreen) {
        this.inFullscreen = inFullscreen;
        this._updateVisibility();
    }

    _updateVisibility() {
        for (const { actor, params } of this.tracked) {
            if (params.trackFullscreen) actor.visible = !this.inFullscreen;
        }
    }
}

export const layoutManager = new LayoutManager();

// Session mode: locked is 'unlock-dialog'. The Shell emits 'updated' for other
// changes too.
class SessionMode extends Signals {
    constructor() {
        super();
        this.reset();
    }

    reset() {
        this._handlers = new Map();
        this.isLocked = false;
    }

    setLocked(isLocked) {
        this.isLocked = isLocked;
        this.emit('updated');
    }
}

export const sessionMode = new SessionMode();

// Extension manager: only Dash to Panel's state matters to the shared spacing.
// set() switches it; state 1 is ACTIVE.
class ExtensionManager extends Signals {
    constructor() {
        super();
        this.extensions = new Map();
    }

    lookup(uuid) {
        return this.extensions.get(uuid);
    }

    set(uuid, extension) {
        if (extension) this.extensions.set(uuid, { uuid, ...extension });
        else this.extensions.delete(uuid);
        this.emit('extension-state-changed', this.extensions.get(uuid) ?? { uuid });
    }
}

export const extensionManager = new ExtensionManager();
