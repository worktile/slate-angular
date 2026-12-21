import { Editor, Element, Node, Path, Point, Range, Transforms } from 'slate';
import type { AngularEditor } from './angular-editor';
import {
    getElementSelectionPath,
    getSelectableElement,
    getSelectedElement,
    hasSelectedElementPoint,
    isElementSelectionRange,
    isSelectedElementPoint,
    normalizeElementRange
} from '../utils/element-point';

export function withElementSelection<T extends AngularEditor>(editor: T): T {
    const { apply, move, delete: deleteAt, deleteFragment } = editor;
    const { getMarks, getFragment, elementReadOnly, insertNodes, splitNodes, insertFragment } = editor;

    editor.isSelectableElement = () => false;

    editor.apply = op => {
        // Merging the selected block would turn its offset into a child index.
        if (op.type === 'merge_node') {
            const path = getElementSelectionPath(editor.selection);
            if (path && Path.equals(path, op.path)) Transforms.deselect(editor);
        }
        if (
            op.type === 'set_selection' &&
            op.newProperties &&
            (isElementSelectionRange(editor.selection) || hasSelectedElementPoint(op.newProperties))
        ) {
            const next = { ...editor.selection, ...op.newProperties } as Range;
            const range = normalizeElementRange(editor, next);
            if (!range) return Transforms.deselect(editor);
            if (range !== next) op = { type: 'set_selection', properties: editor.selection, newProperties: range };
        }
        apply(op);
        if (op.type === 'set_node' && isElementSelectionRange(editor.selection) && !getSelectedElement(editor)) {
            Transforms.deselect(editor);
        }
    };

    editor.move = options => {
        const path = getElementSelectionPath(editor.selection);
        if (!path) return move(options);
        const { reverse, edge, unit, distance } = options ?? {};
        const target = reverse ? Editor.before(editor, path, { unit, distance }) : Editor.after(editor, path, { unit, distance });
        if (!target) return;
        if (!edge) return Transforms.select(editor, target);
        const key = edge === 'anchor' || edge === 'start' ? 'anchor' : 'focus';
        Transforms.setSelection(editor, { [key]: target });
    };

    editor.deleteSelectedElement = () => {
        const entry = getSelectedElement(editor);
        if (entry) Transforms.removeNodes(editor, { at: entry[1] });
        else if (isElementSelectionRange(editor.selection)) Transforms.deselect(editor);
    };

    // Slate's deleteFragment skips collapsed selections, including the element caret.
    editor.deleteFragment = options =>
        isElementSelectionRange(editor.selection) ? editor.deleteSelectedElement() : deleteFragment(options);

    // Slate routes both deleteBackward and deleteForward through delete.
    editor.delete = options => {
        const at = options?.at ?? editor.selection;
        if (!at || Path.isPath(at) || !hasSelectedElementPoint(at)) return deleteAt(options);
        if (Range.isRange(at) && Range.isExpanded(at)) return;
        const point = Range.isRange(at) ? at.anchor : at;
        if (editor.selection && Point.equals(point, editor.selection.anchor)) return editor.deleteSelectedElement();
        if (getSelectableElement(editor, point.path)) Transforms.removeNodes(editor, { at: point.path });
    };

    editor.getMarks = () => (isElementSelectionRange(editor.selection) ? null : getMarks());
    editor.getFragment = () => {
        if (!isElementSelectionRange(editor.selection)) return getFragment();
        const entry = getSelectedElement(editor);
        return entry ? [entry[0]] : [];
    };

    // Transforms.insertText checks elementReadOnly before creating a history entry.
    // Only the synthetic caret is read-only. The body still accepts text.
    editor.elementReadOnly = options => {
        const at = options?.at;
        if (Point.isPoint(at) && isSelectedElementPoint(at)) {
            const node = Node.getIf(editor, at.path);
            if (Element.isElement(node)) return [node, at.path];
        }
        return elementReadOnly(options);
    };

    // Both kinds of line break use splitNodes. Explicit paths remain valid for structural edits.
    editor.splitNodes = options => {
        if (!hasSelectedElementPoint(options?.at ?? editor.selection)) splitNodes(options);
    };
    editor.insertNodes = (nodes, options) => {
        if (!hasSelectedElementPoint(options?.at ?? editor.selection)) insertNodes(nodes, options);
    };
    editor.insertFragment = (fragment, options) => {
        if (!hasSelectedElementPoint(options?.at ?? editor.selection)) insertFragment(fragment, options);
    };

    return editor;
}
