// Screen-off overlay across the declared Shell versions. GNOME 50's layout
// manager rejects the affectsInputRegion chrome parameter that 45-49 take.
// The overlay must cover the screen until it is hidden, leave nothing
// behind, and give the cursor back.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import { setVersion } from './mocks/config.mjs';
import * as Main from './mocks/main.mjs';

import { destroyOverlay, hideOverlay, isOverlayVisible, showOverlay } from '../../extension/library/indicators/screen-off-overlay.js';

const { layoutManager } = Main;
let inhibitors = 0;
let unbalanced = 0;

beforeEach(() => {
    setVersion('50.1');
    layoutManager.reset();
    inhibitors = 0;
    unbalanced = 0;
    globalThis.backend = {
        get_cursor_tracker: () => ({
            inhibit_cursor_visibility: () => inhibitors++,
            // Mutter logs a critical for an uninhibit without an inhibit.
            uninhibit_cursor_visibility: () => (inhibitors > 0 ? inhibitors-- : unbalanced++),
        }),
    };
});

afterEach(() => {
    destroyOverlay();
    delete globalThis.backend;
});

test('GNOME 50: the overlay is shown above everything and the cursor hidden', () => {
    showOverlay();
    assert.equal(isOverlayVisible(), true);
    assert.equal(layoutManager.uiGroup.get_children().length, 1);
    assert.deepEqual(layoutManager.tracked.map(data => data.params), [{ trackFullscreen: true }]);
    assert.equal(inhibitors, 1);
});

test('GNOME 45-49: the overlay stays out of the X11 input region', () => {
    for (const version of ['45.0', '48.2', '49.4']) {
        setVersion(version);
        showOverlay();
        assert.equal(isOverlayVisible(), true, version);
        assert.deepEqual(
            layoutManager.tracked.map(data => data.params),
            [{ trackFullscreen: true, affectsInputRegion: false }],
            version,
        );
        hideOverlay();
    }
});

test('hiding removes the overlay and shows the cursor', () => {
    showOverlay();
    hideOverlay();
    assert.equal(isOverlayVisible(), false);
    assert.equal(layoutManager.uiGroup.get_children().length, 0);
    assert.equal(layoutManager.tracked.length, 0);
    assert.equal(inhibitors, 0);
});

test('two requests and one wake leave the cursor visible', () => {
    showOverlay();
    showOverlay();
    hideOverlay();
    assert.equal(inhibitors, 0);
    assert.equal(layoutManager.uiGroup.get_children().length, 0);
});

test('hiding an overlay that is not shown does not touch the cursor', () => {
    hideOverlay();
    showOverlay();
    hideOverlay();
    hideOverlay();
    destroyOverlay();
    assert.equal(unbalanced, 0);
    assert.equal(inhibitors, 0);
});
