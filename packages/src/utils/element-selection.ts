import { Editor, Element, Node, NodeEntry, Path, Range } from 'slate';

export const ELEMENT_SELECTION_OFFSET = -3;

export function getElementSelectionPath(selection: Range | null): Path | null {
    return selection?.anchor.offset === ELEMENT_SELECTION_OFFSET && Range.isCollapsed(selection) ? selection.anchor.path : null;
}

export function getSelectedElement(editor: Editor): NodeEntry<Element> | null {
    const path = getElementSelectionPath(editor.selection);
    if (!path) return null;
    const node = Node.getIf(editor, path);
    return Element.isElement(node) && !Editor.isVoid(editor, node) ? [node, path] : null;
}
