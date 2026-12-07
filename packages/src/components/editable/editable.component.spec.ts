import { ComponentFixture, fakeAsync, flush, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { AngularEditor } from 'slate-angular';
import { AdvancedEditableComponent, configureBasicEditableTestingModule, dispatchFakeEvent } from '../../testing';
import { Editor, Transforms } from 'slate';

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
});
