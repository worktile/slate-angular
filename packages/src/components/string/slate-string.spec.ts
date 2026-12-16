import { ComponentFixture, fakeAsync, flush, TestBed } from '@angular/core/testing';
import { AdvancedEditableComponent, configureBasicEditableTestingModule } from '../../testing';
import { Editor, Element, Text, Transforms } from 'slate';
import { SlateLeafContext, SlateViewContext } from '../../view/context';
import { SlateStringRender } from './string-render';

describe('String Render', () => {
    let component: AdvancedEditableComponent;
    let fixture: ComponentFixture<AdvancedEditableComponent>;

    beforeEach(fakeAsync(() => {
        configureBasicEditableTestingModule([AdvancedEditableComponent], []);
        fixture = TestBed.createComponent(AdvancedEditableComponent);
        component = fixture.componentInstance;
    }));

    it('should correctly render editable text', fakeAsync(() => {
        const text = `Kevin Durant`;
        component.value = [
            {
                type: 'paragraph',
                children: [{ text }],
                key: 'KD'
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        const paragraphElement = document.querySelector('[data-slate-node="element"]')!;
        const editableText = paragraphElement.querySelector('[editable-text]')!;
        expect(editableText).toBeTruthy();
        expect(editableText.getAttribute('data-slate-string')).toEqual('true');
        expect(editableText.textContent).toEqual(text);
    }));

    it('should correctly render editable text with \n', fakeAsync(() => {
        const text = `Kevin Durant
        Steve Jobs`;
        component.value = [
            {
                type: 'paragraph',
                children: [{ text }],
                key: 'KD'
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        const paragraphElement = document.querySelector('[data-slate-node="element"]')!;
        const editableText = paragraphElement.querySelector('[editable-text]')!;
        expect(editableText).toBeTruthy();
        expect(editableText.getAttribute('data-slate-string')).toEqual('true');
        expect(editableText.textContent).toEqual(text);
    }));

    it('should correctly render line break empty string', fakeAsync(() => {
        const text = ``;
        component.value = [
            {
                type: 'paragraph',
                children: [{ text }],
                key: 'KD'
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        const paragraphElement = document.querySelector('[data-slate-node="element"]')!;
        const editableText = paragraphElement.querySelector('[editable-text]')!;
        expect(editableText).toBeTruthy();
        expect(editableText.childNodes.length).toEqual(2);
        expect(editableText.firstChild!.textContent).toEqual(`\uFEFF`);
        expect(editableText.lastElementChild!.tagName).toEqual(`BR`);
    }));

    it('should remove extra children from a zero-width string when updating', fakeAsync(() => {
        const text = { text: '' } as Text;
        const parent = { type: 'paragraph', children: [text] } as Element;
        const context: SlateLeafContext = { leaf: text, text, parent, isLast: true, index: 0 };
        const viewContext: SlateViewContext = {
            editor: component.editor,
            trackBy: () => '',
            isStrictDecorate: false
        };
        const render = new SlateStringRender(context, viewContext);
        const editableText = render.render();
        editableText.appendChild(document.createTextNode('ni'));
        const temporaryInline = document.createElement('span');
        temporaryInline.textContent = 'pinyin';
        editableText.appendChild(temporaryInline);

        render.update(context, viewContext);

        expect(editableText.childNodes.length).toEqual(2);
        expect(editableText.firstChild!.textContent).toEqual('\uFEFF');
        expect(editableText.lastElementChild!.tagName).toEqual('BR');
    }));

    it('should correctly render text when text transform text from empty string to non-empty string', fakeAsync(() => {
        const text = ``;
        component.value = [
            {
                type: 'paragraph',
                children: [{ text }],
                key: 'KD'
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        const paragraphElement = document.querySelector('[data-slate-node="element"]')!;
        let editableText = paragraphElement.querySelector('[editable-text]')!;
        expect(editableText).toBeTruthy();
        expect(editableText.childNodes.length).toEqual(2);
        expect(editableText.firstChild!.textContent).toEqual(`\uFEFF`);
        expect(editableText.lastElementChild!.tagName).toEqual(`BR`);

        Transforms.select(component.editor, Editor.end(component.editor, [0]));

        const newText = 'Kevin Durant';
        Transforms.insertText(component.editor, newText);
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        editableText = paragraphElement.querySelector('[editable-text]')!;
        expect(editableText.childNodes.length).toEqual(1);
        expect(editableText.firstChild!.textContent).toEqual(newText);
    }));

    it('should correctly render text when text transform text from non-empty string empty string', fakeAsync(() => {
        const text = `Kevin Durant`;
        component.value = [
            {
                type: 'paragraph',
                children: [{ text }],
                key: 'KD'
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        const paragraphElement = document.querySelector('[data-slate-node="element"]')!;
        let editableText = paragraphElement.querySelector('[editable-text]')!;
        expect(editableText).toBeTruthy();
        expect(editableText.childNodes.length).toEqual(1);
        expect(editableText.firstChild!.textContent).toEqual(text);

        Transforms.select(component.editor, [0]);

        Transforms.delete(component.editor);
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        editableText = paragraphElement.querySelector('[editable-text]')!;
        expect(editableText.childNodes.length).toEqual(2);
        expect(editableText.firstChild!.textContent).toEqual(`\uFEFF`);
        expect(editableText.lastElementChild!.tagName).toEqual(`BR`);
    }));
});
