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

        beforeEach(() => {
            component.editableComponent.writeValue([
                { type: 'paragraph', children: [{ text: 'before' }] },
                { type: 'block-quote', children: [{ type: 'paragraph', children: [{ text: 'body' }] }] },
                { type: 'paragraph', children: [{ text: 'after' }] }
            ]);
        });

        afterEach(() => window.getSelection()?.removeAllRanges());

        it('round-trips the element separately from its parent and text caret', () => {
            const { editor } = component;
            const block = AngularEditor.toDOMNode(editor, editor.children[1]);
            const lastChild = block.lastElementChild;
            const child = elementRange([1, 0]);
            const parent = elementRange([1]);
            const childRange = AngularEditor.toDOMRange(editor, child);
            const parentRange = AngularEditor.toDOMRange(editor, parent);
            expect(childRange.collapsed).toBeTrue();
            expect(AngularEditor.toSlateRange(editor, childRange, options)).toEqual(child);
            expect(AngularEditor.toSlateRange(editor, parentRange, options)).toEqual(parent);
            expect(AngularEditor.toDOMRange(editor, child).startContainer).toBe(childRange.startContainer);

            const text = Editor.range(editor, Editor.start(editor, [1]));
            expect(AngularEditor.toSlateRange(editor, AngularEditor.toDOMRange(editor, text), options)).toEqual(text);
            const contents = document.createRange();
            contents.selectNodeContents(block);
            expect(AngularEditor.toSlateRange(editor, contents, options)).toEqual(Editor.range(editor, [1]));
            expect(block.textContent).toBe('body');
            expect(block.lastElementChild).toBe(lastChild);
            expect(editor.selection).toBeNull();
        });

        it('resolves the current path after inserting a sibling before the element', fakeAsync(() => {
            const { editor } = component;
            const range = AngularEditor.toDOMRange(editor, elementRange([1]));
            Transforms.insertNodes(editor, { type: 'paragraph', children: [{ text: 'new' }] }, { at: [0] });
            flush();
            expect(AngularEditor.toSlateRange(editor, range, options)).toEqual(elementRange([2]));
        }));

        it('ignores a detached caret when another element takes its path', fakeAsync(() => {
            const { editor } = component;
            const caret = AngularEditor.toDOMPoint(editor, elementRange([1]).anchor);
            Transforms.removeNodes(editor, { at: [1] });
            flush();
            expect(AngularEditor.toSlatePoint(editor, caret, { exactMatch: false, suppressThrow: true })).toBeNull();
        }));

        it('uses text boundaries when extending a native element caret in either direction', () => {
            const { editor } = component;
            const range = AngularEditor.toDOMRange(editor, elementRange([1]));
            const selection = window.getSelection()!;
            selection.collapse(range.startContainer, range.startOffset);
            expect(AngularEditor.toSlateRange(editor, selection, options)).toEqual(elementRange([1]));

            for (const index of [0, 2]) {
                const focus = Editor.start(editor, [index]);
                const [node, offset] = AngularEditor.toDOMPoint(editor, focus);
                selection.setBaseAndExtent(range.startContainer, range.startOffset, node, offset);
                const anchor = index === 0 ? Editor.end(editor, [1]) : Editor.start(editor, [1]);
                expect(AngularEditor.toSlateRange(editor, selection, options)).toEqual({ anchor, focus });
            }
        });

        it('keeps the direction of a selection between the element caret and its own text', () => {
            const { editor } = component;
            const [caret, offset] = AngularEditor.toDOMPoint(editor, elementRange([1]).anchor);
            const text = { path: [1, 0, 0], offset: 2 };
            const [node, textOffset] = AngularEditor.toDOMPoint(editor, text);
            const selection = window.getSelection()!;
            selection.setBaseAndExtent(caret, offset, node, textOffset);
            const end = Editor.end(editor, [1]);
            expect(AngularEditor.toSlateRange(editor, selection, options)).toEqual({ anchor: end, focus: text });
            expect(AngularEditor.toSlateRange(editor, selection.getRangeAt(0), options)).toEqual({ anchor: text, focus: end });
        });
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
