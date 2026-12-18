import { Editor, Element, Node, Path, Point, Range, Transforms } from 'slate';
import type { AngularEditor } from './angular-editor';
import { buildHTMLText, getClipboardData, setClipboardData } from '../utils/clipboard/clipboard';
import { getPlainTextFromFragment } from '../utils/visible-selection';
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
    editor.isSelectableElement = () => false;
    withElementOperations(editor);
    withElementMovement(editor);
    withElementDeletion(editor);
    withElementInput(editor);
    withElementClipboard(editor);
    return editor;
}

function withElementOperations(editor: AngularEditor) {
    const { apply } = editor;

    editor.apply = op => {
        // A stale point may no longer resolve to an element in elementReadOnly.
        if (op.type === 'insert_text' && isSelectedElementPoint(op)) return;
        // Slate adds the previous sibling's length to a merged point's offset.
        // The selected element no longer exists as a separate node.
        if (op.type === 'merge_node') {
            const selectedPath = getElementSelectionPath(editor.selection);
            if (selectedPath && Path.equals(op.path, selectedPath)) Transforms.deselect(editor);
        }
        // set_selection may change just one endpoint (e.g. Transforms.setPoint).
        // Normalize the complete range and keep the inverse operation consistent.
        if (op.type === 'set_selection' && op.newProperties) {
            const next = { ...editor.selection, ...op.newProperties } as Range;
            const normalized = normalizeElementRange(editor, next);
            if (!normalized) {
                if (!editor.selection) return;
                op = { type: 'set_selection', properties: editor.selection, newProperties: null };
            } else if (normalized !== next) {
                op = { type: 'set_selection', properties: editor.selection, newProperties: normalized };
            }
        }

        apply(op);

        // A type or attribute change can revoke the opt-in without moving the path.
        if (op.type === 'set_node' && isElementSelectionRange(editor.selection) && !getSelectedElement(editor)) {
            Transforms.deselect(editor);
        }
    };
}

function withElementMovement(editor: AngularEditor) {
    const { move } = editor;
    editor.move = options => {
        if (!isElementSelectionRange(editor.selection)) return move(options);
        const entry = getSelectedElement(editor);
        if (!entry) return;
        const { reverse, edge, unit, distance } = options ?? {};
        const target = reverse ? Editor.before(editor, entry[1], { unit, distance }) : Editor.after(editor, entry[1], { unit, distance });
        if (!target) return;
        if (edge) {
            const key = edge === 'anchor' || edge === 'start' ? 'anchor' : 'focus';
            Transforms.setSelection(editor, { [key]: target });
        } else {
            Transforms.select(editor, target);
        }
    };
}

function withElementDeletion(editor: AngularEditor) {
    const { delete: deleteAt, deleteBackward, deleteForward, deleteFragment, deleteCutData } = editor;

    // Never fall through to a text command with a stale element point.
    editor.deleteSelectedElement = () => {
        if (!isElementSelectionRange(editor.selection)) {
            return;
        }
        const entry = getSelectedElement(editor);
        if (entry) {
            Transforms.removeNodes(editor, { at: entry[1] });
        } else {
            Transforms.deselect(editor);
        }
    };

    editor.delete = options => {
        const at = options?.at ?? editor.selection;
        if (!at || Path.isPath(at) || !hasSelectedElementPoint(at)) return deleteAt(options);

        // A mixed range is not an instruction to remove either endpoint's entire block.
        if (Range.isRange(at) && !Range.isCollapsed(at)) return;
        const point = Range.isRange(at) ? at.anchor : at;
        const selectedPath = getElementSelectionPath(editor.selection);
        if (selectedPath && Path.equals(point.path, selectedPath)) {
            return editor.deleteSelectedElement();
        }
        const target = getSelectableElement(editor, point.path);
        if (target) Transforms.removeNodes(editor, { at: target[1] });
    };

    editor.deleteBackward = unit => {
        if (isElementSelectionRange(editor.selection)) return editor.deleteSelectedElement();
        deleteBackward(unit);
    };
    editor.deleteForward = unit => {
        if (isElementSelectionRange(editor.selection)) return editor.deleteSelectedElement();
        deleteForward(unit);
    };
    editor.deleteFragment = options => {
        if (isElementSelectionRange(editor.selection)) return editor.deleteSelectedElement();
        deleteFragment(options);
    };
    editor.deleteCutData = () => {
        if (isElementSelectionRange(editor.selection)) return editor.deleteSelectedElement();
        deleteCutData();
    };
}

