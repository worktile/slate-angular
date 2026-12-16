import { ComponentFixture, fakeAsync, flush, TestBed } from '@angular/core/testing';
import { AdvancedEditableComponent, configureBasicEditableTestingModule } from '../../testing';
import { Editor, Node as SlateNode, Text as SlateText, Transforms } from 'slate';
import { TEXT_TO_LEAVES_RENDER } from '../../view/render/leaves-render';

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

    it('should render and repair a line break empty string in place', fakeAsync(() => {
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
        const zeroWidthText = editableText.firstChild as Text;
        const lineBreak = editableText.lastElementChild!;
        expect(editableText.childNodes.length).toBe(2);
        expect(zeroWidthText.data).toBe('\uFEFF');
        expect(lineBreak.tagName).toBe('BR');

        zeroWidthText.appendData('ni');
        editableText.append(document.createTextNode('discard'));
        const node = SlateNode.get(component.editor, [0, 0]) as SlateText;
        TEXT_TO_LEAVES_RENDER.get(node)!.syncDOM();

        expect(paragraphElement.querySelector('[editable-text]')).toBe(editableText);
        expect(editableText.firstChild).toBe(zeroWidthText);
        expect(zeroWidthText.data).toBe('\uFEFF');
        expect(editableText.lastChild).toBe(lineBreak);
        expect(editableText.childNodes.length).toBe(2);
    }));

    it('should repair a trailing newline and its zero-width span in place', fakeAsync(() => {
        component.value = [{ type: 'paragraph', children: [{ text: 'line\n' }] }];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const paragraphElement = document.querySelector('[data-slate-node="element"]')!;
        const editableText = paragraphElement.querySelector('[editable-text]')!;
        const visibleText = editableText.firstChild as Text;
        const zeroWidthSpan = editableText.querySelector('[data-slate-zero-width]')!;
        const zeroWidthText = zeroWidthSpan.firstChild as Text;
        visibleText.appendData('ni');
        zeroWidthText.appendData('hao');
        const node = SlateNode.get(component.editor, [0, 0]) as SlateText;
        TEXT_TO_LEAVES_RENDER.get(node)!.syncDOM();

        expect(paragraphElement.querySelector('[editable-text]')).toBe(editableText);
        expect(editableText.firstChild).toBe(visibleText);
        expect(visibleText.data).toBe('line\n');
        expect(editableText.lastChild).toBe(zeroWidthSpan);
        expect(zeroWidthSpan.firstChild).toBe(zeroWidthText);
        expect(zeroWidthText.data).toBe('\uFEFF');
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
