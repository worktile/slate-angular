import { createEditor, Editor, Element, Node, Transforms } from 'slate';
import { withHistory } from 'slate-history';
import { AngularEditor } from './angular-editor';
import { withAngular } from './with-angular';

describe('whole-element commands', () => {
    const paragraph = (text: string): Element => ({ type: 'paragraph', children: [{ text }] });
    const block: Element = { type: 'block-quote', children: [paragraph('body')] };

    function createSelectedEditor() {
        const editor = withHistory(withAngular(createEditor()));
        editor.children = [paragraph('before'), block, paragraph('after')];
        Transforms.select(editor, { path: [1], offset: -3 });
        return editor;
    }

    it('ignores text, marked text, breaks and fragments without changing the document or history', () => {
        const editor = createSelectedEditor();
        const { children, selection } = editor;
        expect(Editor.marks(editor)).toBeNull();
        expect(editor.getFragment()).toEqual([block]);
        editor.insertText('a');
        editor.addMark('bold', true);
        editor.insertText('b');
        editor.insertFragment([paragraph('paste')]);
        Transforms.insertNodes(editor, paragraph('new'));
        expect(editor.selection).toEqual(selection);

        // A paragraph with text children would otherwise split at the negative offset.
        Transforms.select(editor, { path: [1, 0], offset: -3 });
        editor.insertBreak();
        editor.insertSoftBreak();
        expect(editor.children).toBe(children);
        expect(editor.history.undos).toEqual([]);
        expect(AngularEditor.getSelectedElement(editor)?.[1]).toEqual([1, 0]);

        Transforms.select(editor, Editor.start(editor, [1]));
        editor.insertText('x');
        expect(Editor.string(editor, [1])).toBe('xbody');
        expect(AngularEditor.isElementSelected(editor)).toBeFalse();
    });

    it('respects explicit targets and leaves a pending redo intact when a transform is ignored', () => {
        const editor = createSelectedEditor();
        const selection = editor.selection!;
        const text = Editor.start(editor, [0]);
        Transforms.insertText(editor, 'x', { at: text });
        expect(Editor.string(editor, [0])).toBe('xbefore');
        Transforms.delete(editor, { at: text });
        expect(Editor.string(editor, [0])).toBe('before');
        expect(editor.selection).toEqual(selection);
        editor.undo();
        const { children } = editor;
        Transforms.insertText(editor, 'x', { at: selection.anchor });
        Transforms.insertText(editor, 'x', { at: selection });
        Transforms.insertFragment(editor, [paragraph('paste')], { at: selection.anchor });
        Transforms.splitNodes(editor, { at: selection, always: true });
        expect(editor.children).toBe(children);
        expect(editor.history.undos).toEqual([]);
        expect(editor.history.redos.length).toBe(1);
    });

    it('deletes only the selected element and restores the selection on undo', () => {
        const editor = createSelectedEditor();
        const [before, , after] = editor.children;
        const selection = editor.selection;
        Editor.deleteBackward(editor);
        expect(editor.children).toEqual([before, after]);
        expect(AngularEditor.isElementSelected(editor)).toBeFalse();
        editor.undo();
        expect(editor.children).toEqual([before, block, after]);
        expect(editor.selection).toEqual(selection);
        editor.redo();
        expect(editor.children).toEqual([before, after]);
    });

    it('uses the same target for forward, line and fragment deletion', () => {
        for (const remove of [
            Editor.deleteForward,
            Editor.deleteFragment,
            (editor: Editor) => Editor.deleteBackward(editor, { unit: 'line' })
        ]) {
            const editor = createSelectedEditor();
            remove(editor);
            expect(editor.children.map(Node.string)).toEqual(['before', 'after']);
        }
    });

    it('rechecks the target and honors a different explicit element point', () => {
        const editor = createSelectedEditor();
        editor.isVoid = node => node === block;
        const { children } = editor;
        Transforms.delete(editor);
        Transforms.delete(editor, { at: { path: [0, 0], offset: -3 } });
        Transforms.delete(editor, { at: { path: [9], offset: -3 } });
        expect(editor.children).toBe(children);
        Transforms.delete(editor, { at: { path: [2], offset: -3 } });
        expect(editor.children).toEqual([children[0], block]);
    });

    it('extends from the first text point in either direction', () => {
        const editor = createSelectedEditor();
        const start = Editor.start(editor, [1]);
        Transforms.move(editor, { edge: 'focus', reverse: true });
        expect(editor.selection).toEqual({ anchor: start, focus: Editor.end(editor, [0]) });
        Transforms.select(editor, { path: [1], offset: -3 });
        Transforms.move(editor, { edge: 'focus' });
        expect(editor.selection).toEqual({ anchor: start, focus: { ...start, offset: 1 } });
        Editor.deleteFragment(editor);
        expect(Editor.string(editor, [1])).toBe('ody');
    });

    it('keeps block card side cursors on their original command paths', () => {
        const base = createEditor();
        const remove = spyOn(base, 'delete');
        const split = spyOn(base, 'splitNodes');
        const editor = withAngular(base);
        editor.children = [block];
        for (const offset of [-1, -2]) {
            Transforms.select(editor, { path: [0], offset });
            Editor.deleteForward(editor);
            editor.insertBreak();
        }
        expect(remove).toHaveBeenCalledTimes(2);
        expect(split).toHaveBeenCalledTimes(2);
    });
});
