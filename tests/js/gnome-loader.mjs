// Module hooks: GNOME imports resolve to mocks; extension sources load as ES modules.
const MOCKS = {
    'gi://GLib': 'glib.mjs',
    'gi://Gio': 'gio.mjs',
    'gi://GObject': 'gobject.mjs',
    'gi://St': 'st.mjs',
    'gi://Clutter': 'clutter.mjs',
    'resource:///org/gnome/shell/extensions/extension.js': 'extension.mjs',
    'resource:///org/gnome/shell/misc/config.js': 'config.mjs',
    'resource:///org/gnome/shell/ui/main.js': 'main.mjs',
    'resource:///org/gnome/shell/ui/quickSettings.js': 'quick-settings.mjs',
    'resource:///org/gnome/shell/ui/panelMenu.js': 'panel-menu.mjs',
    'resource:///org/gnome/shell/ui/popupMenu.js': 'popup-menu.mjs',
    'resource:///org/gnome/shell/ui/slider.js': 'slider.mjs',
};

export function resolve(specifier, context, next) {
    if (specifier.startsWith('gi://') || specifier.startsWith('resource://')) {
        const file = MOCKS[specifier];
        if (!file) throw new Error(`No mock for ${specifier}`);
        return { url: new URL(`./mocks/${file}`, import.meta.url).href, shortCircuit: true };
    }
    return next(specifier, context);
}

export function load(url, context, next) {
    if (url.includes('/extension/') && url.endsWith('.js')) {
        return next(url, { ...context, format: 'module' });
    }
    return next(url, context);
}
