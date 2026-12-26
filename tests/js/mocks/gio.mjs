// Gio mock; tests replace DBusProxy.factory to control the D-Bus backend.
import { File, FileType } from './file-system.mjs';
import { Signals } from './signals.mjs';

class DBusProxy {
    constructor(props) {
        return DBusProxy.factory(props);
    }
}
DBusProxy.factory = () => {
    throw new Error('No D-Bus in tests');
};

// Dash to Panel's settings as seen through its schema directory; tests set
// `status-icon-padding` with set().
class DashToPanelSettings extends Signals {
    reset() {
        this.values = { 'status-icon-padding': -1, 'panel-positions': '{}' };
        this._handlers = new Map();
    }

    get_int(key) {
        return this.values[key];
    }

    set(key, value) {
        this.values[key] = value;
        this.emit(`changed::${key}`);
    }
}
export const dashToPanelSettings = new DashToPanelSettings();
dashToPanelSettings.reset();

const DTP_SCHEMA = 'org.gnome.shell.extensions.dash-to-panel';
const schemaSource = {
    lookup: id => (id === DTP_SCHEMA ? { has_key: key => key in dashToPanelSettings.values } : null),
};
const SettingsSchemaSource = {
    get_default: () => ({ lookup: () => null }),
    new_from_directory: () => schemaSource,
};

class Settings {
    constructor({ settings_schema: schema }) {
        if (!schema) throw new Error('No schema');
        return dashToPanelSettings;
    }
}

export default {
    Settings,
    SettingsSchemaSource,
    DBusProxy,
    DBus: { session: {} },
    DBusProxyFlags: { NONE: 0 },
    DBusCallFlags: { NONE: 0 },
    File,
    FileType,
    FileCopyFlags: { NONE: 0, OVERWRITE: 1 },
    FileCreateFlags: { NONE: 0 },
    FileQueryInfoFlags: { NONE: 0 },
};
