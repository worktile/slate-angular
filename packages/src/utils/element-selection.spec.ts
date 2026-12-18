import { Component, ViewChild } from '@angular/core';
import { ComponentFixture, fakeAsync, flush, TestBed } from '@angular/core/testing';
import { createEditor, Element, Range, Transforms } from 'slate';
import { SlateEditable } from '../components/editable/editable.component';
import { AngularEditor } from '../plugins/angular-editor';
import { withAngular } from '../plugins/with-angular';
import { configureBasicEditableTestingModule } from '../testing';
import { BaseElementComponent } from '../view/base';
import { FAKE_SELECTED_ELEMENT_OFFSET, SLATE_ELEMENT_SELECT_ATTR } from './element-selection';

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
            anchor: { path: [1], offset: FAKE_SELECTED_ELEMENT_OFFSET },
            focus: { path: [1], offset: FAKE_SELECTED_ELEMENT_OFFSET }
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

    it('should delete the selected element on Backspace / Delete and deselect on Escape', fakeAsync(() => {
        const rootEl = fixture.debugElement.nativeElement as HTMLElement;
        const tabBtn = rootEl.querySelector('.composite-tab') as HTMLElement;
        const editableEl = component.editable.elementRef.nativeElement as HTMLElement;

        tabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        flush();

        editableEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        flush();
        expect(component.editor.selection).toBeNull();
        expect(component.editor.children.length).toBe(2);

        tabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        flush();

        editableEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
        flush();
        fixture.detectChanges();

        expect(AngularEditor.isElementSelected(component.editor)).toBeFalse();
        expect(component.editor.children.length).toBe(1);
        expect((component.editor.children[0] as any).type).toBe('paragraph');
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
});
