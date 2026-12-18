import { Component, ViewChild } from '@angular/core';
import { ComponentFixture, fakeAsync, flush, TestBed } from '@angular/core/testing';
import { createEditor, Editor, Element, Range, Transforms } from 'slate';
import { SlateEditable } from '../components/editable/editable.component';
import { AngularEditor } from '../plugins/angular-editor';
import { withAngular } from '../plugins/with-angular';
import { configureBasicEditableTestingModule } from '../testing';
import { BaseElementComponent } from '../view/base';
import { getClipboardFromHTMLText } from './clipboard/clipboard';
import { ELEMENT_TO_COMPONENT } from './weak-maps';
import { SLATE_ELEMENT_SELECT_ATTR } from './element-selection';

@Component({
    selector: 'div[testCompositeBlock]',
    template: `
        <div class="composite-header" contenteditable="false">
            <button class="composite-tab" type="button">Tab 1</button>
            <input class="composite-input" type="text" />
        </div>
        <div class="composite-body">
            <slate-children-outlet></slate-children-outlet>
        </div>
    `,
    standalone: false
})
class TestCompositeBlockComponent extends BaseElementComponent {
    static latestInstance: TestCompositeBlockComponent | null = null;

    override ngOnInit() {
        super.ngOnInit();
        TestCompositeBlockComponent.latestInstance = this;
    }
}

@Component({
    selector: 'test-element-selection-editable',
    template: `
        <slate-editable [editor]="editor" [(ngModel)]="value" [readonly]="readonly" [renderElement]="renderElement"></slate-editable>
    `,
    standalone: false
})
class TestElementSelectionEditableComponent {
    @ViewChild(SlateEditable, { static: true }) editable!: SlateEditable;

    readonly = false;

    editor = this.createTestEditor();

    value: Element[] = [
        {
            type: 'paragraph',
            children: [{ text: 'Before composite block' }]
        } as any,
        {
            type: 'composite',
            children: [
                {
                    type: 'paragraph',
                    children: [{ text: 'Inside composite body' }]
                }
            ]
        } as any
    ];

    renderElement = (element: Element) => {
        if ((element as any).type === 'composite') {
            return TestCompositeBlockComponent;
        }
        return null;
    };

    private createTestEditor() {
        const editor = withAngular(createEditor());
        editor.isSelectableElement = (element: Element) => (element as any).type === 'composite';
        return editor;
    }
}