function withElementInput(editor: AngularEditor) {
    const { getMarks, addMark, removeMark, insertText, insertBreak, insertSoftBreak, insertFragment, insertNodes, splitNodes } = editor;

    // Transforms.insertText checks this before applying an operation, even with withHistory outside withAngular.
    // Only the synthetic point is read-only. Text inside the element remains editable.
    const { elementReadOnly } = editor;
    editor.elementReadOnly = options => {
        const at = options?.at;
        if (Point.isPoint(at) && isSelectedElementPoint(at)) {
            // A saved point still cannot accept text after its element opted out.
            const node = Node.getIf(editor, at.path);
            if (Element.isElement(node)) return [node, at.path];
        }
        return elementReadOnly(options);
    };

    // Toolbar queries must not ask Slate for a text leaf at the element path.
    editor.getMarks = () => (isElementSelectionRange(editor.selection) ? null : getMarks());
    editor.addMark = (key, value) => {
        if (!isElementSelectionRange(editor.selection)) addMark(key, value);
    };
    editor.removeMark = key => {
        if (!isElementSelectionRange(editor.selection)) removeMark(key);
    };

    // Validate the actual destination, including callers that pass the current selection explicitly.
    editor.insertText = (text, options) => {
        if (!hasSelectedElementPoint(options?.at ?? editor.selection)) insertText(text, options);
    };
    editor.insertBreak = () => {
        if (!isElementSelectionRange(editor.selection)) insertBreak();
    };
    editor.insertSoftBreak = () => {
        if (!isElementSelectionRange(editor.selection)) insertSoftBreak();
    };
    editor.insertFragment = (fragment, options) => {
        if (!hasSelectedElementPoint(options?.at ?? editor.selection)) insertFragment(fragment, options);
    };
    editor.insertNodes = (nodes, options) => {
        if (!hasSelectedElementPoint(options?.at ?? editor.selection)) insertNodes(nodes, options);
    };
    editor.splitNodes = options => {
        if (!hasSelectedElementPoint(options?.at ?? editor.selection)) splitNodes(options);
    };
}

function withElementClipboard(editor: AngularEditor) {
    const { getFragment, setFragmentData, insertFragmentData, insertTextData } = editor;

    editor.getFragment = () => {
        if (!isElementSelectionRange(editor.selection)) return getFragment();
        const entry = getSelectedElement(editor);
        return entry ? [entry[0]] : [];
    };

    editor.setFragmentData = (dataTransfer, origin) => {
        if (!isElementSelectionRange(editor.selection)) return setFragmentData(dataTransfer, origin);
        const entry = getSelectedElement(editor);
        if (!entry) return;

        // The native range is a hidden caret. Serialize the model without editor controls.
        const elements = [entry[0]];
        const text = getPlainTextFromFragment(editor, elements);
        const wrapper = document.createElement('div');
        const content = wrapper.appendChild(document.createElement('div'));
        content.style.whiteSpace = 'pre-wrap';
        content.textContent = text;
        if (dataTransfer) {
            dataTransfer.setData('text/html', buildHTMLText(wrapper, content, elements));
            dataTransfer.setData('text/plain', text);
        } else {
            setClipboardData({ text, elements }, wrapper, content);
        }
    };

    editor.insertData = async data => {
        if (isElementSelectionRange(editor.selection)) return;
        if (!(await editor.customInsertFragmentData(data, null)) && !isElementSelectionRange(editor.selection)) {
            editor.insertTextData(data);
        }
    };
    editor.insertFragmentData = data => !isElementSelectionRange(editor.selection) && insertFragmentData(data);
    editor.insertTextData = data => !isElementSelectionRange(editor.selection) && insertTextData(data);

    editor.customInsertFragmentData = async (data, context) => {
        if (isElementSelectionRange(editor.selection)) return false;
        const clipboard = context ?? (await getClipboardData(data));
        if (!clipboard?.elements || isElementSelectionRange(editor.selection)) return false;
        editor.insertFragment(clipboard.elements);
        return true;
    };
    editor.customInsertTextData = async data => {
        if (isElementSelectionRange(editor.selection)) return false;
        const clipboard = await getClipboardData(data);
        if (!clipboard?.text || isElementSelectionRange(editor.selection)) return false;
        const lines = clipboard.text.split(/\r\n|\r|\n/);
        for (const [index, line] of lines.entries()) {
            if (index) Transforms.splitNodes(editor, { always: true });
            editor.insertText(line);
        }
        return true;
    };
}
