## v12

- No changes in behaviour since version 9.
- First version that is also published on GitHub.
- The About page no longer has a row for reporting issues.

## v11

- No changes in behaviour since version 9.

## v10

- No changes in behaviour since version 9.

## v9

- Unlocking the screen no longer restores an older brightness: the extension stays enabled on the lock screen, and a change made there or just before locking is kept.
- The idle timeout does not run on the lock screen and never blanks it.
- The Quick Settings indicator is also shown on the lock screen.
- Idle Duration uses GNOME Shell's own idle detection instead of checking every second. Applications that keep the screen on, such as video players and Caffeine, now hold the timeout.
- A blanked screen wakes at once on input, and the end of a video no longer wakes it.
- GNOME 49.3 and later: a brightness change in the first second after login is kept.
- Monitors that report the same serial number are told apart by connector. Their saved brightness is not carried over: they start once at the last used brightness.
- A monitor with few backlight steps no longer gets its brightness restored again and again.
- The log file is written, rotated or cleared only when it is a log of this extension, so a wrong path in the preferences cannot damage another file.
- Log File Path takes effect when it is applied. Clear Log File reports a file that is not a log of this extension and leaves it.
- Warnings and errors always go to the journal, also without debug mode.
- Monitor names with characters such as & or < are shown correctly in the preferences.
- The Update Interval preference is removed: it had no effect.

## v8

- Settings notifications that do not change a value, such as the one every running session receives after a system dconf update, no longer start the screen test or repeat other setting actions.
- GNOME 50: the screen-off overlay works again; it no longer passes a chrome parameter that GNOME 50 removed.
- The pointer is hidden and shown only on a state change, so a repeated hide no longer leaves it hidden after the screen wakes.

## v7

- Quick Settings placement: Left puts the readout first, Right (default) puts it next to the battery; the former "default" means Right. The indicator is no longer wrapped in an empty icon.
- Follow Dash to Panel's Status Item Spacing when it is active (shared `panel-spacing.js`).

## v6

- Remember brightness per monitor on GNOME 49 and later and restore it on login and when monitors are connected; new monitors start at the last used brightness.
- Add a Sync Monitors switch: one slider keeps the monitors' relative brightness, or one slider per monitor in preferences and the standalone menu.

## v4.0.3

- Add automatic builds and tagged ZIP/Debian releases.

## v4.0.2

- Add automatic builds and tagged ZIP/Debian releases.

# Changelog

## v4 (2026-04-13 - 2026-04-16) - ICON REFRESH & SCREEN CONTROL

> **ICON REFRESH & SCREEN CONTROL**

- Add the new extension icon asset for the next release cycle.
- Add Idle Screen Timeout settings and runtime screen-off actions.
- Add 10-second timeout option for fast testing from preferences.
- Add manual Screen Control test path handled by the shell process.
- Fix overlay and D-Bus wake/sleep behavior to avoid freezes and delayed triggers.

## v3 (2026-01-29) - PREFERENCES & LOGGING REFINEMENTS

> **PREFERENCES & LOGGING REFINEMENTS**

- Attach the first real PreferencesPage to the window (avoids Adw warnings without dummy pages).
- Logging UI: Open Log Folder + Clear Log File actions (shown only when debug + file logging enabled).
- Log file path resolution now respects custom paths and defaults to cache directory when empty.

## v2 (2026-01-28) - DUAL MODES & ROBUSTNESS

> **Major Update: Flexible UI & Robust Hardware Support**

- **Dual UI Modes**:
  - **Quick Settings (Default)**: Integrated seamlessly into the status area pill (no slider, clean look).
  - **Standalone**: Classic panel button with slider menu for direct control.
- **Hybrid Hardware/Software Control**:
  - Prioritizes `org.gnome.SettingsDaemon.Power` (DBus) for hardware control.
  - Automatically falls back to `Main.brightnessManager` (Software) if hardware is unavailable.
- **Preferences Refinement**:
  - Reordered settings for better usability.
  - Conditional visibility for position settings based on selected style.
- **Conditional Watchdog**:
  - Background monitoring process now **only** runs when "Debug Mode" is enabled.
- **Robustness**: Fixed linting issues and duplicate code paths.
- **Cleanup**: Removed unused artifacts and legacy battery/power components.
- **Refactor**: Split monolithic UI logic into focused indicator modules for maintainability.

## v1 (2026-01-26) - INITIAL RELEASE

> **BRIGHTNESS RESTORE**

- **Persistence**: Automatically remembers visual brightness level across reboots.
- **Architecture**: Syncs directly with Gnome Shell's brightnessManager.
- **UI**: Simple panel indicator with position control.
- **Settings**: Refactored "Beautiful" settings menu with Debug/Logging capabilities.
