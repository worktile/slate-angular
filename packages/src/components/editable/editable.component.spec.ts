import { ComponentFixture, fakeAsync, flush, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { AngularEditor, getClipboardFromHTMLText } from 'slate-angular';
import { AdvancedEditableComponent, configureBasicEditableTestingModule, dispatchFakeEvent } from '../../testing';
import { Editor, Element, Range, Transforms } from 'slate';
import { withHistory } from 'slate-history';
import { IS_ANDROID, IS_APPLE } from '../../utils/environment';

describe('Editable Component', () => {
    let component: AdvancedEditableComponent;
    let fixture: ComponentFixture<AdvancedEditableComponent>;

    beforeEach(fakeAsync(() => {
        configureBasicEditableTestingModule([AdvancedEditableComponent], []);
        fixture = TestBed.createComponent(AdvancedEditableComponent);
        component = fixture.componentInstance;
    }));

    function renderText() {
        component.value = [{ type: 'paragraph', children: [{ text: 'hello world' }] }];
        fixture.detectChanges();
        flush();
        fixture.detectChanges();

        const editor = component.editor;
        const host = AngularEditor.toDOMNode(editor, editor);
        return { editor, host };
    }

    const dispatchClipboardEvent = (type: 'copy' | 'cut', target: EventTarget) => {
        const clipboardData = new DataTransfer();
        const event = new Event(type, { bubbles: true, cancelable: true }) as ClipboardEvent;
        Object.defineProperty(event, 'clipboardData', { value: clipboardData });
        target.dispatchEvent(event);
        return { event, clipboardData };
    };

    function startComposition() {
        const { editor, host } = renderText();
        Transforms.select(editor, { path: [0, 0], offset: 5 });
        AngularEditor.focus(editor);
        flush();
        host.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        return { editor, host };
    }

    function safariInput(type: 'beforeinput' | 'input', inputType: string, data?: string) {
        const event = new InputEvent(type, { bubbles: true, cancelable: inputType === 'insertFromComposition', data, inputType });
        // Chromium normalizes WebKit-only input types to an empty string.
        if (!event.inputType) {
            Object.defineProperty(event, 'inputType', { value: inputType });
        }
        return event;
    }

    it('does not activate or retain a whole-element selection in read-only mode', fakeAsync(() => {
        const { editor } = renderText();
        editor.isSelectableElement = () => true;
        expect(AngularEditor.selectElement(editor, [0])).toBeTrue();
        flush();
        component.readonly = true;
        fixture.detectChanges();
        flush();
        expect(AngularEditor.isElementSelected(editor)).toBeFalse();
        expect(AngularEditor.selectElement(editor, [0])).toBeFalse();

        component.readonly = false;
        fixture.detectChanges();
        flush();
        expect(AngularEditor.isElementSelected(editor)).toBeFalse();
    }));

    describe('whole-element clipboard and drag', () => {
        const paragraph = (text: string): Element => ({ type: 'paragraph', children: [{ text }] });

        function selectBlock(text = 'before') {
            component.value = [
                paragraph(text),
                {
                    type: 'block-quote',
                    children: [
                        { type: 'paragraph', children: [{ text: '<body>' }] },
                        { type: 'paragraph', children: [{ text: 'more' }] }
                    ]
                }
            ];
            fixture.detectChanges();
            flush();
            const editor = component.editor;
            const block = editor.children[1];
            const header = document.createElement('div');
            header.contentEditable = 'false';
            header.textContent = 'Header controls';
            AngularEditor.toDOMNode(editor, block).prepend(header);
            editor.isSelectableElement = element => element === block;
            expect(AngularEditor.selectElement(editor, [1])).toBeTrue();
            flush();
            return { editor, host: AngularEditor.toDOMNode(editor, editor), header };
        }

        it('copies the complete block without header controls and cuts it in one undo step', fakeAsync(() => {
            const { editor, host } = selectBlock();
            const history = withHistory(editor);
            const { children } = editor;
            const deleteCutData = spyOn(editor, 'deleteCutData').and.callThrough();
            for (const type of ['copy', 'cut'] as const) {
                const { event, clipboardData } = dispatchClipboardEvent(type, host);
                flush();
                expect(event.defaultPrevented).toBeTrue();
                expect(clipboardData.getData('text/plain')).toBe('<body>\nmore');
                const html = clipboardData.getData('text/html');
                expect(html).not.toContain('Header controls');
                expect(html).toContain('&lt;body&gt;');
                expect(getClipboardFromHTMLText(html)?.elements).toEqual([children[1] as Element]);
                expect(editor.children).toEqual(type === 'copy' ? children : [children[0]]);
            }
            expect(deleteCutData).toHaveBeenCalledTimes(1);
            history.undo();
            flush();
            expect(editor.children).toEqual(children);
        }));

        for (const offset of [0, 3, 6]) {
            it(`pastes the whole block at offset ${offset} without merging its children into the paragraph`, fakeAsync(() => {
                const { editor, host } = selectBlock();
                const history = withHistory(editor);
                const { children } = editor;
                const block = children[1];
                const { clipboardData } = dispatchClipboardEvent('copy', host);
                Transforms.select(editor, { path: [0, 0], offset });
                editor.insertData(clipboardData);
                flush();

                const left = offset ? [paragraph('before'.slice(0, offset))] : [];
                const right = offset < 6 ? [paragraph('before'.slice(offset))] : [];
                expect(editor.children).toEqual([...left, block, ...right, block]);
                expect(editor.selection).toEqual(Editor.range(editor, Editor.end(editor, [left.length])));
                history.undo();
                flush();
                expect(editor.children).toEqual(children);
            }));
        }

        it('replaces an empty paragraph or a fully selected paragraph without leaving an extra line', fakeAsync(() => {
            const { editor, host } = selectBlock('');
            const block = editor.children[1];
            const { clipboardData } = dispatchClipboardEvent('copy', host);
            Transforms.select(editor, Editor.start(editor, [0]));
            editor.insertData(clipboardData);
            flush();
            expect(editor.children).toEqual([block, block]);

            Transforms.select(editor, Editor.range(editor, [0, 0]));
            editor.insertData(clipboardData);
            flush();
            expect((editor.children[0] as Element).children).toEqual([block, paragraph('more')]);
        }));

        it('preserves a cut block when replacing part of a paragraph', fakeAsync(() => {
            const { editor, host } = selectBlock();
            const block = editor.children[1];
            const { clipboardData } = dispatchClipboardEvent('cut', host);
            flush();
            Transforms.select(editor, { anchor: { path: [0, 0], offset: 4 }, focus: { path: [0, 0], offset: 2 } });
            editor.insertData(clipboardData);
            flush();
            expect(editor.children).toEqual([paragraph('be'), block, paragraph('re')]);
        }));

        it('can paste the only block back into an empty editor after cutting it', fakeAsync(() => {
            const { editor, host } = renderText();
            const { children } = editor;
            editor.isSelectableElement = () => true;
            AngularEditor.selectElement(editor, [0]);
            flush();
            const { clipboardData } = dispatchClipboardEvent('cut', host);
            flush();
            expect(editor.children).toEqual([]);
            editor.insertData(clipboardData);
            flush();
            expect(editor.children).toEqual(children);
        }));

        it('still merges text copied from inside the same block into the target paragraph', fakeAsync(() => {
            spyOnProperty(navigator, 'clipboard', 'get').and.returnValue({} as Clipboard);
            const { editor, host } = selectBlock();
            const block = editor.children[1];
            Transforms.select(editor, { anchor: { path: [1, 0, 0], offset: 1 }, focus: { path: [1, 0, 0], offset: 5 } });
            flush();
            const { clipboardData } = dispatchClipboardEvent('copy', host);
            Transforms.select(editor, { path: [0, 0], offset: 3 });
            editor.insertData(clipboardData);
            flush();
            expect(editor.children).toEqual([paragraph('befbodyore'), block]);
        }));

        it('uses the host fragment for both clipboard formats', fakeAsync(() => {
            const { editor, host } = selectBlock();
            const fragment: Element[] = [{ type: 'paragraph', children: [{ text: 'cleaned' }] }];
            spyOn(editor, 'getFragment').and.returnValue(fragment);
            const { clipboardData } = dispatchClipboardEvent('copy', host);
            expect(clipboardData.getData('text/plain')).toBe('cleaned');
            expect(getClipboardFromHTMLText(clipboardData.getData('text/html'))?.elements).toEqual(fragment);
            flush();
        }));

        it('keeps the selected block when the host returns an empty fragment on cut', fakeAsync(() => {
            const { editor, host } = selectBlock();
            const { children } = editor;
            spyOn(editor, 'getFragment').and.returnValue([]);
            const { clipboardData } = dispatchClipboardEvent('cut', host);
            flush();
            expect(clipboardData.types.length).toBe(0);
            expect(editor.children).toBe(children);
        }));

        it('keeps the block when a cut has only an asynchronous clipboard fallback', fakeAsync(() => {
            const { editor, host } = selectBlock();
            const { children } = editor;
            const clipboard = jasmine.createSpyObj<Clipboard>('clipboard', ['writeText']);
            clipboard.writeText.and.resolveTo();
            spyOnProperty(navigator, 'clipboard', 'get').and.returnValue(clipboard);
            host.dispatchEvent(new ClipboardEvent('cut', { bubbles: true, cancelable: true }));
            flush();
            const html = clipboard.writeText.calls.mostRecent().args[0];
            expect(getClipboardFromHTMLText(html)?.elements).toEqual([children[1] as Element]);
            expect(editor.children).toBe(children);
        }));

        it('does not delete a different selection made during serialization', fakeAsync(() => {
            const { editor, host } = selectBlock();
            const { children, setFragmentData } = editor;
            editor.setFragmentData = (data, origin) => {
                setFragmentData(data, origin);
                Transforms.select(editor, Editor.range(editor, [0]));
            };
            const { clipboardData } = dispatchClipboardEvent('cut', host);
            flush();
            expect(clipboardData.getData('text/plain')).toBe('<body>\nmore');
            expect(editor.children).toBe(children);
        }));

        it('respects copy and cut cancelled by a capturing listener', fakeAsync(() => {
            const { editor, host } = selectBlock();
            const { children } = editor;
            for (const type of ['copy', 'cut'] as const) {
                host.addEventListener(type, event => event.preventDefault(), { capture: true, once: true });
                expect(dispatchClipboardEvent(type, host).clipboardData.types.length).toBe(0);
            }
            flush();
            expect(editor.children).toBe(children);
        }));

        it('keeps the block when text from its header input is dropped into another paragraph', fakeAsync(() => {
            const { editor, host, header } = selectBlock();
            const block = editor.children[1];
            const input = header.appendChild(document.createElement('input'));
            input.value = 'notes';
            input.focus();
            input.select();

            const dataTransfer = new DataTransfer();
            dataTransfer.setData('text/plain', input.value);
            input.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
            spyOn(AngularEditor, 'findEventRange').and.returnValue(Editor.range(editor, Editor.end(editor, [0])));
            host.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
            flush();

            expect(Editor.string(editor, [0])).toBe('beforenotes');
            expect(editor.children[1]).toBe(block);
        }));

        it('leaves copy and cut inside a header input to the browser', fakeAsync(() => {
            const { editor, header } = selectBlock();
            const input = header.appendChild(document.createElement('input'));
            input.value = 'header';
            input.focus();
            input.select();
            const { children } = editor;
            expect(dispatchClipboardEvent('copy', input).event.defaultPrevented).toBeFalse();
            expect(dispatchClipboardEvent('cut', input).event.defaultPrevented).toBeFalse();
            flush();
            expect(editor.children).toBe(children);
        }));
    });

    it('moves selected text when dropped elsewhere in the editor', fakeAsync(() => {
        spyOnProperty(navigator, 'clipboard', 'get').and.returnValue({} as Clipboard);
        const { editor, host } = renderText();
        Transforms.select(editor, { anchor: Editor.start(editor, [0]), focus: { path: [0, 0], offset: 5 } });
        flush();

        const dataTransfer = new DataTransfer();
        host.querySelector('[data-slate-string]')!.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
        spyOn(AngularEditor, 'findEventRange').and.returnValue(Editor.range(editor, Editor.end(editor, [0])));
        host.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
        flush();

        expect(Editor.string(editor, [0])).toBe(' worldhello');
    }));

    it('routes whole-element deletions through their normal commands', fakeAsync(() => {
        const { editor, host } = renderText();
        const backward = spyOn(editor, 'deleteBackward');
        const forward = spyOn(editor, 'deleteForward');
        const fragment = spyOn(editor, 'deleteFragment');
        Transforms.select(editor, { path: [0], offset: -3 });
        flush();

        host.dispatchEvent(safariInput('beforeinput', 'deleteContentBackward'));
        expect(backward).toHaveBeenCalledOnceWith('character');
        host.dispatchEvent(safariInput('beforeinput', 'deleteContentForward'));
        expect(forward).toHaveBeenCalledOnceWith('character');
        host.dispatchEvent(safariInput('beforeinput', 'deleteByCut'));
        host.dispatchEvent(safariInput('beforeinput', 'deleteByDrag'));
        expect(fragment).toHaveBeenCalledTimes(2);
    }));

    it('keeps the selected element intact during composition cleanup and backspace', fakeAsync(() => {
        const { editor, host } = renderText();
        Transforms.select(editor, { path: [0], offset: -3 });
        flush();
        const { children } = editor;
        host.dispatchEvent(safariInput('beforeinput', 'deleteByComposition'));
        host.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', isComposing: true, bubbles: true }));
        flush();
        expect(editor.children).toBe(children);
    }));

    it('does not transfer a whole-element selection to a replacement at the same path', fakeAsync(() => {
        const { editor } = renderText();
        Transforms.select(editor, { path: [0], offset: -3 });
        flush();
        component.editableComponent.writeValue([{ type: 'paragraph', children: [{ text: 'replacement' }] }]);
        expect(editor.selection).toBeNull();
        Editor.deleteBackward(editor);
        flush();
        expect(Editor.string(editor, [])).toBe('replacement');
    }));

    it('allows keyboard undo after deleting the only element', fakeAsync(() => {
        const { editor, host } = renderText();
        withHistory(editor);
        const { children } = editor;
        Transforms.select(editor, { path: [0], offset: -3 });
        Editor.deleteForward(editor);
        flush();
        expect(editor.children).toEqual([]);
        const undo = new KeyboardEvent('keydown', { key: 'z', metaKey: IS_APPLE, ctrlKey: !IS_APPLE, bubbles: true, cancelable: true });
        host.dispatchEvent(undo);
        flush();
        expect(undo.defaultPrevented).toBeTrue();
        expect(editor.children).toEqual(children);
    }));

    it('should discard interrupted composition and resume typing at the next click', fakeAsync(() => {
        component.decorate = ([, path]) =>
            path.length === 0 ? [{ anchor: { path: [0, 0], offset: 6 }, focus: { path: [0, 0], offset: 11 }, highlight: true }] : [];
        const { editor, host } = startComposition();
        const onEnd = jasmine.createSpy('compositionEnd');
        component.editableComponent.compositionEnd = onEnd;
        const string = () => host.querySelector('[data-slate-string]')!;
        const originalString = string();
        const originalText = originalString.firstChild;
        const decoratedLeaf = host.querySelector('.testing-leaf')!;
        const selection = document.getSelection()!;
        (string().firstChild as Text).insertData(5, 'ni');
        selection.collapse(string().firstChild!, 7);

        component.readonly = true;
        fixture.detectChanges();
        document.dispatchEvent(new Event('selectionchange'));
        flush();

        expect(host.getAttribute('contenteditable')).toBe('false');
        expect(host.textContent).toBe('hello world');
        expect(Editor.string(editor, [])).toBe('hello world');
        expect(string()).toBe(originalString);
        expect(string().firstChild).toBe(originalText);
        expect(host.querySelector('.testing-leaf')).toBe(decoratedLeaf);
        expect(decoratedLeaf.textContent).toBe('world');

        component.readonly = false;
        fixture.detectChanges();
        flush();
        expect(document.activeElement).not.toBe(host);
        expect(AngularEditor.isFocused(editor)).toBeFalse();
        expect(component.editableComponent.isComposing).toBeFalse();

        // A click places the caret somewhere different from the interrupted composition.
        host.focus();
        selection.collapse(string().firstChild!, 2);
        document.dispatchEvent(new Event('selectionchange'));
        flush();

        // Simulate Safari applying a late, non-cancelable composition mutation.
        host.dispatchEvent(safariInput('beforeinput', 'deleteCompositionText'));
        (string().firstChild as Text).insertData(5, 'ni');
        host.dispatchEvent(safariInput('input', 'deleteCompositionText'));
        expect(host.textContent).toBe('hello world');
        const staleCommit = safariInput('beforeinput', 'insertFromComposition', '你');
        host.dispatchEvent(staleCommit);
        host.dispatchEvent(new CompositionEvent('compositionend', { data: '你', bubbles: true }));
        expect(onEnd).toHaveBeenCalledTimes(1);
        expect(staleCommit.defaultPrevented).toBeTrue();
        expect(host.textContent).toBe('hello world');
        expect(string().firstChild).toBe(originalText);

        host.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: '!', bubbles: true, cancelable: true }));
        flush();
        expect(Editor.string(editor, [])).toBe('he!llo world');
        expect(host.textContent).toBe('he!llo world');
    }));

    it('should accept a new composition even when the interrupted one never ends', fakeAsync(() => {
        const { editor, host } = startComposition();
        component.readonly = true;
        fixture.detectChanges();
        flush();
        component.readonly = false;
        fixture.detectChanges();
        flush();

        host.focus();
        document.getSelection()!.collapse(host.querySelector('[data-slate-string]')!.firstChild!, 0);
        document.dispatchEvent(new Event('selectionchange'));
        flush();
        if (IS_ANDROID) {
            // Android keyboards can start the next edit without another compositionstart.
            host.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertCompositionText', data: '好', bubbles: true }));
        } else {
            host.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
            host.dispatchEvent(safariInput('beforeinput', 'insertFromComposition', '好'));
            host.dispatchEvent(new CompositionEvent('compositionend', { data: '好', bubbles: true }));
        }
        flush();
        expect(Editor.string(editor, [])).toBe('好hello world');
        expect(host.textContent).toBe('好hello world');
    }));

    it('should ignore a late Safari commit when a render ends composition', fakeAsync(() => {
        const { editor, host } = startComposition();
        component.editableComponent.forceRender();
        flush();
        expect(component.editableComponent.isComposing).toBeFalse();

        host.dispatchEvent(safariInput('beforeinput', 'insertFromComposition', '你'));
        flush();
        expect(Editor.string(editor, [])).toBe('hello world');
    }));

    it('should leave focus and text alone when the user moves to another editor while readonly', fakeAsync(() => {
        const { editor, host } = startComposition();
        component.readonly = true;
        fixture.detectChanges();

        const external = document.createElement('div');
        external.contentEditable = 'true';
        external.textContent = 'mini';
        document.body.append(external);
        try {
            external.focus();
            document.getSelection()!.collapse(external.firstChild!, 4);
            component.readonly = false;
            fixture.detectChanges();
            host.dispatchEvent(new CompositionEvent('compositionend', { data: 'ni', bubbles: true }));
            flush();
            expect(document.activeElement).toBe(external);
            expect(external.textContent).toBe('mini');
            expect(Editor.string(editor, [])).toBe('hello world');
        } finally {
            external.remove();
        }
    }));

    it('should ignore readonly composition events without restoring the previous selection', fakeAsync(() => {
        const { editor, host } = renderText();
        Transforms.select(editor, {
            anchor: { path: [0, 0], offset: 1 },
            focus: { path: [0, 0], offset: 4 }
        });
        AngularEditor.focus(editor);
        flush();

        component.readonly = true;
        fixture.detectChanges();
        host.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        host.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
        flush();
        expect(Editor.string(editor, [])).toBe('hello world');

        component.readonly = false;
        fixture.detectChanges();
        flush();
        expect(document.activeElement).not.toBe(host);
        expect(AngularEditor.isFocused(editor)).toBeFalse();
    }));

    it('should recover the composing text when the Slate selection is cleared before a render', fakeAsync(() => {
        const { editor, host } = startComposition();
        host.querySelector('[data-slate-string]')!.textContent = 'helloni world';
        Transforms.deselect(editor);
        component.editableComponent.forceRender();
        flush();

        expect(component.editableComponent.isComposing).toBeFalse();
        expect(host.textContent).toBe('hello world');
        expect(Editor.string(editor, [])).toBe('hello world');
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

    it('should restore the placeholder after interrupted composition until the editor has content', fakeAsync(() => {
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
        const placeholderLeaf = () => document.querySelector('[data-slate-placeholder="true"]');
        expect(placeholderLeaf()?.textContent).toBe(placeholder);

        Transforms.select(component.editor, Editor.start(component.editor, []));
        AngularEditor.focus(component.editor);
        flush();
        const inputElement = document.querySelector('[editable-text]')!;
        dispatchFakeEvent(inputElement, 'compositionstart', true);
        (inputElement.firstChild as Text).insertData(0, 'ni');
        expect(placeholderLeaf()).toBeNull();

        // The deferred render check ends composition without a browser compositionend.
        Transforms.deselect(component.editor);
        component.editableComponent.forceRender();
        flush();
        expect(placeholderLeaf()?.textContent).toBe(placeholder);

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
        expect(placeholderLeaf()).toBeNull();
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
