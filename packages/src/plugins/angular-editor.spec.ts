import { TestBed, ComponentFixture, tick, fakeAsync, flush } from '@angular/core/testing';
import { AngularEditor } from './angular-editor';
import { BasicEditableComponent, configureBasicEditableTestingModule } from '../testing';
import { Editor, Transforms, Element, Point } from 'slate';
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

        function extend(anchor: Point, focus: Point) {
            const { editor } = component;
            window
                .getSelection()!
                .setBaseAndExtent(...AngularEditor.toDOMPoint(editor, anchor), ...AngularEditor.toDOMPoint(editor, focus));
            document.dispatchEvent(new Event('selectionchange'));
            flush();
        }

        beforeEach(() => {
            component.editableComponent.writeValue([
                { type: 'paragraph', children: [{ text: 'before' }] },
                { type: 'block-quote', children: [{ type: 'paragraph', children: [{ text: 'body' }] }] },
                { type: 'paragraph', children: [{ text: 'after' }] }
            ]);
        });

        afterEach(() => window.getSelection()?.removeAllRanges());

        it('keeps each caret inside its element and resolves saved ranges independently', fakeAsync(() => {
            const { editor } = component;
            const block = AngularEditor.toDOMNode(editor, editor.children[1]);
            const childElement = AngularEditor.toDOMNode(editor, Editor.node(editor, [1, 0])[0]);
            const child = selectElement([1, 0]);
            const parent = selectElement([1]);
            expect(child.startContainer.parentElement).toBe(childElement);
            expect(parent.startContainer.parentElement).toBe(block);
            expect(parent.collapsed).toBeTrue();
            expect(selectElement([1]).startContainer).toBe(parent.startContainer);
            expect(block.lastElementChild).toBe(childElement);
            expect(block.textContent).toBe('body');

            Transforms.deselect(editor);
            expect(AngularEditor.toSlateRange(editor, child, options)).toEqual(elementRange([1, 0]));
            expect(AngularEditor.toSlateRange(editor, parent, options)).toEqual(elementRange([1]));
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
        }));

        it('ignores a detached caret after another element takes its path', fakeAsync(() => {
            const { editor } = component;
            const caret = AngularEditor.toDOMPoint(editor, elementRange([1]).anchor);
            Transforms.removeNodes(editor, { at: [1] });
            flush();
            expect(AngularEditor.toSlatePoint(editor, caret, { exactMatch: false, suppressThrow: true })).toBeNull();
        }));

        it('uses text boundaries when extending a native element caret in either direction', fakeAsync(() => {
            const { editor } = component;
            const range = selectElement([1]);
            const selection = window.getSelection()!;
            selection.collapse(range.startContainer, range.startOffset);
            expect(AngularEditor.toSlateRange(editor, selection, options)).toEqual(elementRange([1]));

            for (const index of [0, 2]) {
                const focus = Editor.start(editor, [index]);
                const [node, offset] = AngularEditor.toDOMPoint(editor, focus);
                selection.setBaseAndExtent(range.startContainer, range.startOffset, node, offset);
                const anchor = index === 0 ? Editor.end(editor, [1]) : Editor.start(editor, [1]);
                expect(AngularEditor.toSlateRange(editor, selection, options)).toEqual({ anchor, focus });
                const forward = index === 0 ? { anchor: focus, focus: anchor } : { anchor, focus };
                expect(AngularEditor.toSlateRange(editor, selection.getRangeAt(0), options)).toEqual(forward);
            }
            flush();
        }));

        it('restores the block edge for Shift+Arrow but keeps an ordinary text drag at its starting point', fakeAsync(() => {
            const { editor } = component;
            const root = AngularEditor.toDOMNode(editor, editor);
            const end = Editor.end(editor, [1]);
            const focus = Editor.end(editor, [2]);

            selectElement([1]);
            flush();
            root.dispatchEvent(new KeyboardEvent('keydown', { shiftKey: true, key: 'ArrowDown' }));
            extend(end, focus);
            expect(editor.selection).toEqual({ anchor: Editor.start(editor, [1]), focus });
            document.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowDown' }));

            selectElement([1]);
            flush();
            root.dispatchEvent(new MouseEvent('mousedown'));
            extend(end, focus);
            expect(editor.selection).toEqual({ anchor: end, focus });
        }));

        it('preserves the block across Shift drag reversals until mouseup', fakeAsync(() => {
            const { editor } = component;
            const root = AngularEditor.toDOMNode(editor, editor);
            const selection = window.getSelection()!;
            const start = Editor.start(editor, [1]);
            const end = Editor.end(editor, [1]);
            const before = Editor.start(editor, [0]);
            const after = Editor.end(editor, [2]);

            selectElement([1]);
            flush();
            root.dispatchEvent(new MouseEvent('mousedown', { shiftKey: true }));
            // Chrome moves the native anchor from the marker to the last text position.
            extend(end, after);
            expect(editor.selection).toEqual({ anchor: start, focus: after });
            extend(start, before);
            expect(editor.selection).toEqual({ anchor: end, focus: before });

            selection.setBaseAndExtent(...AngularEditor.toDOMPoint(editor, end), ...AngularEditor.toDOMPoint(editor, after));
            document.dispatchEvent(new MouseEvent('mouseup'));
            flush();
            expect(editor.selection).toEqual({ anchor: start, focus: after });

            extend(end, after);
            expect(editor.selection).toEqual({ anchor: end, focus: after });
        }));

        it('keeps the direction of a selection between the element caret and its own text', fakeAsync(() => {
            const { editor } = component;
            const range = selectElement([1]);
            const text = { path: [1, 0, 0], offset: 2 };
            const [node, textOffset] = AngularEditor.toDOMPoint(editor, text);
            const selection = window.getSelection()!;
            selection.setBaseAndExtent(range.startContainer, range.startOffset, node, textOffset);
            const end = Editor.end(editor, [1]);
            expect(AngularEditor.toSlateRange(editor, selection, options)).toEqual({ anchor: end, focus: text });
            expect(AngularEditor.toSlateRange(editor, selection.getRangeAt(0), options)).toEqual({ anchor: text, focus: end });
            flush();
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
