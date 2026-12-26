# Brightness Restore (modified version)

<!-- GNOME-SHELL-VERSIONS-START --> [![GNOME 45-50](https://img.shields.io/badge/GNOME-45--50-blue.svg)](https://www.gnome.org/) <!-- GNOME-SHELL-VERSIONS-END -->
[![License: GPL v3 or later](https://img.shields.io/badge/License-GPLv3%2B-blue.svg)](../LICENSE)

A modified version of [Brightness Restore](https://github.com/DarkPhilosophy/brightness-restore), a GNOME Shell extension
that saves the screen brightness and restores it at login.

This repository is a published copy. It takes no issues or contributions.

## What is different

- On GNOME 49 and later, each monitor has its own saved brightness. It is restored at login and when the monitor is
  connected.
- One slider changes all monitors and keeps their relative brightness, or each monitor has its own slider.
- The indicator and slider are hidden while the brightness cannot be controlled, and an invalid reading never replaces
  the saved value.
- Unlocking the screen does not bring back an older brightness.
- The idle timeout uses GNOME's own idle detection, so video players and other programs that keep the screen on hold it.
- The log is written only to a file that is a log of this extension.

## Installation

Download the package and `SHA256SUMS` from the
[latest release](https://github.com/tiagosantosvdl/gnome-shell-extension-brightness-restore/releases/latest), and check it with
`sha256sum --check --ignore-missing SHA256SUMS`.

- **Debian and Ubuntu:** `sudo apt install ./gnome-shell-extension-brightness-restore-tiagosantosvdl_<version>_all.deb`
- **Other distributions:** run
  `gnome-extensions install gnome-shell-extension-brightness-restore-tiagosantosvdl_<version>.zip`

This version uses the settings of the original Brightness Restore, so disable the original first. Log out and back in, then run:

```sh
gnome-extensions disable brightness-restore@DarkPhilosophy
gnome-extensions enable brightness-restore@tiagosantosvdl.github.io
```

## Use

```sh
gnome-extensions prefs brightness-restore@tiagosantosvdl.github.io
```

| Setting | Default | Meaning |
| --- | --- | --- |
| Restore on Startup | on | Restore the saved brightness at login and, on GNOME 49 and later, when a monitor is connected |
| Sync Monitors | on | One slider for all monitors; off: one slider for each |
| Indicator Style | Quick Settings | A percentage in the Quick Settings area, or a standalone menu with a slider |
| Indicator Position | right | Place in the Quick Settings area: first (left) or next to the battery (right) |
| Enable Idle Timeout | off | Blank the screen after Idle Duration (five minutes) without input |
| Timeout Action | overlay | Cover the screen in black, or switch the display off (`dbus`) |

The extension uses the brightness control that GNOME offers. It cannot control a monitor that GNOME cannot control. GNOME
45 to 48 offer one value, for the built-in screen.

Messages are in the journal. With Enable Debug Mode on, there are more, also in `~/.cache/brightness_restore.log`:

```sh
journalctl --user --boot --grep 'Brightness Restore'
```

## Build from source

On Debian and Ubuntu:

```sh
sudo apt install git libglib2.0-bin make nodejs python3 dpkg-dev
git clone https://github.com/tiagosantosvdl/gnome-shell-extension-brightness-restore.git
cd gnome-shell-extension-brightness-restore
make release
```

The packages are written to `dist/`.

## Credits and license

Brightness Restore is by [DarkPhilosophy and contributors](https://github.com/DarkPhilosophy/brightness-restore).

Licensed under [GPL-3.0-or-later](../LICENSE). [NOTICE](../NOTICE) lists the authors, the changes and the licenses of the
parts. The [changelog](CHANGELOG.md) lists the changes by version.
