import { Editor, Element, Location, Node, NodeEntry, Path, Point, Range, Text } from 'slate';
import type { AngularEditor } from '../plugins/angular-editor';

// Keep the path in Slate's selection so it follows structural edits and undo.
// These offsets refer to elements, never to character positions in a text leaf.
export enum ElementPointOffset {
    Before = -1,
    After = -2,
    Selected = -3
}

export function createElementPoint(path: Path, offset: ElementPointOffset): Point {
    return { path, offset };
}

export function isSelectedElementPoint(point: Point): boolean {
    return point.offset === ElementPointOffset.Selected;
}

// Check the shape even if the target has disappeared. Text commands must still ignore it.
// Use getSelectedElement when an action needs a live, opted-in element.
export function getElementSelectionPath(selection: Range | null): Path | null {
    return selection && isSelectedElementPoint(selection.anchor) && Range.isCollapsed(selection) ? selection.anchor.path : null;
}

export function isElementSelectionRange(selection: Range | null): boolean {
    return getElementSelectionPath(selection) !== null;
}

// Explicit locations can be points, ranges (including partially extended ones), or ordinary paths.
export function hasSelectedElementPoint(at: Location | null): boolean {
    if (!at || Path.isPath(at)) return false;
    return Point.isPoint(at) ? isSelectedElementPoint(at) : isSelectedElementPoint(at.anchor) || isSelectedElementPoint(at.focus);
}

export function getSelectableElement(editor: AngularEditor, path: Path): NodeEntry<Element> | null {
    const node = Node.getIf(editor, path);
    return Element.isElement(node) && !Editor.isVoid(editor, node) && editor.isSelectableElement(node) ? [node, path] : null;
}

export function getSelectedElement(editor: AngularEditor): NodeEntry<Element> | null {
    const path = getElementSelectionPath(editor.selection);
    return path ? getSelectableElement(editor, path) : null;
}

// An expanded selection must have text endpoints. Keep the whole selected element
// inside the range, including when extending backwards from the hidden DOM caret.
export function normalizeElementRange(editor: AngularEditor, range: Range): Range | null {
    const { anchor, focus } = range;
    if (!isSelectedElementPoint(anchor) && !isSelectedElementPoint(focus)) return range;
    if (Range.isCollapsed(range)) {
        return getSelectableElement(editor, anchor.path) ? range : null;
    }

    const toText = (point: Point, end: boolean): Point | null => {
        if (!isSelectedElementPoint(point)) {
            const node = Node.getIf(editor, point.path);
            return Text.isText(node) && point.offset >= 0 && point.offset <= node.text.length ? point : null;
        }
        if (!getSelectableElement(editor, point.path)) return null;
        // A transient empty container has no text boundary until normalization finishes.
        const [leaf, path] = end ? Node.last(editor, point.path) : Node.first(editor, point.path);
        return Text.isText(leaf) ? { path, offset: end ? leaf.text.length : 0 } : null;
    };
    const backward = Range.isBackward(range);
    const textAnchor = toText(anchor, backward);
    const textFocus = toText(focus, !backward);
    const fallback = textAnchor ?? textFocus;
    if (!fallback) return null;
    return { ...range, anchor: textAnchor ?? fallback, focus: textFocus ?? fallback };
}
