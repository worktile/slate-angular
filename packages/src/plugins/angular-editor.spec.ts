import { TestBed, ComponentFixture, tick, fakeAsync, flush } from '@angular/core/testing';
import { AngularEditor } from './angular-editor';
import { BasicEditableComponent, configureBasicEditableTestingModule } from '../testing';
import { Editor, Transforms, Element } from 'slate';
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

        it('shares one hidden caret and resolves it from the current element selection', fakeAsync(() => {
            const { editor } = component;
            const root = AngularEditor.toDOMNode(editor, editor);
            const block = AngularEditor.toDOMNode(editor, editor.children[1]);
            const content = block.innerHTML;
            const child = selectElement([1, 0]);
            expect(child.startContainer.parentElement!.parentElement).toBe(root);
            expect(child.startContainer.textContent).toBe('\uFEFF');
            expect(child.startOffset).toBe(1);
            expect(AngularEditor.toSlateRange(editor, child, options)).toEqual(elementRange([1, 0]));

            const parent = selectElement([1]);
            expect(parent.startContainer).toBe(child.startContainer);
            expect(AngularEditor.toSlateRange(editor, child, options)).toEqual(elementRange([1]));
            expect(block.innerHTML).toBe(content);

            Transforms.select(editor, Editor.start(editor, [1]));
            expect(AngularEditor.toSlateRange(editor, parent, { exactMatch: false, suppressThrow: true })).toBeNull();
            flush();
        }));

        it('restores the zero-width text if the browser clears the caret', fakeAsync(() => {
            const { editor } = component;
            const caret = selectElement([1]).startContainer.parentElement!;
            caret.replaceChildren();
            const range = AngularEditor.toDOMRange(editor, editor.selection!);
            expect(range.startContainer.parentElement).toBe(caret);
            expect(range.startContainer.textContent).toBe('\uFEFF');
            expect(range.startOffset).toBe(1);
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

        it('ignores the shared caret after the selected element is removed', fakeAsync(() => {
            const { editor } = component;
            const range = selectElement([1]);
            Transforms.removeNodes(editor, { at: [1] });
            flush();
            expect(AngularEditor.toSlateRange(editor, range, { exactMatch: false, suppressThrow: true })).toBeNull();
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
