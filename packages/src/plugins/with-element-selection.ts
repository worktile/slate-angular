import { Editor, Transforms } from 'slate';
import { getSelectedElement, isElementSelection } from '../utils/element-point';
import type { AngularEditor } from './angular-editor';

export function withElementSelection(editor: AngularEditor) {
    const {
        deleteBackward,
        deleteForward,
        deleteFragment,
        insertText,
        insertBreak,
        insertSoftBreak,
        insertFragment,
        insertTextData,
        insertNodes,
        getFragment,
        getMarks,
        addMark,
        removeMark,
        move
    } = editor;

    // Never fall through to a text command with a stale element point.
    const removeSelectedElement = () => {
        if (!isElementSelection(editor.selection)) {
            return false;
        }
        const entry = getSelectedElement(editor);
        if (entry) {
            Transforms.removeNodes(editor, { at: entry[1] });
        } else {
            Transforms.deselect(editor);
        }
        return true;
    };

    editor.deleteBackward = unit => {
        if (!removeSelectedElement()) deleteBackward(unit);
    };
    editor.deleteForward = unit => {
        if (!removeSelectedElement()) deleteForward(unit);
    };
    editor.deleteFragment = options => {
        if (!removeSelectedElement()) deleteFragment(options);
    };
    editor.getFragment = () => {
        if (!isElementSelection(editor.selection)) return getFragment();
        const entry = getSelectedElement(editor);
        return entry ? [entry[0]] : [];
    };

    // Toolbar queries must not ask Slate for a text leaf at the element path.
    editor.getMarks = () => (isElementSelection(editor.selection) ? null : getMarks());
    editor.addMark = (key, value) => {
        if (!isElementSelection(editor.selection)) addMark(key, value);
    };
    editor.removeMark = key => {
        if (!isElementSelection(editor.selection)) removeMark(key);
    };

    // Typing and pasting must not overwrite a composite block. Explicit destinations still work.
    editor.insertText = (text, options) => {
        if (options?.at || !isElementSelection(editor.selection)) insertText(text, options);
    };
    editor.insertBreak = () => {
        if (!isElementSelection(editor.selection)) insertBreak();
    };
    editor.insertSoftBreak = () => {
        if (!isElementSelection(editor.selection)) insertSoftBreak();
    };
    editor.insertFragment = (fragment, options) => {
        if (options?.at || !isElementSelection(editor.selection)) insertFragment(fragment, options);
    };
    editor.insertNodes = (nodes, options) => {
        if (options?.at || !isElementSelection(editor.selection)) insertNodes(nodes, options);
    };
    editor.insertTextData = data => !isElementSelection(editor.selection) && insertTextData(data);

    editor.move = options => {
        if (!isElementSelection(editor.selection)) return move(options);
        const entry = getSelectedElement(editor);
        if (entry) {
            const target = options?.reverse ? Editor.before(editor, entry[1]) : Editor.after(editor, entry[1]);
            if (target) Transforms.select(editor, target);
        }
    };
}
