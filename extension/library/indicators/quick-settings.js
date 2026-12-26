import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

import * as Logger from '../logger.js';
import { setPercentLabel } from '../label.js';
import { MANAGED_CLASS, PanelSpacing, applySpacing, isInVerticalPanel } from '../panel-spacing.js';
import { getIndicatorPosition } from '../settings.js';

export class BrightnessQuickSettingsIndicator {
    constructor(extension) {
        this._extension = extension;
        this._settings = extension._settings;

        // Icon and percentage sit directly in the indicator box, like GNOME's
        // battery; the box spaces them itself (shared Dash to Panel spacing).
        this._indicator = new QuickSettings.SystemIndicator();
        this._indicator.add_style_class_name(MANAGED_CLASS);

        this._icon = new St.Icon({
            icon_name: 'display-brightness-symbolic',
            style_class: 'system-status-icon',
        });

        this._label = new St.Label({
            y_align: Clutter.ActorAlign.CENTER,
            text: '...',
            style_class: 'brightness-label',
        });

        this._indicator.add_child(this._icon);
        this._indicator.add_child(this._label);

        this._spacing = new PanelSpacing(Main.extensionManager, () => this._applySpacing());
        this._indicator.connectObject(
            'notify::allocation',
            () => this._ensurePosition(),
            'notify::mapped',
            () => this._applySpacing(),
            this,
        );

        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);
        Logger.debug('[QuickSettings] Indicator added to external indicators.');

        this._ensurePosition();
        this._applySpacing();
        this.setAvailable(false);
    }

    setAvailable(available) {
        this._indicator.visible = available;
    }

    _applySpacing() {
        if (!this._indicator) return;
        applySpacing(
            {
                items: [this._icon, this._label],
                boxes: [this._indicator],
                pairs: [[this._icon, this._label]],
            },
            this._spacing.padding,
            isInVerticalPanel(this._indicator),
        );
    }

    update(percent, _valueNormalized) {
        setPercentLabel(this._label, percent);
    }

    destroy() {
        this._spacing?.destroy();
        this._spacing = null;
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }

    ensurePosition() {
        this._ensurePosition();
    }

    _ensurePosition() {
        if (!this._indicator) return;
        const actor = this._indicator;
        const parent = actor.get_parent();
        if (!parent) return;
        const children = parent.get_children();

        if (getIndicatorPosition(this._settings) === 'left') {
            if (children[0] !== actor) parent.set_child_below_sibling(actor, null);
            return;
        }

        // Right: directly before GNOME's system indicator (battery), which is
        // last; without it, at the end. `_system` is private Shell API (GNOME 45-50).
        const system = Main.panel.statusArea.quickSettings?._system;
        if (system && system !== actor && system.get_parent() === parent) {
            if (children[children.indexOf(system) - 1] !== actor) parent.set_child_below_sibling(actor, system);
        } else if (children.at(-1) !== actor) {
            parent.set_child_above_sibling(actor, null);
        }
    }
}
