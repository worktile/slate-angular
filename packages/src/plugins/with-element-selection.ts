import { Editor, Element, Node, Transforms } from 'slate';
import { getElementSelectionPath, getElementSelectionTarget } from '../utils/element-selection';

export function withElementSelection<T extends Editor>(editor: T): T {
    const { getMarks, getFragment, elementReadOnly, splitNodes, insertNodes, insertFragment } = editor;
    const { move, delete: deleteAt, deleteBackward, deleteFragment } = editor;

    editor.getMarks = () => (getElementSelectionPath(editor.selection) ? null : getMarks());

    editor.getFragment = () => {
        const path = getElementSelectionPath(editor.selection);
        if (!path) return getFragment();
        const entry = getElementSelectionTarget(editor, path);
        return entry ? [entry[0]] : [];
    };

    // Transforms.insertText checks this before applying insert_text, even when called directly.
    editor.elementReadOnly = options => {
        const path = getElementSelectionPath(options?.at ?? null);
        if (path) {
            const node = Node.getIf(editor, path);
            if (Element.isElement(node)) return [node, path];
        }
        return elementReadOnly(options);
    };

    // Both line breaks use splitNodes. Typing with active marks uses insertNodes.
    editor.splitNodes = options => {
        if (!getElementSelectionPath(options?.at ?? editor.selection)) splitNodes(options);
    };
    editor.insertNodes = (nodes, options) => {
        if (!getElementSelectionPath(options?.at ?? editor.selection)) insertNodes(nodes, options);
    };
    editor.insertFragment = (fragment, options) => {
        if (!getElementSelectionPath(options?.at ?? editor.selection)) insertFragment(fragment, options);
    };

    // Start from real text so extending one edge cannot leave an element point in a text range.
    editor.move = options => {
        const path = getElementSelectionPath(editor.selection);
        if (path) Transforms.select(editor, Editor.start(editor, path));
        move(options);
    };

    // Backspace and Delete both call delete. Slate already handles a path as a node deletion.
    editor.delete = options => {
        const path = getElementSelectionPath(options?.at ?? editor.selection);
        if (!path) return deleteAt(options);
        if (getElementSelectionTarget(editor, path)) deleteAt({ ...options, at: path });
    };

    // slate-dom measures a DOM text range for backward line deletion, bypassing delete.
    editor.deleteBackward = unit => {
        if (unit === 'line' && getElementSelectionPath(editor.selection)) return Transforms.delete(editor);
        deleteBackward(unit);
    };

    // Slate's default deleteFragment skips collapsed selections.
    editor.deleteFragment = options => {
        if (getElementSelectionPath(editor.selection)) return Transforms.delete(editor);
        deleteFragment(options);
    };

    return editor;
}
