import { Editor, Element, Location, Node, NodeEntry, Path, Range } from 'slate';

export const ELEMENT_SELECTION_OFFSET = -3;

export function getElementSelectionPath(at: Location | null): Path | null {
    if (!at || Array.isArray(at)) return null;
    if ('path' in at) return at.offset === ELEMENT_SELECTION_OFFSET ? at.path : null;
    return at.anchor.offset === ELEMENT_SELECTION_OFFSET && Range.isCollapsed(at) ? at.anchor.path : null;
}

export function getSelectedElement(editor: Editor): NodeEntry<Element> | null {
    const path = getElementSelectionPath(editor.selection);
    return path ? getElementSelectionTarget(editor, path) : null;
}

export function getElementSelectionTarget(editor: Editor, path: Path): NodeEntry<Element> | null {
    const node = Node.getIf(editor, path);
    return Element.isElement(node) && !Editor.isVoid(editor, node) ? [node, path] : null;
}
