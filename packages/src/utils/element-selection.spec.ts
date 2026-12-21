import { Component, ViewChild } from '@angular/core';
import { ComponentFixture, fakeAsync, flush, TestBed } from '@angular/core/testing';
import { createEditor, Editor, Element, Range, Transforms } from 'slate';
import { withHistory } from 'slate-history';
import { SlateEditable } from '../components/editable/editable.component';
import { AngularEditor } from '../plugins/angular-editor';
import { withAngular } from '../plugins/with-angular';
import { configureBasicEditableTestingModule } from '../testing';
import { BaseElementComponent } from '../view/base';
import { getClipboardFromHTMLText } from './clipboard/clipboard';
import { ELEMENT_TO_COMPONENT, EDITOR_TO_VIRTUAL_SCROLL_SELECTION } from './weak-maps';
import { SLATE_ELEMENT_SELECT_ATTR } from './element-selection-dom';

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
class TestCompositeBlockComponent extends BaseElementComponent {}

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

    function selectedComponent() {
        const [element] = AngularEditor.getSelectedElement(component.editor)!;
        return ELEMENT_TO_COMPONENT.get(element) as TestCompositeBlockComponent;
    }

    it('should select the composite on a non-editable header click and return focus to the editor', fakeAsync(() => {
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
        expect(selectedComponent().isCollapsedAndNonReadonly).toBeTrue();
        expect(document.activeElement).toBe(editableEl);
        expect(editableEl.querySelector(`[${SLATE_ELEMENT_SELECT_ATTR}]`)).toBeTruthy();
    }));

    it('should preserve an ordinary text caret when an element is ineligible or a void', fakeAsync(() => {
        const editor = component.editor;
        const caret = Editor.start(editor, [0]);
        Transforms.select(editor, caret);
        expect(AngularEditor.selectElement(editor, [0])).toBeFalse();
        editor.isVoid = element => element === editor.children[1];
        expect(AngularEditor.selectElement(editor, [1])).toBeFalse();
        expect(editor.selection?.anchor).toEqual(caret);
        flush();
    }));

    it('should restore whole-element selection on undo and remove only the same block on redo', fakeAsync(() => {
        const editor = withHistory(component.editor);
        const paragraph = editor.children[0];
        selectComposite();
        editor.deleteFragment();
        flush();
        expect(editor.children).toEqual([paragraph]);
        editor.undo();
        flush();
        expect(AngularEditor.getSelectedElement(editor)?.[1]).toEqual([1]);
        expect(selectedComponent().isElementSelected).toBeTrue();
        editor.redo();
        flush();
        expect(editor.children).toEqual([paragraph]);
        expect(AngularEditor.isElementSelected(editor)).toBeFalse();
    }));

    it('should clear the selection when a selected element merges into its sibling', fakeAsync(() => {
        const editor = component.editor;
        Transforms.insertNodes(editor, structuredClone(editor.children[1]), { at: [2] });
        AngularEditor.selectElement(editor, [2]);
        editor.apply({ type: 'merge_node', path: [2], position: 1, properties: {} });
        expect(editor.selection).toBeNull();
        flush();
    }));

    it('should reject a saved element selection after its target stops being selectable', fakeAsync(() => {
        const editor = withHistory(component.editor);
        selectComposite();
        const saved = editor.selection!;
        Transforms.setNodes(editor, { type: 'block-quote' } as Partial<Element>, { at: [1] });
        expect(editor.selection).toBeNull();
        Transforms.select(editor, saved);
        expect(editor.selection).toBeNull();
        const history = structuredClone(editor.history);
        Transforms.insertText(editor, 'x', { at: saved.anchor });
        expect(editor.history).toEqual(history);
        flush();
    }));

    it('should not transfer selection to a replacement block at the same path', fakeAsync(() => {
        selectComposite();
        const replacement = { ...component.value[1] };
        component.editable.writeValue([component.value[0], replacement]);
        expect(component.editor.selection).toBeNull();
        component.editor.deleteSelectedElement();
        expect(component.editor.children[1]).toBe(replacement);
        flush();
    }));

    it('should not commit an IME session from the hidden caret into a new text selection', fakeAsync(() => {
        selectComposite();
        const { editor, editable } = component;
        const original = editor.children;
        const el = editable.elementRef.nativeElement;
        el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        const range = Editor.range(editor, [0]);
        Transforms.select(editor, range);
        el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '字' }));
        flush();
        expect(editor.children).toBe(original);
        expect(editor.selection).toEqual(range);
        expect(editable.isComposing).toBeFalse();
    }));

    it('should preserve the host copy callback when element selection is disabled', fakeAsync(() => {
        component.editor.isSelectableElement = () => false;
        const onCopy = jasmine.createSpy('copy').and.callFake((event: ClipboardEvent) => event.preventDefault());
        component.editable.copy = onCopy;
        const input = fixture.nativeElement.querySelector('.composite-input') as HTMLInputElement;
        input.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true }));
        expect(onCopy).toHaveBeenCalledTimes(1);
        flush();
    }));

    it('should leave copy inside a header input to the browser', fakeAsync(() => {
        selectComposite();
        const input = fixture.nativeElement.querySelector('.composite-input') as HTMLInputElement;
        input.focus();
        input.value = 'header';
        input.select();
        const copy = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
        input.dispatchEvent(copy);
        expect(copy.defaultPrevented).toBeFalse();
        flush();
    }));

    it('should keep text editing active on SVG clicks inside editable content', fakeAsync(() => {
        const { editor } = component;
        const caret = Editor.start(editor, [1]);
        Transforms.select(editor, caret);
        flush();
        const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        fixture.nativeElement.querySelector('.composite-body').appendChild(icon);
        icon.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        flush();
        expect(editor.selection?.anchor).toEqual(caret);
    }));

    it('should reject direct Slate clipboard insertion before invoking fragment plugins', fakeAsync(() => {
        selectComposite();
        const editor = component.editor;
        const data = new DataTransfer();
        data.setData('application/x-slate-fragment', btoa(encodeURIComponent(JSON.stringify(editor.getFragment()))));
        data.setData('text/plain', 'ignored');
        const insertFragment = spyOn(editor, 'insertFragment');
        expect(editor.insertFragmentData(data)).toBeFalse();
        expect(editor.insertTextData(data)).toBeFalse();
        expect(insertFragment).not.toHaveBeenCalled();
    }));

    it('should check the selected root against the viewport and clear any cached text range', fakeAsync(() => {
        const { editor, editable } = component;
        editable['inViewportIndics'] = [0, 1];
        editable.calculateVirtualScrollSelection(Editor.range(editor, [0]));
        selectComposite();
        expect(editable.calculateVirtualScrollSelection(editor.selection)).toBe(editor.selection);
        expect(EDITOR_TO_VIRTUAL_SCROLL_SELECTION.get(editor)).toBeNull();
        editable['inViewportIndics'] = [0];
        expect(editable.calculateVirtualScrollSelection(editor.selection)).toBeNull();
    }));

    it('should keep element selected and transform path when a block is inserted above', fakeAsync(() => {
        selectComposite();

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

    for (const hook of ['beforeInput', 'keydown', 'cut'] as const) {
        it(`should not delete a different block selected by a ${hook} handler`, fakeAsync(() => {
            const { editor, editable } = component;
            Transforms.insertNodes(editor, structuredClone(editor.children[1]), { at: [2] });
            AngularEditor.selectElement(editor, [1]);
            flush();
            const original = editor.children;
            editable[hook] = () => AngularEditor.selectElement(editor, [2]);
            const options = { bubbles: true, cancelable: true };
            const events = {
                beforeInput: new InputEvent('beforeinput', { ...options, inputType: 'deleteContentBackward' }),
                keydown: new KeyboardEvent('keydown', { ...options, key: 'Backspace' }),
                cut: new ClipboardEvent('cut', { ...options, clipboardData: new DataTransfer() })
            };
            editable.elementRef.nativeElement.dispatchEvent(events[hook]);
            flush();
            expect(events[hook].defaultPrevented).toBeTrue();
            expect(editor.children).toBe(original);
            expect(AngularEditor.getSelectedElement(editor)?.[1]).toEqual([2]);
        }));
    }

    it('should ignore backspace from an active composition on the hidden caret', fakeAsync(() => {
        selectComposite();
        const { editor, editable } = component;
        const el = editable.elementRef.nativeElement;
        const original = editor.children;
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', isComposing: true, bubbles: true, cancelable: true }));
        el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        el.dispatchEvent(
            new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true, isComposing: true })
        );
        el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
        flush();
        expect(editor.children).toBe(original);
        expect(AngularEditor.isElementSelected(editor)).toBeTrue();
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
        const onError = spyOn(component.editor, 'onError');
        editable.dispatchEvent(new CompositionEvent('compositionend', { data: '', bubbles: true }));
        flush();
        expect(onError).not.toHaveBeenCalled();
        expect(anchor.textContent).toBe('\uFEFF');
        expect(window.getSelection()?.anchorOffset).toBe(1);
    }));

    it('should keep native drag data when dragging a link outside the selected element', fakeAsync(() => {
        const editor = component.editor;
        const original = editor.children;
        const link = document.createElement('a');
        link.href = 'https://example.com/';
        AngularEditor.toDOMNode(editor, original[0]).appendChild(link);
        selectComposite();
        const dataTransfer = new DataTransfer();
        dataTransfer.setData('text/uri-list', link.href);
        const start = new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer });
        link.dispatchEvent(start);
        expect(start.defaultPrevented).toBeFalse();
        expect(component.editable.isDraggingInternally).toBeFalse();
        expect(dataTransfer.getData('text/html')).toBe('');
        expect(dataTransfer.getData('text/uri-list')).toBe(link.href);
        spyOn(AngularEditor, 'findEventRange').and.returnValue(Editor.range(editor, Editor.start(editor, [0])));
        component.editable.elementRef.nativeElement.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }));
        flush();
        expect(editor.children).toBe(original);
    }));

    it('should collapse to the surviving text point when an element endpoint is missing or empty', () => {
        const editor = withAngular(createEditor());
        editor.children = [{ children: [{ text: 'abc' }] }, { children: [] }] as Element[];
        editor.isSelectableElement = () => true;
        const text = { path: [0, 0], offset: 1 };
        for (const path of [[2], [1]]) {
            Transforms.select(editor, { anchor: { path, offset: -3 }, focus: text });
            expect(editor.selection).toEqual({ anchor: text, focus: text });
        }
        Transforms.select(editor, { anchor: { path: [1], offset: -3 }, focus: { path: [2], offset: -3 } });
        expect(editor.selection).toBeNull();
    });

    it('should leave whole-element drag data and drop handling to the host', fakeAsync(() => {
        selectComposite();
        const { editor, editable } = component;
        const original = editor.children;
        const dataTransfer = new DataTransfer();
        const setFragment = spyOn(AngularEditor, 'setFragmentData');
        const insert = spyOn(AngularEditor, 'insertData');
        editable.dragStart = event => event.dataTransfer!.setData('text/plain', 'custom drag');
        const hostDrop = jasmine.createSpy('hostDrop').and.callFake((event: DragEvent) => event.preventDefault());
        editable.drop = hostDrop;
        const start = new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer });
        fixture.nativeElement.querySelector('.composite-tab').dispatchEvent(start);
        expect(start.defaultPrevented).toBeFalse();
        expect(dataTransfer.getData('text/plain')).toBe('custom drag');
        expect(setFragment).not.toHaveBeenCalled();
        expect(editable.isDraggingInternally).toBeFalse();

        const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer });
        editable.elementRef.nativeElement.dispatchEvent(drop);
        expect(hostDrop).toHaveBeenCalledWith(drop);
        expect(drop.defaultPrevented).toBeTrue();
        expect(insert).not.toHaveBeenCalled();
        editable.elementRef.nativeElement.dispatchEvent(
            new InputEvent('beforeinput', { inputType: 'deleteByDrag', bubbles: true, cancelable: true })
        );
        flush();
        expect(editor.children).toBe(original);
        expect(AngularEditor.isElementSelected(editor)).toBeTrue();
    }));

    it('should still move an ordinary text selection through the default drag handlers', fakeAsync(() => {
        spyOnProperty(navigator, 'clipboard', 'get').and.returnValue({} as any);
        const { editor, editable } = component;
        Transforms.select(editor, { anchor: Editor.start(editor, [0]), focus: { path: [0, 0], offset: 6 } });
        flush();
        const dataTransfer = new DataTransfer();
        const text = fixture.nativeElement.querySelector('[data-slate-string]');
        text.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
        expect(editable.isDraggingInternally).toBeTrue();
        expect(dataTransfer.getData('text/plain').trimEnd()).toBe('Before');
        spyOn(AngularEditor, 'findEventRange').and.returnValue(Editor.range(editor, Editor.end(editor, [0])));
        editable.elementRef.nativeElement.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }));
        flush();
        expect(editable.isDraggingInternally).toBeFalse();
        expect(Editor.string(editor, [0])).toBe(' composite blockBefore');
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
        const composite = selectedComponent();
        expect(AngularEditor.getSelectedElement(editor)?.[1]).toEqual([1, 0]);
        expect(composite.isElementSelected).toBeTrue();
        expect(composite.isCollapsedAndNonReadonly).toBeTrue();
        const wrapper = ELEMENT_TO_COMPONENT.get(editor.children[1]) as BaseElementComponent;
        const paragraph = ELEMENT_TO_COMPONENT.get(composite.children[0]) as BaseElementComponent;
        expect(wrapper.isElementSelected).toBeFalse();
        expect(wrapper.selection).toBeNull();
        expect(composite.childrenContext.selection).toBeNull();
        expect(paragraph.isElementSelected).toBeFalse();
        expect(paragraph.selection).toBeNull();

        Transforms.select(editor, Editor.start(editor, [1, 0]));
        flush();
        expect(composite.isElementSelected).toBeFalse();
        expect(composite.isCollapsedAndNonReadonly).toBeTrue();
        expect(paragraph.isElementSelected).toBeFalse();
        expect(paragraph.isCollapsedAndNonReadonly).toBeTrue();
    }));

    it('should keep the block intact during typing, line breaks and paste, then resume normal input', fakeAsync(() => {
        const editor = component.editor;
        const original = editor.children;
        const onError = spyOn(editor, 'onError');
        selectComposite();
        const editable = component.editable;
        const insertText = spyOn(editor, 'insertText').and.callThrough();
        const insertData = spyOn(editor, 'insertData').and.callThrough();
        const onInput = jasmine.createSpy('outer input handler');
        editable.paste = editable.beforeInput = editable.keydown = onInput;
        const options = { bubbles: true, cancelable: true };
        for (const event of [
            new KeyboardEvent('keydown', { ...options, key: 'Enter' }),
            new InputEvent('beforeinput', { ...options, inputType: 'insertText', data: 'x' }),
            new InputEvent('beforeinput', { ...options, inputType: 'insertFromPaste' }),
            new ClipboardEvent('paste', { ...options, clipboardData: new DataTransfer() })
        ]) {
            editable.elementRef.nativeElement.dispatchEvent(event);
            expect(event.defaultPrevented).toBeTrue();
        }
        editable.elementRef.nativeElement.dispatchEvent(new CompositionEvent('compositionstart', options));
        editable.elementRef.nativeElement.dispatchEvent(new CompositionEvent('compositionend', { ...options, data: '字' }));
        expect(onInput).not.toHaveBeenCalled();
        expect(insertText).not.toHaveBeenCalled();
        expect(insertData).not.toHaveBeenCalled();
        component.editable.elementRef.nativeElement.dispatchEvent(
            new InputEvent('beforeinput', { inputType: 'deleteByComposition', bubbles: true, cancelable: true })
        );
        expect(editor.getMarks()).toBeNull();
        editor.insertBreak();
        editor.insertSoftBreak();
        editor.addMark('bold', true);
        editor.insertText('ignored');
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
        expect((editor.children[0] as Element).children).toEqual([{ text: 'xBefore composite block' }]);
    }));

    it('should guard explicit element points and ranges while allowing edits at a real text point', fakeAsync(() => {
        const editor = withHistory(component.editor);
        Transforms.select(editor, Editor.start(editor, [0]));
        editor.insertText('a');
        editor.undo();
        selectComposite();
        const selection = editor.selection!;
        const original = editor.children;
        editor.insertText('x', { at: selection });
        editor.insertFragment([{ text: 'paste' }], { at: selection.anchor });
        Transforms.insertNodes(editor, { type: 'paragraph', children: [{ text: 'file' }] } as Element, { at: selection });
        Transforms.insertText(editor, 'x', { at: selection.anchor });
        Transforms.insertText(editor, 'x');
        expect(editor.history.undos.length).toBe(0);
        expect(editor.history.redos.length).toBe(1);
        expect(editor.children).toBe(original);
        editor.insertText('x', { at: Editor.start(editor, [0]) });
        flush();
        expect(Editor.string(editor, [0])).toBe('xBefore composite block');
        Transforms.delete(editor, { at: Editor.start(editor, [0]) });
        expect(Editor.string(editor, [0])).toBe('Before composite block');
        expect(editor.selection).toEqual(selection);
    }));

    it('should delete the selected block via Transforms.delete and respect an explicit different target', fakeAsync(() => {
        const editor = component.editor;
        const paragraph = editor.children[0];
        const other = { type: 'composite', children: [{ type: 'paragraph', children: [{ text: 'Other' }] }] } as any;
        Transforms.insertNodes(editor, other, { at: [2] });
        AngularEditor.selectElement(editor, [2]);
        const target = editor.selection!.anchor;
        AngularEditor.selectElement(editor, [1]);
        Transforms.delete(editor, { at: { ...target, path: [0, 0] } });
        expect(editor.children[0]).toBe(paragraph);
        Transforms.delete(editor, { at: target });
        expect(editor.children.length).toBe(2);
        expect(Editor.string(editor, [1])).toBe('Inside composite body');
        expect(AngularEditor.isElementSelected(editor)).toBeTrue();
        Transforms.delete(editor);
        flush();
        expect(editor.children).toEqual([paragraph]);
    }));

    it('should paste a Slate fragment at a text caret without falling back to plain text', fakeAsync(() => {
        const editor = component.editor;
        selectComposite();
        const data = new DataTransfer();
        editor.setFragmentData(data);
        const fragment = editor.getFragment();
        Transforms.select(editor, Editor.start(editor, [0]));
        const insertFragment = spyOn(editor, 'insertFragment');
        const insertTextData = spyOn(editor, 'insertTextData');
        editor.insertData(data);
        flush();
        expect(insertFragment).toHaveBeenCalledOnceWith(fragment);
        expect(insertTextData).not.toHaveBeenCalled();
    }));

    it('should skip both fragment insertion and text fallback if the selection changes to a whole element', fakeAsync(() => {
        const editor = component.editor;
        selectComposite();
        const data = new DataTransfer();
        editor.setFragmentData(data);
        Transforms.select(editor, Editor.start(editor, [0]));
        const insertFragment = spyOn(editor, 'insertFragment');
        const insertTextData = spyOn(editor, 'insertTextData');
        editor.insertData(data);
        AngularEditor.selectElement(editor, [1]);
        flush();
        expect(insertFragment).not.toHaveBeenCalled();
        expect(insertTextData).not.toHaveBeenCalled();
        expect(AngularEditor.isElementSelected(editor)).toBeTrue();
    }));

    it('should recheck selection after reading multiline clipboard data', fakeAsync(() => {
        const editor = component.editor;
        const original = editor.children;
        Transforms.select(editor, Editor.start(editor, [0]));
        const data = new DataTransfer();
        data.setData('text/plain', 'first\nsecond');
        const insertText = spyOn(editor, 'insertText').and.callThrough();
        const splitNodes = spyOn(editor, 'splitNodes').and.callThrough();
        let inserted: boolean | undefined;
        editor.customInsertTextData(data).then(result => (inserted = result));
        AngularEditor.selectElement(editor, [1]);
        flush();
        expect(inserted).toBeFalse();
        expect(insertText).not.toHaveBeenCalled();
        expect(splitNodes).not.toHaveBeenCalled();
        expect(editor.children).toBe(original);
        expect(AngularEditor.isElementSelected(editor)).toBeTrue();
    }));

    it('should serialize the fragment returned by the host copy hook', fakeAsync(() => {
        selectComposite();
        const editor = component.editor;
        const cleaned: Element = { type: 'paragraph', children: [{ text: 'cleaned' }] };
        spyOn(editor, 'getFragment').and.returnValue([cleaned]);
        const data = new DataTransfer();
        editor.setFragmentData(data);
        expect(getClipboardFromHTMLText(data.getData('text/html'))?.elements).toEqual([cleaned]);
        expect(data.getData('text/plain')).toBe('cleaned');
        expect(Editor.string(editor, [1])).toBe('Inside composite body');
    }));

    it('should fall back to the system clipboard when copy has no DataTransfer', fakeAsync(() => {
        const clipboard = jasmine.createSpyObj<Clipboard>('clipboard', ['writeText']);
        clipboard.writeText.and.resolveTo();
        spyOnProperty(navigator, 'clipboard', 'get').and.returnValue(clipboard);
        selectComposite();
        component.editable.elementRef.nativeElement.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true }));
        flush();
        expect(clipboard.writeText).toHaveBeenCalledTimes(1);
        const html = clipboard.writeText.calls.mostRecent().args[0];
        expect(getClipboardFromHTMLText(html)?.elements).toEqual([component.editor.children[1] as Element]);
    }));

    it('should copy and cut the complete composite without its header controls', fakeAsync(() => {
        const editor = component.editor;
        const composite = editor.children[1];
        const outerDelete = spyOn(editor, 'deleteCutData');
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
        selectComposite();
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
