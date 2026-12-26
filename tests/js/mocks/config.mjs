// misc/config.js: the running Shell's version; tests switch it with setVersion().
export let PACKAGE_VERSION = '50.1';

export function setVersion(version) {
    PACKAGE_VERSION = version;
}
