import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Slider from 'resource:///org/gnome/shell/ui/slider.js';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import * as Logger from '../logger.js';
import { setPercentLabel } from '../label.js';
import { MANAGED_CLASS, PanelSpacing, applySpacing, isInVerticalPanel } from '../panel-spacing.js';
import { getIndicatorPosition } from '../settings.js';

export const BrightnessPanelIndicator = GObject.registerClass(
    class BrightnessPanelIndicator extends PanelMenu.Button {
        _init(extension) {
            super._init(0.0, 'Brightness Restore', false);
            this._extension = extension;
            this._settings = extension._settings;

            // Dash to Panel pads the button; the box spaces its own content.
            const box = new St.BoxLayout({
                style_class: 'panel-status-menu-box',
            });
            box.add_style_class_name(MANAGED_CLASS);
            this._box = box;

            this._icon = new St.Icon({
                icon_name: 'display-brightness-symbolic',
                style_class: 'system-status-icon',
            });
            Logger.debug(`[PanelMenu] Icon created: ${this._icon}`);

            this._label = new St.Label({
                text: '...',
                y_align: Clutter.ActorAlign.CENTER,
            });
            Logger.debug(`[PanelMenu] Label created: ${this._label}`);

            box.add_child(this._icon);
            box.add_child(this._label);
            this.add_child(box);

            this._spacing = new PanelSpacing(Main.extensionManager, () => this._applySpacing());
            box.connectObject('notify::mapped', () => this._applySpacing(), this);
            this._applySpacing();
            Logger.debug('[PanelMenu] Children added to box and button.');

            this._sliderItem = new PopupMenu.PopupBaseMenuItem({
                activate: false,
            });

            this._slider = new Slider.Slider(0);
            this._slider.accessible_name = 'Brightness';

            this._slider.connect('notify::value', () => {
                this._extension._onSliderChanged(this._slider.value);
            });

            this._sliderItem.add_child(this._slider);
            this.menu.addMenuItem(this._sliderItem);

            // One slider per monitor when monitors are not synchronized.
            this._monitorSection = new PopupMenu.PopupMenuSection();
            this.menu.addMenuItem(this._monitorSection);
            this._monitorSliders = [];
            this._monitorCount = 0;
            this._sync = true;
            this._available = false;

            this._syncItem = new PopupMenu.PopupSwitchMenuItem('Sync monitors', true);
            this._syncItem.connect('toggled', (_item, state) => {
                this._extension._setSyncMonitors(state);
            });
            this.menu.addMenuItem(this._syncItem);

            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            const settingsItem = new PopupMenu.PopupMenuItem('Settings');
            settingsItem.connect('activate', () => {
                extension.openPreferences();
            });
            this.menu.addMenuItem(settingsItem);
            this.setAvailable(false);

            // The Shell hides only its own buttons on the lock screen.
            Main.sessionMode.connectObject('updated', () => this._syncVisible(), this);
        }

        _applySpacing() {
            if (!this._spacing) return;
            applySpacing(
                {
                    items: [this._icon, this._label],
                    boxes: [this._box],
                    pairs: [[this._icon, this._label]],
                },
                this._spacing.padding,
                isInVerticalPanel(this._box),
            );
        }

        destroy() {
            this._spacing?.destroy();
            this._spacing = null;
            super.destroy();
        }

        setAvailable(available) {
            this._available = available;
            this._syncVisible();
            this._applyLayout();
        }

        _syncVisible() {
            const visible = this._available && !Main.sessionMode.isLocked;
            if (!visible) this.menu.close();
            this.visible = visible;
        }

        /**
         * Show the monitors with adjustable brightness.
         *
         * @param {{name: string, value: number}[]} monitors - Active monitors.
         * @param {boolean} sync - Whether one slider adjusts all monitors.
         */
        setMonitors(monitors, sync) {
            this._monitorSection.removeAll();
            this._monitorSliders = [];
            this._monitorCount = monitors.length;
            this._sync = sync;
            this._syncItem.setToggleState(sync);

            monitors.forEach((monitor, index) => {
                const item = new PopupMenu.PopupBaseMenuItem({ activate: false });
                const box = new St.BoxLayout({ orientation: Clutter.Orientation.VERTICAL, x_expand: true });
                box.add_child(new St.Label({ text: monitor.name }));

                const slider = new Slider.Slider(Math.max(0, Math.min(1, monitor.value)));
                slider.accessible_name = `Brightness of ${monitor.name}`;
                slider.connect('notify::value', () => {
                    if (!this._updatingMonitor) this._extension._onMonitorSliderChanged(index, slider.value);
                });
                box.add_child(slider);
                item.add_child(box);
                this._monitorSection.addMenuItem(item);
                this._monitorSliders.push(slider);
            });

            this._applyLayout();
        }

        /**
         * Reflect a monitor's brightness in its slider.
         *
         * @param {number} index - Monitor position from setMonitors().
         * @param {number} value - Normalized brightness.
         */
        updateMonitor(index, value) {
            const slider = this._monitorSliders[index];
            if (!slider || Math.abs(slider.value - value) <= 0.01) return;
            this._updatingMonitor = true;
            slider.value = value;
            this._updatingMonitor = false;
        }

        _applyLayout() {
            const multiple = this._monitorCount > 1;
            this._sliderItem.visible = this._available && (!multiple || this._sync);
            this._monitorSection.actor.visible = this._available && multiple && !this._sync;
            this._syncItem.visible = this._available && multiple;
        }

        update(percent, valueNormalized) {
            setPercentLabel(this._label, percent);

            if (Math.abs(this._slider.value - valueNormalized) > 0.01) {
                this._slider.value = valueNormalized;
            }
        }

        ensurePosition() {
            const pos = getIndicatorPosition(this._settings);
            const parent = this.get_parent();
            if (!parent) return;

            const children = parent.get_children();
            if (pos === 'left') {
                parent.set_child_at_index(this, 0);
            } else {
                parent.set_child_at_index(this, children.length - 1);
            }
        }
    },
);
