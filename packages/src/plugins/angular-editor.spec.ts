import { TestBed, ComponentFixture, tick, fakeAsync, flush } from '@angular/core/testing';
import { AngularEditor } from './angular-editor';
import { BasicEditableComponent, configureBasicEditableTestingModule } from '../testing';
import { Editor, Transforms, Element } from 'slate';
import { EDITOR_TO_VIRTUAL_SCROLL_SELECTION } from '../utils/weak-maps';
import { createEmptyDocument } from 'slate-angular/testing/create-document';

describe('AngularEditor', () => {
    let component: BasicEditableComponent;
    let fixture: ComponentFixture<BasicEditableComponent>;

    beforeEach(fakeAsync(() => {
        configureBasicEditableTestingModule([BasicEditableComponent]);
        fixture = TestBed.createComponent(BasicEditableComponent);
        component = fixture.componentInstance;
        component.value = createEmptyDocument() as Element[];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
    }));

    afterEach(() => {
        fixture.destroy();
    });

    describe('whole-element points', () => {
        const options = { exactMatch: false, suppressThrow: false };
        const elementRange = (path: number[]) => Editor.range(component.editor, { path, offset: -3 });

        function selectElement(path: number[]) {
            const { editor } = component;
            Transforms.select(editor, elementRange(path));
            return AngularEditor.toDOMRange(editor, editor.selection!);
        }

        beforeEach(() => {
            component.editableComponent.writeValue([
                { type: 'paragraph', children: [{ text: 'before' }] },
                { type: 'block-quote', children: [{ type: 'paragraph', children: [{ text: 'body' }] }] },
                { type: 'paragraph', children: [{ text: 'after' }] }
            ]);
        });

        afterEach(() => window.getSelection()?.removeAllRanges());

        it('keeps the original selection and focus when whole-element selection is unavailable', fakeAsync(() => {
            const { editor } = component;
            Transforms.select(editor, Editor.start(editor, [0]));
            flush();
            const { selection } = editor;
            const focused = document.activeElement;
            expect(AngularEditor.selectElement(editor, [1])).toBeFalse();
            editor.isSelectableElement = element => element.type === 'block-quote';
            for (const path of [[], [0], [0, 0], [9]]) {
                expect(AngularEditor.selectElement(editor, path)).toBeFalse();
            }
            editor.isSelectableElement = () => true;
            editor.isVisible = element => element !== editor.children[2];
            editor.isExpanded = element => element !== editor.children[1];
            expect(AngularEditor.selectElement(editor, [2])).toBeFalse();
            expect(AngularEditor.selectElement(editor, [1, 0])).toBeFalse();
            editor.isVoid = element => element === editor.children[1];
            expect(AngularEditor.selectElement(editor, [1])).toBeFalse();
            expect(editor.selection).toBe(selection);
            expect(document.activeElement).toBe(focused);
        }));

        it('selects a nested element and focuses its local caret', fakeAsync(() => {
            const { editor } = component;
            editor.isSelectableElement = element => element.type === 'paragraph';
            expect(AngularEditor.selectElement(editor, [1, 0])).toBeTrue();
            flush();
            expect(AngularEditor.getSelectedElement(editor)?.[1]).toEqual([1, 0]);
            expect(document.activeElement).toBe(AngularEditor.toDOMNode(editor, editor));
            expect(AngularEditor.toSlateRange(editor, window.getSelection()!, options)).toEqual(elementRange([1, 0]));
        }));

        it('selects an opted-in header and restores focus from its button', fakeAsync(() => {
            const { editor } = component;
            const block = AngularEditor.toDOMNode(editor, editor.children[1]);
            const button = document.createElement('button');
            button.contentEditable = 'false';
            block.prepend(button);
            button.click();
            expect(AngularEditor.isElementSelected(editor)).toBeFalse();

            editor.isSelectableElement = element => element.type === 'block-quote';
            AngularEditor.focus(editor);
            button.focus();
            button.click();
            flush();
            expect(editor.selection).toEqual(elementRange([1]));
            expect(document.activeElement).toBe(AngularEditor.toDOMNode(editor, editor));

            // A focusable header can move the native caret without changing Slate's selection.
            button.focus();
            window.getSelection()!.removeAllRanges();
            button.click();
            flush();
            expect(document.activeElement).toBe(AngularEditor.toDOMNode(editor, editor));
            expect(AngularEditor.toSlateRange(editor, window.getSelection()!, options)).toEqual(elementRange([1]));
        }));

        it('leaves the body, form controls, Shift clicks and handled clicks alone', fakeAsync(() => {
            const { editor, editableComponent } = component;
            editor.isSelectableElement = () => true;
            const block = AngularEditor.toDOMNode(editor, editor.children[1]);
            const header = document.createElement('div');
            header.contentEditable = 'false';
            block.prepend(header);
            Transforms.select(editor, Editor.start(editor, [1]));
            flush();
            const { selection } = editor;
            block.click();
            for (const tag of ['input', 'textarea', 'select']) {
                const control = document.createElement(tag);
                header.append(control);
                control.click();
            }
            header.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
            editableComponent.click = event => event.preventDefault();
            header.click();
            expect(editor.selection).toBe(selection);
        }));

        it('returns only a live non-void element at a collapsed whole-element point', () => {
            const { editor } = component;
            const block = editor.children[1] as Element;
            editor.selection = elementRange([1]);
            expect(AngularEditor.getSelectedElement(editor)).toEqual([block, [1]]);
            expect(AngularEditor.isElementSelected(editor)).toBeTrue();

            editor.isVoid = node => node === block;
            expect(AngularEditor.getSelectedElement(editor)).toBeNull();
            for (const path of [[0, 0], [9], []]) {
                editor.selection = elementRange(path);
                expect(AngularEditor.getSelectedElement(editor)).toBeNull();
            }
        });

        it('distinguishes whole-element selection from text and block card cursors', () => {
            const { editor } = component;
            for (const offset of [-1, -2]) {
                editor.selection = Editor.range(editor, { path: [1], offset });
                expect(AngularEditor.isElementSelected(editor)).toBeFalse();
            }
            editor.selection = Editor.range(editor, Editor.start(editor, [1]));
            expect(AngularEditor.isElementSelected(editor)).toBeFalse();
            editor.selection = Editor.range(editor, [1]);
            expect(AngularEditor.isElementSelected(editor)).toBeFalse();
            editor.selection = { anchor: elementRange([1]).anchor, focus: Editor.end(editor, [2]) };
            expect(AngularEditor.isElementSelected(editor)).toBeFalse();
            editor.selection = null;
            expect(AngularEditor.isElementSelected(editor)).toBeFalse();
        });

        it('uses the root index for whole-element selections at the edge of a virtual viewport', () => {
            const { editor, editableComponent } = component;
            editableComponent['inViewportIndics'] = [1, 2];
            editableComponent.calculateVirtualScrollSelection(Editor.range(editor, [1]));
            expect(EDITOR_TO_VIRTUAL_SCROLL_SELECTION.get(editor)).toBeTruthy();
            const block = elementRange([1]);
            const paragraph = elementRange([1, 0]);
            expect(editableComponent.calculateVirtualScrollSelection(block)).toBe(block);
            expect(EDITOR_TO_VIRTUAL_SCROLL_SELECTION.get(editor)).toBeNull();
            expect(editableComponent.calculateVirtualScrollSelection(paragraph)).toBe(paragraph);
            editableComponent['inViewportIndics'] = [2];
            expect(editableComponent.calculateVirtualScrollSelection(paragraph)).toBeNull();
        });

        it('keeps each caret inside its element and resolves saved ranges independently', fakeAsync(() => {
            const { editor } = component;
            const block = AngularEditor.toDOMNode(editor, editor.children[1]);
            const childElement = AngularEditor.toDOMNode(editor, Editor.node(editor, [1, 0])[0]);
            const child = selectElement([1, 0]);
            const parent = selectElement([1]);
            expect(child.startContainer).toBe(childElement.firstChild!);
            expect(parent.startContainer).toBe(block.firstChild!);
            expect(parent.collapsed).toBeTrue();
            expect(selectElement([1]).startContainer).toBe(parent.startContainer);
            expect(block.firstElementChild).toBe(childElement);
            expect(block.textContent).toBe('body');

            Transforms.deselect(editor);
            expect(AngularEditor.toSlateRange(editor, child, options)).toEqual(elementRange([1, 0]));
            expect(AngularEditor.toSlateRange(editor, parent, options)).toEqual(elementRange([1]));
            flush();
        }));

        it('places the caret at the start of the body after a non-editable header', fakeAsync(() => {
            const { editor } = component;
            const block = AngularEditor.toDOMNode(editor, editor.children[1]);
            const body = block.firstElementChild;
            const header = document.createElement('div');
            header.contentEditable = 'false';
            block.prepend(header);

            const range = selectElement([1]);
            expect(range.startContainer).toBe(header.nextSibling!);
            expect(range.startContainer.nextSibling).toBe(body);
            flush();
        }));

        it('keeps ordinary element and editor boundaries on text', fakeAsync(() => {
            const { editor } = component;
            selectElement([1]);
            const contents = document.createRange();
            contents.selectNodeContents(AngularEditor.toDOMNode(editor, editor.children[1]));
            expect(AngularEditor.toSlateRange(editor, contents, options)).toEqual(Editor.range(editor, [1]));
            contents.selectNodeContents(AngularEditor.toDOMNode(editor, editor));
            expect(AngularEditor.toSlateRange(editor, contents, options)).toEqual(Editor.range(editor, []));
            flush();
        }));

        it('resolves the current path after inserting a sibling before the element', fakeAsync(() => {
            const { editor } = component;
            const range = selectElement([1]);
            Transforms.insertNodes(editor, { type: 'paragraph', children: [{ text: 'new' }] }, { at: [0] });
            flush();
            expect(AngularEditor.toSlateRange(editor, range, options)).toEqual(elementRange([2]));
            expect(AngularEditor.getSelectedElement(editor)?.[1]).toEqual([2]);
        }));

        it('ignores a detached caret after another element takes its path', fakeAsync(() => {
            const { editor } = component;
            const caret = AngularEditor.toDOMPoint(editor, elementRange([1]).anchor);
            Transforms.removeNodes(editor, { at: [1] });
            flush();
            expect(AngularEditor.toSlatePoint(editor, caret, { exactMatch: false, suppressThrow: true })).toBeNull();
        }));

        it('extends from the same text start when the focus crosses the selected element', fakeAsync(() => {
            const { editor } = component;
            const range = selectElement([1]);
            const selection = window.getSelection()!;
            selection.collapse(range.startContainer, range.startOffset);
            expect(AngularEditor.toSlateRange(editor, selection, options)).toEqual(elementRange([1]));

            const anchor = Editor.start(editor, [1]);
            const after = Editor.end(editor, [2]);
            const before = Editor.start(editor, [0]);
            const inside = { path: [1, 0, 0], offset: 2 };
            for (const focus of [after, before, inside]) {
                selection.setBaseAndExtent(range.startContainer, range.startOffset, ...AngularEditor.toDOMPoint(editor, focus));
                expect(AngularEditor.toSlateRange(editor, selection, options)).toEqual({ anchor, focus });
                const forward = focus === before ? { anchor: before, focus: anchor } : { anchor, focus };
                expect(AngularEditor.toSlateRange(editor, selection.getRangeAt(0), options)).toEqual(forward);
            }
            flush();
        }));

        it('leaves a native Shift selection anchored at the start when dragging backwards', fakeAsync(() => {
            const { editor } = component;
            const root = AngularEditor.toDOMNode(editor, editor);
            selectElement([1]);
            flush();
            const anchor = Editor.start(editor, [1]);
            root.dispatchEvent(new MouseEvent('mousedown', { shiftKey: true }));
            for (const focus of [Editor.end(editor, [2]), Editor.start(editor, [0])]) {
                window
                    .getSelection()!
                    .setBaseAndExtent(...AngularEditor.toDOMPoint(editor, anchor), ...AngularEditor.toDOMPoint(editor, focus));
                document.dispatchEvent(new Event('selectionchange'));
                flush();
                expect(editor.selection).toEqual({ anchor, focus });
            }
            document.dispatchEvent(new MouseEvent('mouseup'));
        }));
    });

    it('should fixed cursor after zero width char when text node is empty', () => {
        Transforms.select(component.editor, {
            anchor: {
                path: [0, 0],
                offset: 0
            },
            focus: {
                path: [0, 0],
                offset: 0
            }
        });
        const nativeRange = AngularEditor.toDOMRange(component.editor, component.editor.selection!);
        expect(nativeRange.startOffset).toEqual(1);
        expect(nativeRange.endOffset).toEqual(1);
    });

    it('should fixed cursor to location after inserted text when insertText', fakeAsync(() => {
        const insertText = 'test';
        Transforms.select(component.editor, {
            anchor: {
                path: [0, 0],
                offset: 0
            },
            focus: {
                path: [0, 0],
                offset: 0
            }
        });
        tick(100);
        Transforms.insertText(component.editor, insertText);
        tick(100);
        const nativeRange = AngularEditor.toDOMRange(component.editor, component.editor.selection!);
        expect(nativeRange.startOffset).toEqual(insertText.length);
        expect(nativeRange.endOffset).toEqual(insertText.length);
    }));
});
