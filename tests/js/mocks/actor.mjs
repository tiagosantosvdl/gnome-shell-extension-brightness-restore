import { Signals } from './signals.mjs';

// Generic St/Clutter actor with ordered children (first child = leftmost).
export class Actor extends Signals {
    constructor(props = {}) {
        super();
        this.visible = true;
        this.children = [];
        this._parent = null;
        Object.assign(this, props);
    }

    add_child(child) {
        child.get_parent()?.remove_child(child);
        this.children.push(child);
        child._parent = this;
    }

    remove_child(child) {
        this.children = this.children.filter(c => c !== child);
        child._parent = null;
    }

    _insertAt(child, index) {
        child.get_parent()?.remove_child(child);
        this.children.splice(index, 0, child);
        child._parent = this;
    }

    // Clutter: below a sibling = just before it; below null = first.
    set_child_below_sibling(child, sibling) {
        this.moves = (this.moves ?? 0) + 1;
        this.remove_child(child);
        this._insertAt(child, sibling ? this.children.indexOf(sibling) : 0);
    }

    // Clutter: above a sibling = just after it; above null = last.
    set_child_above_sibling(child, sibling) {
        this.moves = (this.moves ?? 0) + 1;
        this.remove_child(child);
        this._insertAt(child, sibling ? this.children.indexOf(sibling) + 1 : this.children.length);
    }

    insert_child_below(child, sibling) {
        this._insertAt(child, sibling ? this.children.indexOf(sibling) : 0);
    }

    get_children() {
        return [...this.children];
    }

    add_style_class_name(name) {
        this.styleClasses = new Set([...(this.styleClasses ?? []), name]);
    }

    has_style_class_name(name) {
        return this.styleClasses?.has(name) ?? false;
    }

    get_style() {
        return this.style ?? null;
    }

    set_style(style) {
        this.style = style;
    }

    show() {
        this.visible = true;
    }

    hide() {
        this.visible = false;
    }

    set_position(x, y) {
        Object.assign(this, { x, y });
    }

    set_size(width, height) {
        Object.assign(this, { width, height });
    }

    get_parent() {
        return this._parent;
    }

    destroy() {
        this.get_parent()?.remove_child(this);
        this.destroyed = true;
    }
}