describe('Element Selection (Node Selection)', () => {
    let fixture: ComponentFixture<TestElementSelectionEditableComponent>;
    let component: TestElementSelectionEditableComponent;

    beforeEach(fakeAsync(() => {
        TestCompositeBlockComponent.latestInstance = null;
        configureBasicEditableTestingModule([TestElementSelectionEditableComponent, TestCompositeBlockComponent]);
        fixture = TestBed.createComponent(TestElementSelectionEditableComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
    }));

    afterEach(() => {
        window.getSelection()?.removeAllRanges();
    });

    it('should select non-block-card composite element on chrome click without selecting child paragraph', fakeAsync(() => {
        const rootEl = fixture.debugElement.nativeElement as HTMLElement;
        const tabBtn = rootEl.querySelector('.composite-tab') as HTMLElement;
        const editableEl = component.editable.elementRef.nativeElement as HTMLElement;

        tabBtn.focus();
        tabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        flush();
        fixture.detectChanges();

        expect(AngularEditor.isElementSelected(component.editor)).toBeTrue();
        expect(component.editor.selection).toEqual({
            anchor: { path: [1], offset: -3 },
            focus: { path: [1], offset: -3 }
        });
        expect(TestCompositeBlockComponent.latestInstance?.isCollapsedAndNonReadonly).toBeTrue();
        expect(document.activeElement).toBe(editableEl);
        expect(editableEl.querySelector(`[${SLATE_ELEMENT_SELECT_ATTR}]`)).toBeTruthy();
    }));

    it('should keep element selected and transform path when a block is inserted above', fakeAsync(() => {
        const tabBtn = (fixture.debugElement.nativeElement as HTMLElement).querySelector('.composite-tab') as HTMLElement;
        tabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        flush();

        Transforms.insertNodes(component.editor, { type: 'paragraph', children: [{ text: 'New top' }] } as any, { at: [0] });
        flush();
        fixture.detectChanges();

        expect(AngularEditor.isElementSelected(component.editor)).toBeTrue();
        expect(component.editor.selection?.anchor.path).toEqual([2]);
    }));

    function selectComposite() {
        fixture.nativeElement.querySelector('.composite-tab').click();
        flush();
    }

    function pressKey(key: string) {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        component.editable.elementRef.nativeElement.dispatchEvent(event);
        flush();
        expect(event.defaultPrevented).toBeTrue();
    }

    it('should leave element selection on Escape or move to the previous paragraph on ArrowLeft', fakeAsync(() => {
        selectComposite();
        pressKey('Escape');
        expect(component.editor.selection).toBeNull();
        expect(component.editor.children.length).toBe(2);

        selectComposite();
        pressKey('ArrowLeft');
        expect(component.editor.selection?.anchor).toEqual({ path: [0, 0], offset: 'Before composite block'.length });
    }));

    for (const key of ['Backspace', 'Delete']) {
        it(`should remove exactly the selected element on ${key}`, fakeAsync(() => {
            const editor = component.editor;
            const outerDelete = spyOn(editor, key === 'Backspace' ? 'deleteBackward' : 'deleteForward').and.callFake(() => {
                Transforms.removeNodes(editor, { at: [0] });
            });
            selectComposite();
            pressKey(key);
            expect(outerDelete).not.toHaveBeenCalled();
            expect(AngularEditor.isElementSelected(component.editor)).toBeFalse();
            expect(component.editor.children.length).toBe(1);
            expect((component.editor.children[0] as any).type).toBe('paragraph');
        }));
    }

    it('should route beforeinput deletion through the element hook even with an outer text plugin', fakeAsync(() => {
        const editor = component.editor;
        const remove = spyOn(editor, 'deleteSelectedElement').and.callThrough();
        const outerDelete = spyOn(editor, 'deleteFragment');
        selectComposite();
        component.editable.elementRef.nativeElement.dispatchEvent(
            new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true })
        );
        flush();
        expect(outerDelete).not.toHaveBeenCalled();
        expect(remove).toHaveBeenCalledTimes(1);
        expect(editor.children.length).toBe(1);
    }));

    it('should resolve an expanded DOM selection from the hidden caret to real text endpoints', fakeAsync(() => {
        const editor = component.editor;
        selectComposite();
        const dom = window.getSelection()!;
        const text = fixture.nativeElement.querySelector('[data-slate-string]').firstChild;
        dom.setBaseAndExtent(dom.anchorNode!, dom.anchorOffset, text, 5);
        document.dispatchEvent(new Event('selectionchange'));
        flush();
        expect(editor.selection).toEqual({
            anchor: Editor.end(editor, [1]),
            focus: { path: [0, 0], offset: 5 }
        });
        expect(() => editor.getMarks()).not.toThrow();
        editor.insertText('x');
        flush();
        expect(editor.selection?.anchor.offset).toBeGreaterThanOrEqual(0);
    }));

    it('should leave modified arrows to the browser and extend only the requested edge on move', fakeAsync(() => {
        const editor = component.editor;
        selectComposite();
        const event = new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true, bubbles: true, cancelable: true });
        component.editable.elementRef.nativeElement.dispatchEvent(event);
        expect(event.defaultPrevented).toBeFalse();
        expect(AngularEditor.isElementSelected(editor)).toBeTrue();

        Transforms.move(editor, { edge: 'focus', unit: 'line', reverse: true });
        expect(editor.selection).toEqual({ anchor: Editor.end(editor, [1]), focus: Editor.end(editor, [0]) });
        AngularEditor.selectElement(editor, [1]);
        Transforms.setSelection(editor, { anchor: Editor.start(editor, [0]) });
        expect(editor.selection).toEqual({ anchor: Editor.start(editor, [0]), focus: Editor.end(editor, [1]) });
        flush();
    }));

    it('should restore the hidden caret after composition cancels and empties its text', fakeAsync(() => {
        selectComposite();
        const editable = component.editable.elementRef.nativeElement;
        const anchor = editable.querySelector(`[${SLATE_ELEMENT_SELECT_ATTR}]`)!;
        editable.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        anchor.firstChild!.textContent = '';
        editable.dispatchEvent(new CompositionEvent('compositionend', { data: '', bubbles: true }));
        const onError = spyOn(component.editor, 'onError');
        component.editable.toNativeSelection();
        flush();
        expect(onError).not.toHaveBeenCalled();
        expect(anchor.textContent).toBe('\uFEFF');
        expect(window.getSelection()?.anchorOffset).toBe(1);
    }));

    it('should release the tracked source when an internal drag is cancelled', fakeAsync(() => {
        selectComposite();
        const tab = fixture.nativeElement.querySelector('.composite-tab');
        const dataTransfer = new DataTransfer();
        tab.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
        expect(Editor.pathRefs(component.editor).size).toBe(1);
        tab.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer }));
        expect(Editor.pathRefs(component.editor).size).toBe(0);
        expect(component.editable.isDraggingInternally).toBeFalse();
    }));

    it('should ignore a self-drop and move the entire composite when dropped before another paragraph', fakeAsync(() => {
        const editor = component.editor;
        const tab = fixture.nativeElement.querySelector('.composite-tab');
        const source = editor.children[1];
        const before = editor.children[0];
        const findRange = spyOn(AngularEditor, 'findEventRange');
        const dropAt = (path: number[]) => {
            const dataTransfer = new DataTransfer();
            tab.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
            findRange.and.returnValue(Editor.range(editor, Editor.start(editor, path)));
            component.editable.elementRef.nativeElement.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }));
            flush();
            expect(component.editable.isDraggingInternally).toBeFalse();
            expect(Editor.pathRefs(editor).size).toBe(0);
        };
        selectComposite();
        dropAt([1]);
        expect(editor.children).toEqual([before, source]);
        const insert = spyOn(editor, 'insertNodes').and.stub();
        dropAt([0]);
        expect(editor.children).toEqual([before, source]);
        insert.and.callThrough();
        dropAt([0]);
        expect(editor.children).toEqual([source, before]);
    }));

    it('should reject non-selectable, missing and text paths and recheck the target before deletion', fakeAsync(() => {
        const editor = component.editor;
        for (const path of [[0], [5], [0, 0]]) {
            AngularEditor.selectElement(editor, path);
            expect(editor.selection).toBeNull();
        }
        selectComposite();
        editor.isSelectableElement = () => false;
        editor.deleteBackward('character');
        flush();
        expect(editor.selection).toBeNull();
        expect(editor.children.length).toBe(2);
    }));

    it('should only expose the selection to the nested composite, not its wrapper or children', fakeAsync(() => {
        const editor = component.editor;
        Transforms.wrapNodes(editor, { type: 'outer', children: [] } as any, { at: [1] });
        flush();
        selectComposite();
        const composite = TestCompositeBlockComponent.latestInstance!;
        expect(AngularEditor.getSelectedElement(editor)?.[1]).toEqual([1, 0]);
        expect(composite.isCollapsedAndNonReadonly).toBeTrue();
        const wrapper = ELEMENT_TO_COMPONENT.get(editor.children[1]) as BaseElementComponent;
        const paragraph = ELEMENT_TO_COMPONENT.get(composite.children[0]) as BaseElementComponent;
        expect(wrapper.selection).toBeNull();
        expect(composite.childrenContext.selection).toBeNull();
        expect(paragraph.selection).toBeNull();
    }));

    it('should keep the block intact during typing, line breaks and paste, then resume normal input', fakeAsync(() => {
        const editor = component.editor;
        const original = editor.children;
        const onError = spyOn(editor, 'onError');
        selectComposite();
        const event = new InputEvent('beforeinput', { inputType: 'insertText', data: 'x', bubbles: true, cancelable: true });
        component.editable.elementRef.nativeElement.dispatchEvent(event);
        expect(event.defaultPrevented).toBeTrue();
        component.editable.elementRef.nativeElement.dispatchEvent(
            new InputEvent('beforeinput', { inputType: 'deleteByComposition', bubbles: true, cancelable: true })
        );
        expect(editor.getMarks()).toBeNull();
        editor.insertBreak();
        editor.insertFragment([{ text: 'paste' }]);
        const data = new DataTransfer();
        data.setData('text/plain', 'first\nsecond');
        editor.insertData(data);
        flush();
        expect(onError).not.toHaveBeenCalled();
        expect(editor.children).toBe(original);
        expect(AngularEditor.isElementSelected(editor)).toBeTrue();

        Transforms.select(editor, { path: [0, 0], offset: 0 });
        editor.insertText('x');
        flush();
        expect((editor.children[0] as any).children[0].text).toBe('xBefore composite block');
    }));

    it('should copy and cut the complete composite without its header controls', fakeAsync(() => {
        const editor = component.editor;
        const composite = editor.children[1];
        const outerDelete = spyOn(editor, 'deleteFragment');
        selectComposite();
        expect(editor.getFragment()).toEqual([composite]);
        for (const type of ['copy', 'cut']) {
            const data = new DataTransfer();
            const event = new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true });
            component.editable.elementRef.nativeElement.dispatchEvent(event);
            flush();
            expect(event.defaultPrevented).toBeTrue();
            expect(data.getData('text/plain')).toBe('Inside composite body');
            expect(getClipboardFromHTMLText(data.getData('text/html'))?.elements).toEqual([composite as Element]);
            expect(editor.children.length).toBe(type === 'copy' ? 2 : 1);
            expect(outerDelete).not.toHaveBeenCalled();
        }
    }));

    it('should clear element selection when switching to readonly and not resurrect on editable restore', fakeAsync(() => {
        const tabBtn = (fixture.debugElement.nativeElement as HTMLElement).querySelector('.composite-tab') as HTMLElement;
        tabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        flush();
        expect(AngularEditor.isElementSelected(component.editor)).toBeTrue();

        component.readonly = true;
        fixture.detectChanges();
        flush();
        expect(component.editor.selection).toBeNull();
        expect(AngularEditor.isElementSelected(component.editor)).toBeFalse();

        component.readonly = false;
        fixture.detectChanges();
        flush();
        expect(component.editor.selection).toBeNull();
        expect(AngularEditor.isElementSelected(component.editor)).toBeFalse();
    }));

    it('should not hijack selection when clicking an input inside the composite header', fakeAsync(() => {
        Transforms.select(component.editor, { path: [0, 0], offset: 0 });
        flush();

        const inputEl = (fixture.debugElement.nativeElement as HTMLElement).querySelector('.composite-input') as HTMLElement;
        inputEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        flush();

        expect(AngularEditor.isElementSelected(component.editor)).toBeFalse();
        expect(Range.isCollapsed(component.editor.selection!)).toBeTrue();
        expect(component.editor.selection!.anchor.path).toEqual([0, 0]);
    }));

    it('should not intercept clicks on editable regions inside the composite element', fakeAsync(() => {
        Transforms.select(component.editor, { path: [1, 0, 0], offset: 0 });
        flush();

        const editableBody = (fixture.debugElement.nativeElement as HTMLElement).querySelector('.composite-body') as HTMLElement;
        editableBody.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        flush();

        expect(AngularEditor.isElementSelected(component.editor)).toBeFalse();
        expect(component.editor.selection!.anchor.path).toEqual([1, 0, 0]);
    }));
});
