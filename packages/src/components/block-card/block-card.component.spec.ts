import { ComponentFixture, fakeAsync, flush, TestBed } from '@angular/core/testing';
import { Editor, Element, Transforms } from 'slate';
import { AngularEditor } from '../../plugins/angular-editor';
import { ImageEditableComponent, configureBasicEditableTestingModule } from '../../testing';
import { SLATE_BLOCK_CARD_CLASS_NAME } from './block-card';

describe('Block Card Component', () => {
    let component: ImageEditableComponent;
    let fixture: ComponentFixture<ImageEditableComponent>;

    beforeEach(fakeAsync(() => {
        configureBasicEditableTestingModule([ImageEditableComponent]);
        fixture = TestBed.createComponent(ImageEditableComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
    }));

    afterEach(() => {
        window.getSelection()?.removeAllRanges();
        fixture.destroy();
    });

    function cursor(direction: 'left' | 'right'): Text {
        return fixture.nativeElement.querySelector(`[card-target="card-${direction}"]`).firstChild;
    }

    it('The block-card component should be created', fakeAsync(() => {
        let blockCardElement: HTMLElement;
        blockCardElement = (fixture.debugElement.nativeNode as HTMLElement).querySelector(`.${SLATE_BLOCK_CARD_CLASS_NAME}`)!;
        expect(blockCardElement).toBeTruthy();
    }));

    for (const direction of ['left', 'right'] as const) {
        it(`round-trips the ${direction} cursor through the DOM`, fakeAsync(() => {
            const { editor } = component;
            AngularEditor.moveBlockCardCursor(editor, [0], { direction });
            const point = { path: [0], offset: direction === 'left' ? -1 : -2 };
            const selection = editor.selection!;
            expect(selection).toEqual({ anchor: point, focus: point });

            const range = AngularEditor.toDOMRange(editor, selection);
            expect(range.startContainer).toBe(cursor(direction));
            expect(range.startOffset).toBe(1);
            window.getSelection()!.collapse(range.startContainer, range.startOffset);
            expect(AngularEditor.toSlateRange(editor, range, { exactMatch: false, suppressThrow: false })).toEqual(selection);
            flush();
        }));
    }

    it('maps only text endpoints of an expanded selection to the side cursors', fakeAsync(() => {
        const { editor, editableComponent } = component;
        editor.isBlockCard = node => Element.isElement(node) && node.type === 'paragraph';
        editableComponent.writeValue([{ type: 'paragraph', children: [{ text: 'body' }] }]);
        Transforms.select(editor, Editor.range(editor, [0]));

        const { anchor, focus } = editor.selection!;
        expect(AngularEditor.toDOMPoint(editor, anchor)[0]).toBe(cursor('left'));
        expect(AngularEditor.toDOMPoint(editor, focus)[0]).toBe(cursor('right'));
        const [node] = AngularEditor.toDOMPoint(editor, { path: [0], offset: -3 });
        expect(node).not.toBe(cursor('left'));
        expect(node).not.toBe(cursor('right'));
        flush();
    }));

    it('does not map other negative offsets to a side cursor', () => {
        const [node] = AngularEditor.toDOMPoint(component.editor, { path: [0], offset: -3 });
        expect(node).not.toBe(cursor('left'));
        expect(node).not.toBe(cursor('right'));
    });
});
