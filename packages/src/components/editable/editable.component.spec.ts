import { ComponentFixture, fakeAsync, flush, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { AngularEditor, getClipboardFromHTMLText } from 'slate-angular';
import { AdvancedEditableComponent, configureBasicEditableTestingModule, dispatchFakeEvent } from '../../testing';
import { Editor, Element as SlateElement, Node as SlateNode, Path, Range, Transforms } from 'slate';
import { IS_FOCUSED } from 'slate-dom';

describe('Editable Component', () => {
    let component: AdvancedEditableComponent;
    let fixture: ComponentFixture<AdvancedEditableComponent>;

    beforeEach(fakeAsync(() => {
        configureBasicEditableTestingModule([AdvancedEditableComponent], []);
        fixture = TestBed.createComponent(AdvancedEditableComponent);
        component = fixture.componentInstance;
    }));

    it('decorate', fakeAsync(() => {
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        let testingLeaf;
        testingLeaf = (fixture.debugElement.nativeNode as HTMLElement).querySelector('.testing-leaf');
        expect(testingLeaf).toBeFalsy();

        const keywords1 = 'text';
        component.generateDecorate(keywords1);
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        testingLeaf = (fixture.debugElement.nativeNode as HTMLElement).querySelector('.testing-leaf');
        expect(testingLeaf).toBeTruthy();
        expect(testingLeaf!.textContent).toEqual(keywords1);

        const keywords2 = 'text';
        component.generateDecorate(keywords2);
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        testingLeaf = (fixture.debugElement.nativeNode as HTMLElement).querySelector('.testing-leaf');
        expect(testingLeaf).toBeTruthy();
        expect(testingLeaf!.textContent).toEqual(keywords2);
    }));

    it('should rerender when data reference changes', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'Stephen Curry' }],
                key: 'Curry'
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        let paragraphElement = document.querySelector('[data-slate-node="element"]');
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'Stephen Curry' }],
                key: 'Curry'
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        let newParagraphElement = document.querySelector('[data-slate-node="element"]');
        expect(paragraphElement === newParagraphElement).toBeFalse();
    }));

    it('should not rerender when set trackBy', fakeAsync(() => {
        component.trackBy = element => {
            return (element as any)['key'];
        };
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'Stephen Curry' }],
                key: 'Curry'
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        let paragraphElement = document.querySelector('[data-slate-node="element"]');
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'Stephen Curry' }],
                key: 'Curry'
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        let newParagraphElement = document.querySelector('[data-slate-node="element"]');
        expect(paragraphElement === newParagraphElement).toBeTrue();
    }));

    it('should use default logic to show placeholder when set placeholder value', fakeAsync(() => {
        const placeholder = 'hello world';
        component.placeholder = placeholder;
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: '' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        const placeholderLeaf = document.querySelector('[data-slate-placeholder="true"]');
        expect(placeholderLeaf).not.toBeNull();

        AngularEditor.focus(component.editor);
        const inputElement = document.querySelector('[editable-text]');
        dispatchFakeEvent(inputElement!, 'compositionstart', true);
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        let placeholderLeafWithComposition = document.querySelector('[data-slate-placeholder="true"]');
        expect(placeholderLeafWithComposition).toBeNull();

        // and disappear when editor has content
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'input...' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        let placeholderLeafWithContent = document.querySelector('[data-slate-placeholder="true"]');
        expect(placeholderLeafWithContent).toBeNull();
    }));

    it('should clear isComposing on forceRender when selection is null', fakeAsync(() => {
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        editable.isComposing = true;
        Transforms.deselect(component.editor);

        expect(() => {
            editable.forceRender();
            flush();
        }).not.toThrow();
        expect(editable.isComposing).toBeFalse();
    }));

    it('should restore composing DOM when forceRender loses the Slate selection', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'hello world' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        const textDom = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const stringEl = textDom.querySelector('[data-slate-string="true"]') as HTMLElement;
        stringEl.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, composed: true }));
        editable.isComposing = true;

        // Simulate incomplete IME text left in the DOM, then a remote update clearing selection.
        stringEl.textContent = 'hello拼音 world';
        Transforms.deselect(component.editor);
        editable.forceRender();
        component.readonly = true;
        flush();
        fixture.detectChanges();

        expect(editable.isComposing).toBeFalse();
        expect(stringEl.textContent).toEqual('hello world');
        expect(Editor.string(component.editor, [])).toEqual('hello world');
    }));

    it('should clear focus and composing state when switching to readonly', fakeAsync(() => {
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        AngularEditor.focus(component.editor);
        editable.isComposing = true;
        IS_FOCUSED.set(component.editor, true);
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        expect(editable.isComposing).toBeFalse();
        expect(IS_FOCUSED.get(component.editor)).toBeFalsy();
    }));

    it('should clear focus and composing state on blur while readonly', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'hello world' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        editable.isComposing = true;
        IS_FOCUSED.set(component.editor, true);
        const textDom = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const stringEl = textDom.querySelector('[data-slate-string="true"]') as HTMLElement;
        stringEl.textContent = 'hello拼音 world';
        const editorElement = AngularEditor.toDOMNode(component.editor, component.editor);
        editorElement.dispatchEvent(new FocusEvent('blur'));

        expect(editable.isComposing).toBeFalse();
        expect(IS_FOCUSED.get(component.editor)).toBeFalsy();
        expect(stringEl.textContent).toBe('hello world');
    }));

    it('should keep a pending aborted composition restore when readonly blur fires', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'hello world' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        editable.isComposing = true;
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const textDom = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const stringEl = textDom.querySelector('[data-slate-string="true"]') as HTMLElement;
        stringEl.textContent = 'hello拼音 world';
        (editable as any).scheduleAbortedCompositionDomRestore([0, 0]);
        const restoreTimer = (editable as any).abortedCompositionRestoreTimer;
        AngularEditor.toDOMNode(component.editor, component.editor).dispatchEvent(new FocusEvent('blur'));
        expect((editable as any).abortedCompositionRestoreTimer).toBe(restoreTimer);
        flush();
        fixture.detectChanges();

        expect(stringEl.textContent).toEqual('hello world');
    }));

    it('should discard aborted compositionend text instead of inserting it', fakeAsync(() => {
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        const before = Editor.string(component.editor, []);
        editable.isComposing = true;
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editorElement = AngularEditor.toDOMNode(component.editor, component.editor);
        editorElement.dispatchEvent(new CompositionEvent('compositionend', { data: 'ni', bubbles: true }));
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        expect(Editor.string(component.editor, [])).toEqual(before);
    }));

    it('should restore aborted composition DOM on compositionend without a saved path', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'hello world' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        editable.isComposing = true;
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        (editable as any).abortedCompositionRef?.unref();
        (editable as any).abortedCompositionRef = null;
        const textDom = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const stringEl = textDom.querySelector('[data-slate-string="true"]') as HTMLElement;
        stringEl.textContent = 'hello拼音 world';

        AngularEditor.toDOMNode(component.editor, component.editor).dispatchEvent(
            new CompositionEvent('compositionend', { data: '拼音', bubbles: true })
        );

        expect(stringEl.textContent).toBe('hello world');
        expect(Editor.string(component.editor, [])).toBe('hello world');
        expect(editable.isComposing).toBeFalse();
    }));

    it('should restore mid-text DOM leftovers after aborted composition', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'hello world' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        editable.isComposing = true;

        const textDom = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const stringEl = textDom.querySelector('[data-slate-string="true"]') as HTMLElement;
        // Simulate browser committing incomplete IME text in the middle.
        stringEl.textContent = 'helloXXworld';
        expect(stringEl.textContent).toEqual('helloXXworld');

        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        expect(stringEl.textContent).toEqual('hello world');
        expect(Editor.string(component.editor, [])).toEqual('hello world');
    }));

    it('should restore every decorated leaf after aborted composition', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'hello world' }]
            }
        ];
        component.generateDecorate('world');
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        const textDom = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const strings = Array.from(textDom.querySelectorAll<HTMLElement>('[data-slate-string="true"]')).filter(
            el => !el.hasAttribute('data-slate-zero-width')
        );
        const before = strings.map(el => el.textContent);
        expect(strings.length).toBeGreaterThan(1);

        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        editable.isComposing = true;
        strings[0].textContent = 'helloXX';
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        expect(strings.map(el => el.textContent)).toEqual(before);
        expect(Editor.string(component.editor, [])).toEqual('hello world');
    }));

    it('should restore leaves decorated by an ancestor element after aborted composition', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'hello world' }]
            }
        ];
        component.decorate = ([node, path]) =>
            SlateElement.isElement(node) && Path.equals(path, [0])
                ? [
                      {
                          anchor: { path: [0, 0], offset: 0 },
                          focus: { path: [0, 0], offset: 5 },
                          highlight: true
                      }
                  ]
                : [];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        const textDom = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const strings = Array.from(textDom.querySelectorAll<HTMLElement>('[data-slate-string="true"]')).filter(
            el => !el.hasAttribute('data-slate-zero-width')
        );
        expect(strings.length).toBeGreaterThan(1);
        const before = strings.map(el => el.textContent);

        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        editable.isComposing = true;
        strings[0].textContent = 'helloXX';
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        expect(strings.map(el => el.textContent)).toEqual(before);
        expect(Editor.string(component.editor, [])).toBe('hello world');
    }));

    it('should restore zero-width and trailing-newline DOM after aborted composition', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: '' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        Transforms.select(component.editor, { path: [0, 0], offset: 0 });
        editable.isComposing = true;
        const emptyString = document.querySelector('[data-slate-zero-width="n"]') as HTMLElement;
        emptyString.firstChild!.textContent = 'ni';
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        expect(emptyString.firstChild!.textContent).toBe('\uFEFF');
        expect(emptyString.querySelector('br')).not.toBeNull();

        component.readonly = false;
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'hello\n' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const compatibleString = document.querySelector('[data-slate-string="true"]') as HTMLElement;
        const zeroWidthSpan = compatibleString.querySelector('[data-slate-zero-width]') as HTMLElement;
        const nextEditable = component.editableComponent;
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        nextEditable.isComposing = true;
        zeroWidthSpan.firstChild!.textContent = 'ni';
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        expect(zeroWidthSpan.textContent).toBe('\uFEFF');
        expect(Editor.string(component.editor, [])).toBe('hello\n');
    }));

    it('should keep expanded selection when switching to readonly without composing', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'hello world' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        Transforms.select(component.editor, {
            anchor: { path: [0, 0], offset: 0 },
            focus: { path: [0, 0], offset: 5 }
        });
        expect(Range.isExpanded(component.editor.selection!)).toBeTrue();

        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        expect(Range.isExpanded(component.editor.selection!)).toBeTrue();
        expect(Range.equals(component.editor.selection!, {
            anchor: { path: [0, 0], offset: 0 },
            focus: { path: [0, 0], offset: 5 }
        })).toBeTrue();
    }));

    it('should not rewrite decorated multi-leaf DOM when toggling readonly without composing', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'hello world' }]
            }
        ];
        component.generateDecorate('world');
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const textDom = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const stringEls = Array.from(textDom.querySelectorAll<HTMLElement>('[data-slate-string="true"]')).filter(
            el => !el.hasAttribute('data-slate-zero-width')
        );
        expect(stringEls.length).toBeGreaterThan(1);
        const before = stringEls.map(el => el.textContent);

        Transforms.select(component.editor, {
            anchor: { path: [0, 0], offset: 0 },
            focus: { path: [0, 0], offset: 5 }
        });
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        component.readonly = false;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const afterEls = Array.from(textDom.querySelectorAll<HTMLElement>('[data-slate-string="true"]')).filter(
            el => !el.hasAttribute('data-slate-zero-width')
        );
        expect(afterEls.map(el => el.textContent)).toEqual(before);
        expect(Editor.string(component.editor, [])).toEqual('hello world');
    }));

    it('should discard compositionend that arrives after reconnect', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'hello world' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        editable.isComposing = true;

        const textDom = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const stringEl = textDom.querySelector('[data-slate-string="true"]') as HTMLElement;
        stringEl.textContent = 'helloXXworld';

        // Offline interrupts composition.
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        expect(stringEl.textContent).toEqual('hello world');

        // Network recovers before compositionend arrives.
        component.readonly = false;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        // Browser may commit incomplete IME text again when compositionend finally fires.
        const textDomAfterReconnect = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const stringElAfterReconnect = textDomAfterReconnect.querySelector('[data-slate-string="true"]') as HTMLElement;
        stringElAfterReconnect.textContent = 'helloXXworld';
        const editorElement = AngularEditor.toDOMNode(component.editor, component.editor);
        editorElement.dispatchEvent(new CompositionEvent('compositionend', { data: 'XX', bubbles: true }));
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        expect(Editor.string(component.editor, [])).toEqual('hello world');
        expect(stringElAfterReconnect.textContent).toEqual('hello world');
        expect(editable.isComposing).toBeFalse();
    }));

    it('should restore the aborted composition text after collaborative path changes', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'prefix' }]
            },
            {
                type: 'paragraph',
                children: [{ text: 'hello world' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        Transforms.select(component.editor, { path: [1, 0], offset: 5 });
        editable.isComposing = true;
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        component.readonly = false;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        Transforms.insertNodes(
            component.editor,
            { type: 'paragraph', children: [{ text: 'remote insertion' }] },
            { at: [0] }
        );
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const movedText = SlateNode.get(component.editor, [2, 0]);
        const textDom = AngularEditor.toDOMNode(component.editor, movedText) as HTMLElement;
        const stringEl = textDom.querySelector('[data-slate-string="true"]') as HTMLElement;
        stringEl.textContent = 'helloXXworld';
        textDom.dispatchEvent(new CompositionEvent('compositionend', { data: '', bubbles: true }));
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        expect(SlateNode.string(movedText)).toBe('hello world');
        expect(stringEl.textContent).toBe('hello world');
    }));

    it('should not intercept composition termination events from controls inside a void', fakeAsync(() => {
        const originalIsVoid = component.editor.isVoid;
        component.editor.isVoid = (element: any) => element.type === 'image' || originalIsVoid(element);
        component.value = [
            { type: 'paragraph', children: [{ text: 'editable text' }] },
            { type: 'image', children: [{ text: '' }] }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        Transforms.select(component.editor, { path: [0, 0], offset: 4 });
        editable.isComposing = true;
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        component.readonly = false;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const voidElement = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [1])) as HTMLElement;
        const control = document.createElement('button');
        control.textContent = 'void control';
        voidElement.appendChild(control);

        const restoreSpy = spyOn(editable as any, 'scheduleAbortedCompositionDomRestore').and.callThrough();
        control.dispatchEvent(
            new InputEvent('beforeinput', {
                inputType: 'deleteCompositionText',
                bubbles: true,
                cancelable: true
            })
        );
        control.dispatchEvent(new CompositionEvent('compositionend', { data: 'unfinished', bubbles: true }));
        flush();

        expect(restoreSpy).not.toHaveBeenCalled();
        expect(control.textContent).toBe('void control');
    }));

    it('should not clear aborted composition for beforeinput from a void control', fakeAsync(() => {
        const originalIsVoid = component.editor.isVoid;
        component.editor.isVoid = (element: any) => element.type === 'image' || originalIsVoid(element);
        component.value = [
            { type: 'paragraph', children: [{ text: 'hello world' }] },
            { type: 'image', children: [{ text: '' }] }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        (editable as any).compositionAborted = true;
        spyOn(editable as any, 'isDOMEventHandled').and.returnValue(true);
        const stringDom = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const stringEl = stringDom.querySelector('[data-slate-string="true"]') as HTMLElement;
        stringEl.textContent = 'helloXXworld';
        const voidElement = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [1])) as HTMLElement;
        const control = document.createElement('button');
        voidElement.appendChild(control);

        control.dispatchEvent(
            new InputEvent('beforeinput', {
                inputType: 'insertText',
                data: '!',
                bubbles: true,
                cancelable: true
            })
        );

        expect((editable as any).compositionAborted).toBeTrue();
        expect(stringEl.textContent).toBe('helloXXworld');
    }));

    it('should keep an interrupted composition restore pending for compositionstart inside a void', fakeAsync(() => {
        const originalIsVoid = component.editor.isVoid;
        component.editor.isVoid = (element: any) => element.type === 'image' || originalIsVoid(element);
        component.value = [
            { type: 'paragraph', children: [{ text: 'hello world' }] },
            { type: 'image', children: [{ text: '' }] }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        editable.isComposing = true;
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        component.readonly = false;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        AngularEditor.focus(component.editor);

        const textDom = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const stringEl = textDom.querySelector('[data-slate-string="true"]') as HTMLElement;
        stringEl.textContent = 'helloXXworld';
        (editable as any).compositionAborted = true;
        (editable as any).scheduleAbortedCompositionDomRestore([0, 0]);

        const voidElement = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [1])) as HTMLElement;
        const control = document.createElement('button');
        voidElement.appendChild(control);
        control.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));

        expect((editable as any).abortedCompositionRestoreTimer).toBeTruthy();
        flush();

        expect(stringEl.textContent).toBe('hello world');
    }));

    it('should restore interrupted composition DOM before starting a new composition', fakeAsync(() => {
        component.value = [{ type: 'paragraph', children: [{ text: 'hello world' }] }];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        AngularEditor.focus(component.editor);
        editable.isComposing = true;
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        component.readonly = false;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        AngularEditor.focus(component.editor);

        const textDom = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const stringEl = textDom.querySelector('[data-slate-string="true"]') as HTMLElement;
        stringEl.textContent = 'helloXXworld';
        stringEl.dispatchEvent(
            new InputEvent('beforeinput', {
                inputType: 'deleteCompositionText',
                bubbles: true,
                cancelable: true
            })
        );

        stringEl.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));

        expect(stringEl.textContent).toBe('hello world');
        expect((editable as any).abortedCompositionRestoreTimer).toBeNull();
        expect(editable.isComposing).toBeTrue();
    }));

    it('should clear interrupted IME DOM before accepting Safari insertText after deleteCompositionText', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'hello world' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        AngularEditor.focus(component.editor);
        editable.isComposing = true;
        component.readonly = true;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        component.readonly = false;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        AngularEditor.focus(component.editor);

        const textDom = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const stringEl = textDom.querySelector('[data-slate-string="true"]') as HTMLElement;
        // Safari can leave the interrupted composition in the DOM until the next key ends it.
        stringEl.textContent = 'helloXXworld';
        stringEl.dispatchEvent(
            new InputEvent('beforeinput', {
                inputType: 'deleteCompositionText',
                bubbles: true,
                cancelable: true
            })
        );

        // The next ordinary key must repair the stale DOM before applying its own input.
        stringEl.dispatchEvent(
            new InputEvent('beforeinput', {
                inputType: 'insertText',
                data: '!',
                bubbles: true,
                cancelable: true
            })
        );
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        expect(Editor.string(component.editor, [])).toEqual('hello! world');
        expect(stringEl.textContent).toEqual('hello! world');
    }));

    it('should restore interrupted composition DOM for ordinary beforeinput types without a saved path', fakeAsync(() => {
        component.value = [{ type: 'paragraph', children: [{ text: 'hello world' }] }];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editable = component.editableComponent;
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });
        AngularEditor.focus(component.editor);
        const textDom = AngularEditor.toDOMNode(component.editor, SlateNode.get(component.editor, [0, 0])) as HTMLElement;
        const stringEl = textDom.querySelector('[data-slate-string="true"]') as HTMLElement;
        spyOn(editable as any, 'isDOMEventHandled').and.returnValue(true);

        for (const inputType of [
            'insertParagraph',
            'insertFromPaste',
            'deleteWordBackward',
            'deleteByCut',
            'formatBold',
            'historyUndo'
        ]) {
            (editable as any).compositionAborted = true;
            (editable as any).abortedCompositionRef = null;
            stringEl.textContent = 'helloXXworld';
            stringEl.dispatchEvent(
                new InputEvent('beforeinput', {
                    inputType,
                    bubbles: true,
                    cancelable: true
                })
            );

            expect(stringEl.textContent).withContext(inputType).toBe('hello world');
            expect((editable as any).compositionAborted).withContext(inputType).toBeFalse();
        }
    }));

    it('should resolve an interrupted composition path when ShadowRoot has no getSelection', fakeAsync(() => {
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: 'hello world' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        Transforms.select(component.editor, { path: [0, 0], offset: 5 });

        const shadowRoot = document.createElement('div').attachShadow({ mode: 'open' });
        Object.defineProperty(shadowRoot, 'getSelection', { configurable: true, value: undefined });
        const findRootSpy = spyOn(AngularEditor, 'findDocumentOrShadowRoot').and.returnValue(shadowRoot);
        const path = (component.editableComponent as any).resolveAbortedCompositionPath({});
        findRootSpy.and.callThrough();

        expect(path).toEqual([0, 0]);
    }));

    it('should update placeholder text when reset plaeceholder parameter', fakeAsync(() => {
        const placeholder = 'hello world';
        component.placeholder = placeholder;
        component.value = [
            {
                type: 'paragraph',
                children: [{ text: '' }]
            }
        ];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        const placeholderLeaf = document.querySelector<HTMLSpanElement>('[data-slate-placeholder="true"]');
        expect(placeholderLeaf!.innerText).toEqual(placeholder);
        const newPlaceholder = 'new placeholder ...';
        component.placeholder = newPlaceholder;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        expect(placeholderLeaf!.innerText).toEqual(newPlaceholder);
    }));

    it(`should execute custom scroll into view`, fakeAsync(() => {
        spyOn(component, 'scrollSelectionIntoView').and.callThrough();

        const value = new Array(50).fill(0).map((value, index: number) => {
            return {
                type: 'paragraph',
                children: [{ text: `${index}` }]
            };
        });
        component.value = value;
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        expect(component.scrollSelectionIntoView).toHaveBeenCalledTimes(0);

        AngularEditor.focus(component.editor);
        Transforms.select(component.editor, Editor.end(component.editor, [value.length - 1]));

        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        expect(component.scrollSelectionIntoView).toHaveBeenCalledTimes(1);
    }));

    it('should not sync selection when a text input outside the editor is focused', fakeAsync(() => {
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        const externalInput = document.createElement('input');
        document.body.appendChild(externalInput);
        const selection = { anchor: { path: [0, 0], offset: 3 }, focus: { path: [0, 0], offset: 3 } };
        AngularEditor.focus(component.editor);
        Transforms.select(component.editor, selection);
        flush();
        fixture.detectChanges();

        // simulate Firefox: the DOM selection stays in the editor (and gets out of sync) after an external input is focused,
        // stub activeElement since Chrome moves focus to the editor when setting a DOM selection in it
        const textNode = document.querySelector('[editable-text]')!.firstChild!;
        window.getSelection()!.setBaseAndExtent(textNode, 1, textNode, 1);
        spyOnProperty(document, 'activeElement').and.returnValue(externalInput);

        const setBaseAndExtentSpy = spyOn(Selection.prototype, 'setBaseAndExtent').and.callThrough();
        component.generateDecorate('editable');
        fixture.detectChanges();
        flush();
        fixture.detectChanges();
        expect(setBaseAndExtentSpy).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(externalInput);

        dispatchFakeEvent(document, 'selectionchange');
        expect(component.editor.selection).toEqual(selection);
        externalInput.remove();
    }));

    describe('visibility rendering without virtual scroll', () => {
        const setupCollapsibleHeading = () => {
            component.editor.isVisible = element => {
                const index = component.editor.children.indexOf(element);
                if (index <= 0) {
                    return true;
                }
                const first = component.editor.children[0] as any;
                if (first.collapsed && (element as any).type !== 'heading') {
                    return false;
                }
                return true;
            };
            component.editor.getAllVisibleStates = () => component.editor.children.map(child => component.editor.isVisible(child as any));
        };

        it('should not render invisible elements and preserve real indices for visible elements', fakeAsync(() => {
            setupCollapsibleHeading();
            component.value = [
                { type: 'heading', collapsed: true, children: [{ text: 'Heading 1' }] } as any,
                { type: 'paragraph', children: [{ text: 'Hidden 1' }] },
                { type: 'paragraph', children: [{ text: 'Hidden 2' }] },
                { type: 'heading', collapsed: false, children: [{ text: 'Heading 2' }] } as any
            ];
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            const rootEl = fixture.debugElement.nativeElement as HTMLElement;
            const renderedElements = rootEl.querySelectorAll('[data-slate-node="element"]');
            expect(renderedElements.length).toBe(2);
            expect(renderedElements[0].textContent).toContain('Heading 1');
            expect(renderedElements[1].textContent).toContain('Heading 2');
            expect(AngularEditor.findPath(component.editor, component.editor.children[0])).toEqual([0]);
            expect(AngularEditor.findPath(component.editor, component.editor.children[3])).toEqual([3]);
        }));

        it('should mount hidden elements on expand and destroy them on collapse in order', fakeAsync(() => {
            setupCollapsibleHeading();
            component.value = [
                { type: 'heading', collapsed: true, children: [{ text: 'Heading 1' }] } as any,
                { type: 'paragraph', children: [{ text: 'Hidden 1' }] },
                { type: 'paragraph', children: [{ text: 'Hidden 2' }] },
                { type: 'heading', collapsed: false, children: [{ text: 'Heading 2' }] } as any
            ];
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            // expand
            Transforms.setNodes(component.editor, { collapsed: false } as any, { at: [0] });
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            const rootEl = fixture.debugElement.nativeElement as HTMLElement;
            let renderedElements = rootEl.querySelectorAll('[data-slate-node="element"]');
            expect(renderedElements.length).toBe(4);
            expect(Array.from(renderedElements).map(el => el.textContent?.trim())).toEqual([
                'Heading 1',
                'Hidden 1',
                'Hidden 2',
                'Heading 2'
            ]);
            expect(AngularEditor.findPath(component.editor, component.editor.children[3])).toEqual([3]);

            // collapse again
            Transforms.setNodes(component.editor, { collapsed: true } as any, { at: [0] });
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            renderedElements = rootEl.querySelectorAll('[data-slate-node="element"]');
            expect(renderedElements.length).toBe(2);
            expect(renderedElements[0].textContent).toContain('Heading 1');
            expect(renderedElements[1].textContent).toContain('Heading 2');
            expect(AngularEditor.findPath(component.editor, component.editor.children[3])).toEqual([3]);
        }));

        it('should update real indices of visible elements when hidden elements are inserted above', fakeAsync(() => {
            setupCollapsibleHeading();
            component.value = [
                { type: 'heading', collapsed: true, children: [{ text: 'Heading 1' }] } as any,
                { type: 'paragraph', children: [{ text: 'Hidden 1' }] },
                { type: 'heading', collapsed: false, children: [{ text: 'Heading 2' }] } as any
            ];
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            expect(AngularEditor.findPath(component.editor, component.editor.children[2])).toEqual([2]);

            Transforms.insertNodes(component.editor, { type: 'paragraph', children: [{ text: 'Hidden 2' }] }, { at: [2] });
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            const rootEl = fixture.debugElement.nativeElement as HTMLElement;
            const renderedElements = rootEl.querySelectorAll('[data-slate-node="element"]');
            expect(renderedElements.length).toBe(2);
            expect(AngularEditor.findPath(component.editor, component.editor.children[3])).toEqual([3]);
        }));

        it('should deselect without throwing when selection lands inside an invisible element', fakeAsync(() => {
            component.editor.getAllVisibleStates = () => [true, false];
            component.value = [
                { type: 'paragraph', children: [{ text: 'Visible' }] },
                { type: 'paragraph', children: [{ text: 'Hidden' }] }
            ];
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            expect(() => {
                Transforms.select(component.editor, { anchor: { path: [1, 0], offset: 0 }, focus: { path: [1, 0], offset: 0 } });
                fixture.detectChanges();
                flush();
                fixture.detectChanges();
            }).not.toThrow();
            expect(component.editor.selection).toBeNull();
        }));
    });

    describe('readonly trailing boundary selection and copy', () => {
        const externalElements: HTMLElement[] = [];

        const renderReadonlyValue = (value: any) => {
            component.readonly = true;
            component.value = value;
            fixture.detectChanges();
            flush();
            fixture.detectChanges();
        };

        const createExternalSibling = (text: string, options: { className?: string; userSelect?: string } = {}) => {
            const editable = (fixture.nativeElement as HTMLElement).querySelector('slate-editable')!;
            const el = document.createElement('span');
            if (options.className) {
                el.className = options.className;
            }
            if (options.userSelect) {
                el.style.userSelect = options.userSelect;
            }
            el.textContent = text;
            editable.parentElement!.appendChild(el);
            externalElements.push(el);
            return el;
        };

        const selectDomRange = (startContainer: Node, startOffset: number, endContainer: Node, endOffset: number) => {
            const selection = window.getSelection()!;
            const range = document.createRange();
            range.setStart(startContainer, startOffset);
            range.setEnd(endContainer, endOffset);
            selection.removeAllRanges();
            selection.addRange(range);
        };

        const dispatchCopyEvent = (target: EventTarget) => {
            const clipboardData = new DataTransfer();
            const event = new Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent;
            Object.defineProperty(event, 'clipboardData', { value: clipboardData });
            target.dispatchEvent(event);
            return { event, clipboardData };
        };

        afterEach(() => {
            window.getSelection()?.removeAllRanges();
            while (externalElements.length > 0) {
                externalElements.pop()?.remove();
            }
        });

        it('should clamp triple-click selection that ends at external comment-name offset 0 and preserve rich text copy', fakeAsync(() => {
            renderReadonlyValue([
                { type: 'paragraph', children: [{ text: 'first paragraph' }] },
                { type: 'paragraph', children: [{ text: 'second ', bold: true }, { text: 'paragraph' }] }
            ]);
            const commentName = createExternalSibling('高一法', { className: 'comment-name' });
            const textNodes = document.querySelectorAll('[editable-text]');
            const boldTextNode = textNodes[1].firstChild!;

            selectDomRange(boldTextNode, 0, commentName, 0);
            dispatchFakeEvent(document, 'selectionchange');

            expect(component.editor.selection).toEqual({
                anchor: { path: [1, 0], offset: 0 },
                focus: Editor.end(component.editor, [])
            });
            expect(component.editor.getFragment()).toEqual([
                { type: 'paragraph', children: [{ text: 'second ', bold: true }, { text: 'paragraph' }] }
            ]);

            const setFragmentDataSpy = spyOn(AngularEditor, 'setFragmentData').and.stub();
            const { event, clipboardData } = dispatchCopyEvent(boldTextNode.parentElement!);

            expect(event.defaultPrevented).toBeTrue();
            expect(setFragmentDataSpy).toHaveBeenCalledWith(component.editor, clipboardData, 'copy');
        }));

        it('should clamp trailing boundary selection when skipping external user-select: none elements', fakeAsync(() => {
            renderReadonlyValue([{ type: 'paragraph', children: [{ text: 'readonly comment text' }] }]);
            createExternalSibling('高', { userSelect: 'none' });
            const commentName = createExternalSibling('高一法', { className: 'comment-name' });
            const textNode = document.querySelector('[editable-text]')!.firstChild!;

            selectDomRange(textNode, 0, commentName, 0);
            dispatchFakeEvent(document, 'selectionchange');

            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: Editor.end(component.editor, [])
            });
        }));

        it('should sync and clamp trailing selection directly on copy even if selectionchange has not fired yet', fakeAsync(() => {
            renderReadonlyValue([{ type: 'paragraph', children: [{ text: 'stale selection text' }] }]);
            const commentName = createExternalSibling('高一法', { className: 'comment-name' });
            const textNode = document.querySelector('[editable-text]')!.firstChild!;

            // First establish an older partial Slate selection (e.g. double-click before triple-click)
            selectDomRange(textNode, 0, textNode, 5);
            dispatchFakeEvent(document, 'selectionchange');
            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [0, 0], offset: 5 }
            });

            // Now expand the DOM selection to trailing external offset 0 without firing selectionchange first
            selectDomRange(textNode, 0, commentName, 0);

            const setFragmentDataSpy = spyOn(AngularEditor, 'setFragmentData').and.stub();
            const { event, clipboardData } = dispatchCopyEvent(textNode.parentElement!);

            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: Editor.end(component.editor, [])
            });
            expect(event.defaultPrevented).toBeTrue();
            expect(setFragmentDataSpy).toHaveBeenCalledWith(component.editor, clipboardData, 'copy');
        }));

        it('should not clamp or preventDefault on copy when real visible external text is selected across containers', fakeAsync(() => {
            renderReadonlyValue([{ type: 'paragraph', children: [{ text: 'comment one' }] }]);
            const commentName = createExternalSibling('高一法', { className: 'comment-name' });
            const textNode = document.querySelector('[editable-text]')!.firstChild!;

            selectDomRange(textNode, 0, commentName.firstChild!, 3);
            dispatchFakeEvent(document, 'selectionchange');

            expect(component.editor.selection).toBeNull();

            const setFragmentDataSpy = spyOn(AngularEditor, 'setFragmentData').and.stub();
            const { event } = dispatchCopyEvent(textNode.parentElement!);

            expect(event.defaultPrevented).toBeFalse();
            expect(setFragmentDataSpy).not.toHaveBeenCalled();
        }));

        it('should not preventDefault on copy when DOM selection inside editor fails to map to a Slate selection', fakeAsync(() => {
            renderReadonlyValue([{ type: 'paragraph', children: [{ text: 'unmappable dom' }] }]);
            const textNode = document.querySelector('[editable-text]')!.firstChild!;

            selectDomRange(textNode, 0, textNode, 5);
            spyOn(AngularEditor, 'toSlateRange').and.returnValue(null as any);
            component.editor.selection = null;

            const setFragmentDataSpy = spyOn(AngularEditor, 'setFragmentData').and.stub();
            const { event } = dispatchCopyEvent(textNode.parentElement!);

            expect(event.defaultPrevented).toBeFalse();
            expect(setFragmentDataSpy).not.toHaveBeenCalled();
        }));

        it('should clamp trailing selection to last visible block when trailing blocks are collapsed and copy without throwing', fakeAsync(() => {
            spyOnProperty(navigator, 'clipboard', 'get').and.returnValue({} as any);
            component.editor.getAllVisibleStates = () => [true, false];
            renderReadonlyValue([
                { type: 'paragraph', children: [{ text: 'visible heading' }] },
                { type: 'paragraph', children: [{ text: 'hidden trailing paragraph' }] }
            ]);
            const pageCreator = createExternalSibling('发布者', { className: 'page-creator' });
            const textNodes = document.querySelectorAll('[editable-text]');
            expect(textNodes.length).toBe(1);
            const textNode = textNodes[0].firstChild!;

            selectDomRange(textNode, 0, pageCreator, 0);
            dispatchFakeEvent(document, 'selectionchange');

            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [0, 0], offset: 'visible heading'.length }
            });

            const setFragmentDataSpy = spyOn(AngularEditor, 'setFragmentData').and.callThrough();
            let event!: ClipboardEvent;
            let clipboardData!: DataTransfer;
            expect(() => {
                ({ event, clipboardData } = dispatchCopyEvent(textNode.parentElement!));
            }).not.toThrow();

            expect(event.defaultPrevented).toBeTrue();
            expect(setFragmentDataSpy).toHaveBeenCalledWith(component.editor, clipboardData, 'copy');
            expect(clipboardData.getData('text/plain').trim()).toBe('visible heading');
            expect(clipboardData.getData('text/html')).toContain('data-slate-angular-fragment');
            expect(clipboardData.getData('text/html')).not.toContain('hidden trailing paragraph');
        }));

        it('should clamp trailing selection before unexpanded container child and copy without throwing', fakeAsync(() => {
            spyOnProperty(navigator, 'clipboard', 'get').and.returnValue({} as any);
            component.editor.isExpanded = (element: any) => element.type !== 'toggle-list-item';
            renderReadonlyValue([
                {
                    type: 'toggle-list',
                    children: [
                        { type: 'paragraph', children: [{ text: 'toggle title' }] },
                        {
                            type: 'toggle-list-item',
                            children: [{ type: 'paragraph', children: [{ text: 'collapsed hidden body' }] }]
                        }
                    ]
                }
            ]);
            const renderedText = (fixture.nativeElement as HTMLElement).textContent || '';
            expect(renderedText).toContain('toggle title');
            expect(renderedText).not.toContain('collapsed hidden body');

            const pageCreator = createExternalSibling('发布者', { className: 'page-creator' });
            const textNode = document.querySelector('[editable-text]')!.firstChild!;

            selectDomRange(textNode, 0, pageCreator, 0);
            dispatchFakeEvent(document, 'selectionchange');

            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0, 0], offset: 0 },
                focus: { path: [0, 0, 0], offset: 'toggle title'.length }
            });

            const setFragmentDataSpy = spyOn(AngularEditor, 'setFragmentData').and.callThrough();
            let event!: ClipboardEvent;
            let clipboardData!: DataTransfer;
            expect(() => {
                ({ event, clipboardData } = dispatchCopyEvent(textNode.parentElement!));
            }).not.toThrow();

            expect(event.defaultPrevented).toBeTrue();
            expect(setFragmentDataSpy).toHaveBeenCalledWith(component.editor, clipboardData, 'copy');
            expect(clipboardData.getData('text/plain').trim()).toBe('toggle title');
            expect(clipboardData.getData('text/html')).toContain('data-slate-angular-fragment');
            expect(clipboardData.getData('text/html')).not.toContain('collapsed hidden body');
        }));

        it('should return null from clampTrailingExternalSelection and fall back to native copy when no rendered endpoint exists', fakeAsync(() => {
            renderReadonlyValue([{ type: 'paragraph', children: [{ text: 'only visible' }] }]);
            const pageCreator = createExternalSibling('发布者', { className: 'page-creator' });
            const textNode = document.querySelector('[editable-text]')!.firstChild!;

            component.editor.getAllVisibleStates = () => [false];
            selectDomRange(textNode, 0, pageCreator, 0);

            const setFragmentDataSpy = spyOn(AngularEditor, 'setFragmentData').and.stub();
            let event!: ClipboardEvent;
            expect(() => {
                ({ event } = dispatchCopyEvent(textNode.parentElement!));
            }).not.toThrow();

            expect(component.editor.selection).toBeNull();
            expect(event.defaultPrevented).toBeFalse();
            expect(setFragmentDataSpy).not.toHaveBeenCalled();
        }));
    });

    describe('expanded selection across invisible and unexpanded blocks', () => {
        const renderValue = (value: any) => {
            component.readonly = false;
            component.value = value;
            fixture.detectChanges();
            flush();
            fixture.detectChanges();
        };

        const dispatchClipboardEvent = (type: 'copy' | 'cut', target: EventTarget) => {
            const clipboardData = new DataTransfer();
            const event = new Event(type, { bubbles: true, cancelable: true }) as ClipboardEvent;
            Object.defineProperty(event, 'clipboardData', { value: clipboardData });
            target.dispatchEvent(event);
            return { event, clipboardData };
        };

        afterEach(() => {
            window.getSelection()?.removeAllRanges();
        });

        it('should preserve full model selection on selectAll when trailing blocks are invisible, clamp DOM selection, resist selectionchange overwrite, and copy/delete all content', fakeAsync(() => {
            spyOnProperty(navigator, 'clipboard', 'get').and.returnValue({} as any);
            component.editor.getAllVisibleStates = () => [true, true, false];
            renderValue([
                { type: 'paragraph', children: [{ text: 'First paragraph' }] },
                { type: 'paragraph', children: [{ text: 'Tail heading' }] },
                { type: 'paragraph', children: [{ text: 'Hidden trailing content' }] }
            ]);

            AngularEditor.focus(component.editor);
            component.editor.selectAll();
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            // Model selection remains full document range including the hidden trailing block
            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [2, 0], offset: 'Hidden trailing content'.length }
            });

            // Native DOM selection is clamped to the last visible block
            const domSelection = window.getSelection()!;
            const domSlateRange = AngularEditor.toSlateRange(component.editor, domSelection, {
                exactMatch: false,
                suppressThrow: true
            });
            expect(domSlateRange).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [1, 0], offset: 'Tail heading'.length }
            });

            // Delayed selectionchange reflecting the clamped DOM selection must NOT overwrite model selection
            dispatchFakeEvent(document, 'selectionchange');
            fixture.detectChanges();
            flush();
            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [2, 0], offset: 'Hidden trailing content'.length }
            });

            // Copy must succeed without throwing and include hidden trailing block in both fragment and plain text
            const editableEl = AngularEditor.toDOMNode(component.editor, component.editor);
            let event!: ClipboardEvent;
            let clipboardData!: DataTransfer;
            expect(() => {
                ({ event, clipboardData } = dispatchClipboardEvent('copy', editableEl));
            }).not.toThrow();
            expect(event.defaultPrevented).toBeTrue();
            expect(clipboardData.getData('text/plain')).toBe('First paragraph\nTail heading\nHidden trailing content');
            const copied = getClipboardFromHTMLText(clipboardData.getData('text/html'));
            expect(copied?.elements?.length).toBe(3);
            expect(copied?.elements?.[2]).toEqual({
                type: 'paragraph',
                children: [{ text: 'Hidden trailing content' }]
            } as any);

            // Deleting the selection removes all blocks including hidden trailing content
            Editor.deleteFragment(component.editor);
            fixture.detectChanges();
            flush();
            fixture.detectChanges();
            expect(component.editor.children).toEqual([{ type: 'paragraph', children: [{ text: '' }] } as any]);
            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [0, 0], offset: 0 }
            });
        }));

        it('should update model selection normally when user changes DOM selection after clamped selectAll', fakeAsync(() => {
            component.editor.getAllVisibleStates = () => [true, true, false];
            renderValue([
                { type: 'paragraph', children: [{ text: 'First' }] },
                { type: 'paragraph', children: [{ text: 'Second' }] },
                { type: 'paragraph', children: [{ text: 'Hidden' }] }
            ]);

            AngularEditor.focus(component.editor);
            component.editor.selectAll();
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            // User clicks inside first paragraph
            const firstTextNode = document.querySelectorAll('[editable-text]')[0].firstChild!;
            const domSelection = window.getSelection()!;
            const range = document.createRange();
            range.setStart(firstTextNode, 2);
            range.setEnd(firstTextNode, 2);
            domSelection.removeAllRanges();
            domSelection.addRange(range);
            dispatchFakeEvent(document, 'selectionchange');
            fixture.detectChanges();
            flush();

            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 2 },
                focus: { path: [0, 0], offset: 2 }
            });
        }));

        it('should preserve full selection for single visible heading with all trailing blocks hidden and support cut', fakeAsync(() => {
            spyOnProperty(navigator, 'clipboard', 'get').and.returnValue({} as any);
            component.editor.getAllVisibleStates = () => [true, false, false];
            renderValue([
                { type: 'paragraph', children: [{ text: 'Only Visible H1' }] },
                { type: 'paragraph', children: [{ text: 'Hidden 1' }] },
                { type: 'paragraph', children: [{ text: 'Hidden 2' }] }
            ]);

            AngularEditor.focus(component.editor);
            component.editor.selectAll();
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [2, 0], offset: 'Hidden 2'.length }
            });

            const editableEl = AngularEditor.toDOMNode(component.editor, component.editor);
            const { clipboardData } = dispatchClipboardEvent('cut', editableEl);
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            const copied = getClipboardFromHTMLText(clipboardData.getData('text/html'));
            expect(copied?.elements?.length).toBe(3);
            expect(clipboardData.getData('text/plain')).toBe('Only Visible H1\nHidden 1\nHidden 2');
            expect(component.editor.children).toEqual([{ type: 'paragraph', children: [{ text: '' }] } as any]);
        }));

        it('should preserve backward expanded selection direction and middle-visible clamping', fakeAsync(() => {
            component.editor.getAllVisibleStates = () => [false, true, false];
            renderValue([
                { type: 'paragraph', children: [{ text: 'Hidden start' }] },
                { type: 'paragraph', children: [{ text: 'Visible middle' }] },
                { type: 'paragraph', children: [{ text: 'Hidden end' }] }
            ]);

            AngularEditor.focus(component.editor);
            Transforms.select(component.editor, {
                anchor: { path: [2, 0], offset: 'Hidden end'.length },
                focus: { path: [0, 0], offset: 0 }
            });
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            expect(component.editor.selection).toEqual({
                anchor: { path: [2, 0], offset: 'Hidden end'.length },
                focus: { path: [0, 0], offset: 0 }
            });

            const domSelection = window.getSelection()!;
            const domSlateRange = AngularEditor.toSlateRange(component.editor, domSelection, {
                exactMatch: false,
                suppressThrow: true
            });
            expect(domSlateRange).toEqual({
                anchor: { path: [1, 0], offset: 'Visible middle'.length },
                focus: { path: [1, 0], offset: 0 }
            });
            expect(Range.isBackward(domSlateRange!)).toBeTrue();
        }));

        it('should clamp DOM selection and copy complete content when trailing container has unexpanded children', fakeAsync(() => {
            spyOnProperty(navigator, 'clipboard', 'get').and.returnValue({} as any);
            component.editor.isExpanded = (element: any) => element.type !== 'toggle-list-item';
            renderValue([
                { type: 'paragraph', children: [{ text: 'Intro' }] },
                {
                    type: 'toggle-list',
                    children: [
                        { type: 'paragraph', children: [{ text: 'Toggle title' }] },
                        {
                            type: 'toggle-list-item',
                            children: [{ type: 'paragraph', children: [{ text: 'Hidden toggle body' }] }]
                        }
                    ]
                }
            ]);

            AngularEditor.focus(component.editor);
            component.editor.selectAll();
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [1, 1, 0, 0], offset: 'Hidden toggle body'.length }
            });

            const domSelection = window.getSelection()!;
            const domSlateRange = AngularEditor.toSlateRange(component.editor, domSelection, {
                exactMatch: false,
                suppressThrow: true
            });
            expect(domSlateRange).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [1, 0, 0], offset: 'Toggle title'.length }
            });

            const editableEl = AngularEditor.toDOMNode(component.editor, component.editor);
            let clipboardData!: DataTransfer;
            expect(() => {
                ({ clipboardData } = dispatchClipboardEvent('copy', editableEl));
            }).not.toThrow();
            expect(clipboardData.getData('text/plain')).toBe('Intro\nToggle title\nHidden toggle body');
            const copied = getClipboardFromHTMLText(clipboardData.getData('text/html'));
            expect(copied?.elements?.length).toBe(2);
            expect(JSON.stringify(copied?.elements)).toContain('Hidden toggle body');
        }));

        it('should not throw on copy when trailing invisible block is a void element', fakeAsync(() => {
            spyOnProperty(navigator, 'clipboard', 'get').and.returnValue({} as any);
            const originalIsVoid = component.editor.isVoid;
            component.editor.isVoid = (element: any) => element.type === 'image' || originalIsVoid(element);
            component.editor.getAllVisibleStates = () => [true, false];
            renderValue([
                { type: 'paragraph', children: [{ text: 'Visible heading' }] },
                { type: 'image', children: [{ text: '' }] }
            ]);

            AngularEditor.focus(component.editor);
            component.editor.selectAll();
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [1, 0], offset: 0 }
            });

            const editableEl = AngularEditor.toDOMNode(component.editor, component.editor);
            let clipboardData!: DataTransfer;
            expect(() => {
                ({ clipboardData } = dispatchClipboardEvent('copy', editableEl));
            }).not.toThrow();
            const copied = getClipboardFromHTMLText(clipboardData.getData('text/html'));
            expect(copied?.elements?.length).toBe(2);
            expect((copied?.elements?.[1] as any)?.type).toBe('image');
        }));

        it('should deselect when an expanded selection lies entirely within invisible blocks or a collapsed cursor lands in an unexpanded child', fakeAsync(() => {
            component.editor.getAllVisibleStates = () => [true, false, false];
            renderValue([
                { type: 'paragraph', children: [{ text: 'Visible' }] },
                { type: 'paragraph', children: [{ text: 'Hidden 1' }] },
                { type: 'paragraph', children: [{ text: 'Hidden 2' }] }
            ]);

            Transforms.select(component.editor, {
                anchor: { path: [1, 0], offset: 0 },
                focus: { path: [2, 0], offset: 'Hidden 2'.length }
            });
            fixture.detectChanges();
            flush();
            fixture.detectChanges();
            expect(component.editor.selection).toBeNull();

            component.editor.getAllVisibleStates = () => [true];
            component.editor.isExpanded = (element: any) => element.type !== 'toggle-list-item';
            renderValue([
                {
                    type: 'toggle-list',
                    children: [
                        { type: 'paragraph', children: [{ text: 'Toggle title' }] },
                        {
                            type: 'toggle-list-item',
                            children: [{ type: 'paragraph', children: [{ text: 'Hidden body' }] }]
                        }
                    ]
                }
            ]);

            Transforms.select(component.editor, {
                anchor: { path: [0, 1, 0, 0], offset: 0 },
                focus: { path: [0, 1, 0, 0], offset: 0 }
            });
            fixture.detectChanges();
            flush();
            fixture.detectChanges();
            expect(component.editor.selection).toBeNull();
        }));

        it('should collapse to the last visible point when pressing ArrowRight after selectAll with hidden trailing blocks', fakeAsync(() => {
            component.editor.getAllVisibleStates = () => [true, true, false];
            renderValue([
                { type: 'paragraph', children: [{ text: 'First' }] },
                { type: 'paragraph', children: [{ text: 'Tail heading' }] },
                { type: 'paragraph', children: [{ text: 'Hidden' }] }
            ]);

            AngularEditor.focus(component.editor);
            component.editor.selectAll();
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            const editableEl = AngularEditor.toDOMNode(component.editor, component.editor);
            const keydownEvent = new KeyboardEvent('keydown', {
                key: 'ArrowRight',
                keyCode: 39,
                which: 39,
                bubbles: true,
                cancelable: true
            });
            editableEl.dispatchEvent(keydownEvent);
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            expect(component.editor.selection).toEqual({
                anchor: { path: [1, 0], offset: 'Tail heading'.length },
                focus: { path: [1, 0], offset: 'Tail heading'.length }
            });
        }));

        it('should cancel clamped selectAll when clicking the only visible empty line without moving the DOM caret, preventing Backspace from deleting hidden blocks', fakeAsync(() => {
            component.editor.getAllVisibleStates = () => [true, false, false];
            renderValue([
                { type: 'paragraph', children: [{ text: '' }] },
                { type: 'paragraph', children: [{ text: 'Collapsed body 1' }] },
                { type: 'paragraph', children: [{ text: 'Collapsed body 2' }] }
            ]);

            AngularEditor.focus(component.editor);
            component.editor.selectAll();
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            // Model selection covers all blocks, while rendered DOM selection is collapsed on the empty line
            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [2, 0], offset: 'Collapsed body 2'.length }
            });
            const domSelection = window.getSelection()!;
            expect(domSelection.isCollapsed).toBeTrue();

            // Passive selectionchange from setBaseAndExtent still preserves full model selection
            dispatchFakeEvent(document, 'selectionchange');
            fixture.detectChanges();
            flush();
            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [2, 0], offset: 'Collapsed body 2'.length }
            });

            // Right-click should NOT cancel clamped selectAll
            const emptyLineTextEl = document.querySelector('[editable-text]')!;
            emptyLineTextEl.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true, cancelable: true }));
            emptyLineTextEl.dispatchEvent(new MouseEvent('click', { button: 2, detail: 1, bubbles: true, cancelable: true }));
            fixture.detectChanges();
            flush();
            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [2, 0], offset: 'Collapsed body 2'.length }
            });

            // Left-click on the empty line cancels selectAll even though the DOM caret did not move
            emptyLineTextEl.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
            emptyLineTextEl.dispatchEvent(new MouseEvent('click', { button: 0, detail: 1, bubbles: true, cancelable: true }));
            fixture.detectChanges();
            flush();
            fixture.detectChanges();
            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [0, 0], offset: 0 }
            });

            // Pressing Backspace now does NOT delete the hidden blocks
            const editableEl = AngularEditor.toDOMNode(component.editor, component.editor);
            editableEl.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Backspace',
                    keyCode: 8,
                    which: 8,
                    bubbles: true,
                    cancelable: true
                })
            );
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            expect(component.editor.children.length).toBe(3);
            expect((component.editor.children[1] as any).children[0].text).toBe('Collapsed body 1');
            expect((component.editor.children[2] as any).children[0].text).toBe('Collapsed body 2');
        }));

        it('should preserve clamped selectAll when clicking an embedded button or mousedown-prevented control inside the editor', fakeAsync(() => {
            component.editor.getAllVisibleStates = () => [true, false];
            renderValue([
                { type: 'paragraph', children: [{ text: '' }] },
                { type: 'paragraph', children: [{ text: 'Collapsed body' }] }
            ]);

            AngularEditor.focus(component.editor);
            component.editor.selectAll();
            fixture.detectChanges();
            flush();
            fixture.detectChanges();

            const fullSelection = {
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [1, 0], offset: 'Collapsed body'.length }
            };
            expect(component.editor.selection).toEqual(fullSelection);

            const blockEl = AngularEditor.toDOMNode(component.editor, component.editor.children[0]);

            // Case 1: contenteditable="false" button inside the editor (even if mousedown stops propagation)
            const nonEditableBtn = document.createElement('button');
            nonEditableBtn.setAttribute('contenteditable', 'false');
            nonEditableBtn.textContent = 'Action';
            nonEditableBtn.addEventListener('mousedown', e => {
                e.preventDefault();
                e.stopPropagation();
            });
            blockEl.appendChild(nonEditableBtn);

            nonEditableBtn.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
            nonEditableBtn.dispatchEvent(new MouseEvent('click', { button: 0, detail: 1, bubbles: true, cancelable: true }));
            fixture.detectChanges();
            flush();
            expect(component.editor.selection).toEqual(fullSelection);

            // Case 2: custom div control inside editor that calls mousedown.preventDefault() to keep selection
            const customControl = document.createElement('div');
            customControl.textContent = 'Toolbar icon';
            customControl.addEventListener('mousedown', e => {
                e.preventDefault();
            });
            blockEl.appendChild(customControl);

            customControl.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
            customControl.dispatchEvent(new MouseEvent('click', { button: 0, detail: 1, bubbles: true, cancelable: true }));
            fixture.detectChanges();
            flush();
            expect(component.editor.selection).toEqual(fullSelection);

            nonEditableBtn.remove();
            customControl.remove();

            // Subsequent normal left-click on the empty line still cancels selectAll
            const emptyLineTextEl = document.querySelector('[editable-text]')!;
            emptyLineTextEl.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
            emptyLineTextEl.dispatchEvent(new MouseEvent('click', { button: 0, detail: 1, bubbles: true, cancelable: true }));
            fixture.detectChanges();
            flush();
            expect(component.editor.selection).toEqual({
                anchor: { path: [0, 0], offset: 0 },
                focus: { path: [0, 0], offset: 0 }
            });
        }));
    });
});
