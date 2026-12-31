import { ChangeDetectionStrategy, Component, ViewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { createEditor, Element, Transforms } from 'slate';
import { AngularEditor } from '../../plugins/angular-editor';
import { withAngular } from '../../plugins/with-angular';
import { configureBasicEditableTestingModule } from '../../testing';
import { SlateVirtualScrollConfig } from '../../types/editable';
import {
    buildHeightsAndAccumulatedHeights,
    VIRTUAL_BOTTOM_HEIGHT_CLASS_NAME,
    VIRTUAL_TOP_HEIGHT_CLASS_NAME
} from '../../utils/virtual-scroll';
import { BaseElementFlavour } from '../../view/flavour/element';
import { SlateEditable } from './editable.component';

class VariableHeightBlockFlavour extends BaseElementFlavour {
    render() {
        const el = document.createElement('div');
        const customHeight = (this.element as any).customHeight;
        const marginBottom = (this.element as any).marginBottom ?? 0;
        if (typeof customHeight === 'number') {
            el.style.height = `${customHeight}px`;
        }
        el.style.marginTop = `${(this.element as any).marginTop ?? 0}px`;
        el.style.marginBottom = `${marginBottom}px`;
        el.style.boxSizing = 'border-box';
        this.nativeElement = el;
    }

    rerender() {
        const customHeight = (this.element as any).customHeight;
        if (typeof customHeight === 'number') {
            this.nativeElement.style.height = `${customHeight}px`;
        }
        this.nativeElement.style.marginTop = `${(this.element as any).marginTop ?? 0}px`;
        this.nativeElement.style.marginBottom = `${(this.element as any).marginBottom ?? 0}px`;
    }
}

@Component({
    selector: 'virtual-scroll-editable-spec-host',
    template: `
        <slate-editable
            class="vs-step3-editable"
            [editor]="editor"
            [(ngModel)]="value"
            [renderElement]="renderElement"
            [virtualScroll]="virtualScrollConfig"
        ></slate-editable>
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
class VirtualScrollEditableSpecHostComponent {
    editor = withAngular(createEditor());
    value: Element[] = [];
    renderElement = (element: Element) => {
        if ((element as any).type === 'sized-block') {
            return VariableHeightBlockFlavour;
        }
        return null;
    };
    virtualScrollConfig: SlateVirtualScrollConfig = {
        enabled: true,
        scrollTop: 0,
        scrollContainer: null
    };

    @ViewChild(SlateEditable, { static: true })
    editableComponent!: SlateEditable;
}

const waitFrames = (win: Window = window, count = 2): Promise<void> => {
    return new Promise(resolve => {
        const next = (left: number) => {
            if (left <= 0) {
                setTimeout(resolve, 15);
                return;
            }
            win.requestAnimationFrame(() => next(left - 1));
        };
        next(count);
    });
};

describe('SlateEditable Virtual Scroll (Single-Ledger Window & Visual Anchor Lock)', () => {
    let sandbox: HTMLDivElement;

    beforeEach(() => {
        configureBasicEditableTestingModule([VirtualScrollEditableSpecHostComponent]);
        sandbox = document.createElement('div');
        document.body.appendChild(sandbox);
    });

    afterEach(() => {
        sandbox.remove();
    });

    function createScroller(width = 360, height = 240): HTMLDivElement {
        const styleEl = document.createElement('style');
        styleEl.textContent = `
            .vs-step3-scroller::-webkit-scrollbar { width: 15px; height: 15px; }
            .vs-step3-scroller::-webkit-scrollbar-thumb { background: #888; }
            .vs-step3-editable { display: block; padding: 0; margin: 0; }
        `;
        sandbox.appendChild(styleEl);

        const container = document.createElement('div');
        container.className = 'vs-step3-scroller';
        Object.assign(container.style, {
            position: 'fixed',
            top: '40px',
            left: '20px',
            width: `${width}px`,
            height: `${height}px`,
            overflowY: 'scroll',
            padding: '0',
            border: '0'
        });
        sandbox.appendChild(container);
        return container;
    }

    function wireContainerScroll(
        container: HTMLElement,
        hostComp: VirtualScrollEditableSpecHostComponent,
        fixture: ComponentFixture<VirtualScrollEditableSpecHostComponent>,
        onConfigSync?: () => void
    ): () => void {
        const listener = () => {
            onConfigSync?.();
            hostComp.virtualScrollConfig = {
                ...hostComp.virtualScrollConfig,
                scrollTop: container.scrollTop,
                scrollContainer: container
            };
            fixture.detectChanges();
        };
        container.addEventListener('scroll', listener);
        return () => container.removeEventListener('scroll', listener);
    }

    it('should maintain single-ledger spacers and keep .virtual-top-height empty of pre-rendered DOM nodes', async () => {
        const container = createScroller(360, 200);
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        hostComp.editor.getRoughHeight = () => 34;

        hostComp.value = Array.from(
            { length: 80 },
            (_, i) =>
                ({
                    type: 'sized-block',
                    customHeight: i % 5 === 0 ? 110 : 42,
                    marginBottom: 8,
                    children: [{ text: `Item ${i}` }]
                }) as any
        );
        hostComp.virtualScrollConfig = {
            enabled: true,
            scrollTop: 0,
            scrollContainer: container
        };

        container.appendChild(fixture.nativeElement);
        const unlisten = wireContainerScroll(container, hostComp, fixture);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        await waitFrames();

        const editableEl = AngularEditor.toDOMNode(hostComp.editor, hostComp.editor);
        const topSpacer = editableEl.querySelector(`.${VIRTUAL_TOP_HEIGHT_CLASS_NAME}`) as HTMLElement;
        const bottomSpacer = editableEl.querySelector(`.${VIRTUAL_BOTTOM_HEIGHT_CLASS_NAME}`) as HTMLElement;

        for (const targetScroll of [0, 350, 900, 1600, 600, 0]) {
            container.scrollTop = targetScroll;
            container.dispatchEvent(new Event('scroll'));
            await waitFrames();
            fixture.detectChanges();

            // Zero DOM reparenting into .virtual-top-height
            expect(topSpacer.childElementCount).toBe(0);
            expect(editableEl.firstElementChild).toBe(topSpacer);
            expect(editableEl.lastElementChild).toBe(bottomSpacer);

            // Exact single-ledger invariant: topHeight + sum(mounted heights) + bottomHeight === totalHeight
            const indices: number[] = (hostComp.editableComponent as any).inViewportIndics;
            const visibleStates = hostComp.editor.getAllVisibleStates();
            const snapshot = buildHeightsAndAccumulatedHeights(hostComp.editor, visibleStates);
            const mountedSum = indices.reduce((sum, idx) => sum + snapshot.heights[idx], 0);
            const topH = parseFloat(topSpacer.style.height || '0');
            const bottomH = parseFloat(bottomSpacer.style.height || '0');

            expect(Math.abs(topH - snapshot.accumulatedHeights[indices[0]])).toBeLessThanOrEqual(0.2);
            expect(Math.abs(topH + mountedSum + bottomH - snapshot.totalHeight)).toBeLessThanOrEqual(0.2);
        }

        unlisten();
        fixture.destroy();
    });

    it('should lock the visible reading anchor with 0px jump when scrolling upward into unmeasured tall blocks (34px rough -> 420px real)', async () => {
        const container = createScroller(360, 240);
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        hostComp.editor.getRoughHeight = () => 34;

        // Blocks 15..24 are unmeasured 420px tall cards/tables; blocks 0..14 and 25..79 are 40px paragraphs.
        hostComp.value = Array.from(
            { length: 80 },
            (_, i) =>
                ({
                    type: 'sized-block',
                    customHeight: i >= 15 && i <= 24 ? 420 : 40,
                    children: [{ text: `Paragraph ${i}` }]
                }) as any
        );

        // Start scrolled near the bottom (around block 55) so blocks 15..24 have NEVER been mounted or measured yet!
        hostComp.virtualScrollConfig = {
            enabled: true,
            scrollTop: 2200,
            scrollContainer: container
        };
        container.appendChild(fixture.nativeElement);
        fixture.detectChanges();
        await fixture.whenStable();
        container.scrollTop = 2200;
        const unlisten = wireContainerScroll(container, hostComp, fixture);
        container.dispatchEvent(new Event('scroll'));
        await waitFrames();
        fixture.detectChanges();

        // Scroll upward in realistic wheel increments (-90px per step) right through unmeasured 420px blocks 24..15!
        for (let step = 0; step < 18; step++) {
            const nextUserScrollTop = Math.max(0, container.scrollTop - 90);
            container.scrollTop = nextUserScrollTop;

            // Pick the topmost block currently visible inside the container viewport RIGHT AFTER the user's -90px scroll,
            // BEFORE Virtual Scroll mounts new top overscan blocks!
            const containerTop = container.getBoundingClientRect().top;
            const currentIndices: number[] = (hostComp.editableComponent as any).inViewportIndics;
            let anchorEl: Element | null = null;
            let expectedScreenOffset = 0;

            for (const idx of currentIndices) {
                const candidate = hostComp.editor.children[idx] as Element;
                const dom = AngularEditor.toDOMNode(hostComp.editor, candidate);
                const rect = dom.getBoundingClientRect();
                const relTop = rect.top - containerTop;
                const relBottom = rect.bottom - containerTop;
                if (relBottom > 0 && relTop < 240) {
                    anchorEl = candidate;
                    expectedScreenOffset = relTop;
                    break;
                }
            }

            expect(anchorEl).not.toBeNull();

            // Trigger virtual scroll rAF update (which mounts 420px blocks above and runs same-frame anchor compensation)
            container.dispatchEvent(new Event('scroll'));
            await waitFrames();
            fixture.detectChanges();

            const anchorDomAfter = AngularEditor.toDOMNode(hostComp.editor, anchorEl!);
            const actualScreenOffset = anchorDomAfter.getBoundingClientRect().top - container.getBoundingClientRect().top;

            // Visual anchor MUST stay locked within 0.5px despite +386px height expansion per mounted block above it!
            expect(Math.abs(actualScreenOffset - expectedScreenOffset)).toBeLessThanOrEqual(0.5);
        }

        unlisten();
        fixture.destroy();
    });

    it('should lock the visible anchor synchronously in Window/iframe page-scroll mode even with CSS scroll-behavior: smooth', async () => {
        const iframe = document.createElement('iframe');
        Object.assign(iframe.style, { width: '400px', height: '240px', border: '0' });
        sandbox.appendChild(iframe);

        const iframeWin = iframe.contentWindow!;
        const iframeDoc = iframe.contentDocument!;
        iframeDoc.open();
        iframeDoc.write(`<!DOCTYPE html>
            <html>
            <head>
                <style>
                    html { margin: 0; padding: 0; scroll-behavior: smooth; }
                    body { margin: 0; padding: 0; }
                    .vs-step3-editable { display: block; }
                </style>
            </head>
            <body>
                <div style="height: 120px;">Header</div>
                <div id="mount-point"></div>
            </body>
            </html>`);
        iframeDoc.close();

        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        hostComp.editor.getRoughHeight = () => 34;
        hostComp.value = Array.from(
            { length: 60 },
            (_, i) =>
                ({
                    type: 'sized-block',
                    customHeight: i >= 10 && i <= 15 ? 360 : 40,
                    children: [{ text: `Win row ${i}` }]
                }) as any
        );
        hostComp.virtualScrollConfig = {
            enabled: true,
            scrollTop: 1600,
            scrollContainer: null
        };

        iframeDoc.getElementById('mount-point')!.appendChild(fixture.nativeElement);
        fixture.detectChanges();
        await fixture.whenStable();
        iframeWin.scrollTo({ top: 1600, behavior: 'instant' as ScrollBehavior });

        const onWinScroll = () => {
            hostComp.virtualScrollConfig = {
                enabled: true,
                scrollTop: iframeWin.scrollY,
                scrollContainer: null
            };
            fixture.detectChanges();
        };
        iframeWin.addEventListener('scroll', onWinScroll);
        onWinScroll();
        await waitFrames(iframeWin);
        await waitFrames(window);

        for (let step = 0; step < 12; step++) {
            const targetY = Math.max(0, iframeWin.scrollY - 100);
            iframeWin.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });

            const currentIndices: number[] = (hostComp.editableComponent as any).inViewportIndics;
            let anchorEl: Element | null = null;
            let expectedTop = 0;
            for (const idx of currentIndices) {
                const candidate = hostComp.editor.children[idx] as Element;
                const dom = AngularEditor.toDOMNode(hostComp.editor, candidate);
                const rect = dom.getBoundingClientRect();
                if (rect.bottom > 0 && rect.top < 240) {
                    anchorEl = candidate;
                    expectedTop = rect.top;
                    break;
                }
            }
            expect(anchorEl).not.toBeNull();

            onWinScroll();
            await waitFrames(iframeWin);
            await waitFrames(window);

            const actualTop = AngularEditor.toDOMNode(hostComp.editor, anchorEl!).getBoundingClientRect().top;
            expect(Math.abs(actualTop - expectedTop)).toBeLessThanOrEqual(0.5);
        }

        iframeWin.removeEventListener('scroll', onWinScroll);
        fixture.destroy();
    });

    it('should apply ref-counted overflow-anchor: none, suppress programmatic scroll echoes, and exempt scrollbar thumb dragging', async () => {
        const container = createScroller(360, 220);
        container.style.setProperty('overflow-anchor', 'auto');

        const fixture1 = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const fixture2 = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const comp1 = fixture1.componentInstance;
        const comp2 = fixture2.componentInstance;

        comp1.editor.getRoughHeight = () => 34;
        comp2.editor.getRoughHeight = () => 34;

        comp1.value = Array.from(
            { length: 60 },
            (_, i) =>
                ({
                    type: 'sized-block',
                    customHeight: i === 12 ? 400 : 40,
                    children: [{ text: `Row ${i}` }]
                }) as any
        );
        comp2.value = [{ type: 'sized-block', customHeight: 40, children: [{ text: 'Second editor' }] } as any];

        comp1.virtualScrollConfig = { enabled: true, scrollTop: 1400, scrollContainer: container };
        comp2.virtualScrollConfig = { enabled: true, scrollTop: 0, scrollContainer: container };

        container.appendChild(fixture1.nativeElement);
        container.appendChild(fixture2.nativeElement);
        fixture1.detectChanges();
        fixture2.detectChanges();
        await fixture1.whenStable();
        await fixture2.whenStable();

        // Ref-counted overflow-anchor: none stays active until BOTH editors on container destroy
        expect(container.style.getPropertyValue('overflow-anchor')).toBe('none');
        fixture2.destroy();
        expect(container.style.getPropertyValue('overflow-anchor')).toBe('none');

        container.scrollTop = 1400;
        const unlisten = wireContainerScroll(container, comp1, fixture1);
        await waitFrames(window, 3);

        // Clear cached heights so block 12 (at rough [408..442], 400px real vs 34px rough) is unmeasured at scrollTop = 1400
        (comp1.editableComponent as any).keyHeightMap.clear();
        comp1.editableComponent.forceRender();
        container.scrollTop = 1400;
        await waitFrames(window, 3);

        let tryUpdateSpyCalls = 0;
        const origTryUpdate = (comp1.editableComponent as any).tryUpdateVirtualViewport.bind(comp1.editableComponent);
        spyOn(comp1.editableComponent as any, 'tryUpdateVirtualViewport').and.callFake(() => {
            tryUpdateSpyCalls++;
            return origTryUpdate();
        });

        // Scroll upward to 700 (renderStartPosition = 400 <= 442, mounting unmeasured 400px block 12) WITHOUT scrollbar drag:
        tryUpdateSpyCalls = 0;
        container.scrollTop = 700;
        await waitFrames(window, 3);

        // Compensated scrollTop grew by ~+366px (> 1050), and the synthetic scroll echo was consumed without scheduling a second rAF cycle!
        expect(container.scrollTop).toBeGreaterThan(1050);
        expect(tryUpdateSpyCalls).toBe(1);

        // Now reset height cache again, simulate mousedown on container's vertical scrollbar gutter, and drag thumb!
        (comp1.editableComponent as any).keyHeightMap.clear();
        comp1.editableComponent.forceRender();
        container.scrollTop = 1400;
        await waitFrames(window, 3);

        const rect = container.getBoundingClientRect();
        const scrollbarDown = new MouseEvent('mousedown', {
            button: 0,
            clientX: rect.left + container.clientWidth + 4,
            clientY: rect.top + 60,
            bubbles: true
        });
        Object.defineProperty(scrollbarDown, 'target', { value: container });
        window.dispatchEvent(scrollbarDown);

        // While dragging scrollbar thumb, setting container.scrollTop = 700 MUST NOT be rewritten by anchor compensation!
        container.scrollTop = 700;
        await waitFrames(window, 3);
        expect(container.scrollTop).toBe(700);

        // Self-heal scrollbar drag when wheel fires (even if browser swallowed mouseup on native scrollbar!)
        window.dispatchEvent(new WheelEvent('wheel', { deltaY: -40 }));
        expect((comp1.editableComponent as any).isDraggingScrollbar).toBeFalse();

        unlisten();
        fixture1.destroy();
        // Original inline overflow-anchor value ('auto') is restored after last editor destroys
        expect(container.style.getPropertyValue('overflow-anchor')).toBe('auto');
    });

    it('should not snowball mounted blocks after Cmd+A, preserve offscreen caret across unmount/remount, and pin anchor during active drag-select', async () => {
        const container = createScroller(360, 200);
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        hostComp.editor.getRoughHeight = () => 40;

        hostComp.value = Array.from(
            { length: 120 },
            (_, i) =>
                ({
                    type: 'paragraph',
                    children: [{ text: `Line ${i}` }]
                }) as any
        );
        hostComp.virtualScrollConfig = {
            enabled: true,
            scrollTop: 0,
            scrollContainer: container
        };

        container.appendChild(fixture.nativeElement);
        const unlisten = wireContainerScroll(container, hostComp, fixture);
        fixture.detectChanges();
        await fixture.whenStable();
        await waitFrames();

        // 1. Cmd+A full selection [0..119] + multi-frame downward scroll MUST NOT snowball mounted DOM blocks
        AngularEditor.focus(hostComp.editor);
        hostComp.editor.selectAll();
        fixture.detectChanges();
        await waitFrames();

        for (const top of [300, 700, 1200, 1800, 2400]) {
            container.scrollTop = top;
            container.dispatchEvent(new Event('scroll'));
            await waitFrames();
            fixture.detectChanges();
        }
        const indicesAfterCmdAScroll: number[] = (hostComp.editableComponent as any).inViewportIndics;
        expect(indicesAfterCmdAScroll.length).toBeLessThan(35);
        expect(hostComp.editor.selection).toEqual({
            anchor: { path: [0, 0], offset: 0 },
            focus: { path: [119, 0], offset: 'Line 119'.length }
        });

        // 2. Collapsed caret at Block 2 survives scrolling down to Block 70 (unmounted) and restores when scrolling back to 0
        container.scrollTop = 0;
        container.dispatchEvent(new Event('scroll'));
        await waitFrames();
        Transforms.select(hostComp.editor, { path: [2, 0], offset: 3 });
        fixture.detectChanges();
        await waitFrames();

        container.scrollTop = 2600;
        container.dispatchEvent(new Event('scroll'));
        await waitFrames();
        document.dispatchEvent(new Event('selectionchange'));
        await waitFrames();

        expect((hostComp.editableComponent as any).inViewportIndics.includes(2)).toBeFalse();
        expect(hostComp.editor.selection).toEqual({
            anchor: { path: [2, 0], offset: 3 },
            focus: { path: [2, 0], offset: 3 }
        });

        // 3. Active pointer drag-selection pins selection.anchor block until mouseup
        container.scrollTop = 0;
        container.dispatchEvent(new Event('scroll'));
        await waitFrames();

        const block3Dom = AngularEditor.toDOMNode(hostComp.editor, hostComp.editor.children[3]);
        Transforms.select(hostComp.editor, {
            anchor: { path: [3, 0], offset: 0 },
            focus: { path: [5, 0], offset: 2 }
        });
        fixture.detectChanges();

        block3Dom.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
        expect((hostComp.editableComponent as any).isDraggingSelection).toBeTrue();

        container.scrollTop = 1800;
        container.dispatchEvent(new Event('scroll'));
        await waitFrames();
        expect((hostComp.editableComponent as any).inViewportIndics[0]).toBeLessThanOrEqual(3);

        // Release mouseup -> next scroll unmounts offscreen pinned blocks cleanly!
        window.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));
        container.scrollTop = 1900;
        container.dispatchEvent(new Event('scroll'));
        await waitFrames();
        expect((hostComp.editableComponent as any).inViewportIndics[0]).toBeGreaterThan(20);

        unlisten();
        fixture.destroy();
    });

    it('should lock reading anchor on edits above viewport, handle fold-all/unfold-all cleanly, and preserve anchor on width resize', async () => {
        const container = createScroller(420, 220);
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        hostComp.editor.getRoughHeight = () => 40;

        hostComp.value = Array.from(
            { length: 60 },
            (_, i) =>
                ({
                    type: 'paragraph',
                    children: [
                        {
                            text: `Paragraph ${i} with enough words to wrap across multiple lines when the editor container narrows significantly`
                        }
                    ]
                }) as any
        );
        hostComp.virtualScrollConfig = {
            enabled: true,
            scrollTop: 1200,
            scrollContainer: container
        };

        container.appendChild(fixture.nativeElement);
        const unlisten = wireContainerScroll(container, hostComp, fixture);
        fixture.detectChanges();
        await fixture.whenStable();
        container.scrollTop = 1200;
        container.dispatchEvent(new Event('scroll'));
        await waitFrames();

        // Pick visible anchor block before remote/programmatic insert at index 0
        const containerTop = container.getBoundingClientRect().top;
        const currentIndices: number[] = (hostComp.editableComponent as any).inViewportIndics;
        let anchorBlock: Element | null = null;
        let beforeInsertOffset = 0;
        for (const idx of currentIndices) {
            const candidate = hostComp.editor.children[idx] as Element;
            const rect = AngularEditor.toDOMNode(hostComp.editor, candidate).getBoundingClientRect();
            if (rect.bottom - containerTop > 0 && rect.top - containerTop < 220) {
                anchorBlock = candidate;
                beforeInsertOffset = rect.top - containerTop;
                break;
            }
        }
        expect(anchorBlock).not.toBeNull();

        // Insert 3 new blocks at [0] (far above viewport) -> reading anchor stays locked!
        Transforms.insertNodes(
            hostComp.editor,
            [
                { type: 'paragraph', children: [{ text: 'Inserted above 1' }] } as any,
                { type: 'paragraph', children: [{ text: 'Inserted above 2' }] } as any,
                { type: 'paragraph', children: [{ text: 'Inserted above 3' }] } as any
            ],
            { at: [0] }
        );
        fixture.detectChanges();
        await waitFrames();

        const afterInsertOffset = AngularEditor.toDOMNode(hostComp.editor, anchorBlock!).getBoundingClientRect().top - containerTop;
        expect(Math.abs(afterInsertOffset - beforeInsertOffset)).toBeLessThanOrEqual(0.5);

        // Narrow width from 420px to 200px (causing text wrapping reflow) -> ResizeObserver clears stale heights and locks anchor!
        const beforeResizeOffset = AngularEditor.toDOMNode(hostComp.editor, anchorBlock!).getBoundingClientRect().top - containerTop;
        container.style.width = '200px';
        await waitFrames(window, 4);
        fixture.detectChanges();
        const afterResizeOffset = AngularEditor.toDOMNode(hostComp.editor, anchorBlock!).getBoundingClientRect().top - containerTop;
        expect(Math.abs(afterResizeOffset - beforeResizeOffset)).toBeLessThanOrEqual(0.5);

        // Fold ALL blocks (all visibleStates = false) and then unfold all -> blocks remount strictly between top & bottom spacers!
        let allHidden = true;
        hostComp.editor.getAllVisibleStates = () => hostComp.editor.children.map(() => !allHidden);
        hostComp.editableComponent.forceRender();
        fixture.detectChanges();
        await waitFrames();

        const editableEl = AngularEditor.toDOMNode(hostComp.editor, hostComp.editor);
        expect((hostComp.editableComponent as any).inViewportIndics).toEqual([]);

        allHidden = false;
        hostComp.editableComponent.forceRender();
        fixture.detectChanges();
        await waitFrames();

        expect((hostComp.editableComponent as any).inViewportIndics.length).toBeGreaterThan(0);
        expect(editableEl.firstElementChild!.classList.contains(VIRTUAL_TOP_HEIGHT_CLASS_NAME)).toBeTrue();
        expect(editableEl.lastElementChild!.classList.contains(VIRTUAL_BOTTOM_HEIGHT_CLASS_NAME)).toBeTrue();

        unlisten();
        fixture.destroy();
    });

    it('should support dynamic enabled toggling (false -> true -> false) and auto-refill viewport when container height expands', async () => {
        const container = createScroller(360, 120);
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        hostComp.editor.getRoughHeight = () => 40;
        hostComp.value = Array.from(
            { length: 40 },
            (_, i) =>
                ({
                    type: 'sized-block',
                    customHeight: 40,
                    children: [{ text: `Toggle row ${i}` }]
                }) as any
        );
        // Start with virtual scroll disabled
        hostComp.virtualScrollConfig = {
            enabled: false,
            scrollTop: 0,
            scrollContainer: container
        };

        container.appendChild(fixture.nativeElement);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const editableEl = AngularEditor.toDOMNode(hostComp.editor, hostComp.editor);
        expect(editableEl.querySelectorAll('[data-slate-node="element"]').length).toBe(40);

        // Dynamically enable virtual scroll with overscanPx: 0 in 120px container -> slices down to 3 blocks [0..2]
        hostComp.virtualScrollConfig = {
            enabled: true,
            scrollTop: 0,
            scrollContainer: container,
            overscanPx: 0
        };
        fixture.detectChanges();
        await waitFrames(window, 3);
        fixture.detectChanges();

        expect(editableEl.firstElementChild!.classList.contains(VIRTUAL_TOP_HEIGHT_CLASS_NAME)).toBeTrue();
        expect(editableEl.lastElementChild!.classList.contains(VIRTUAL_BOTTOM_HEIGHT_CLASS_NAME)).toBeTrue();
        expect((hostComp.editableComponent as any).inViewportIndics).toEqual([0, 1, 2]);

        // Expand container height from 120px to 280px WITHOUT scrolling -> ResizeObserver refills viewport to 7 blocks [0..6]
        container.style.height = '280px';
        await waitFrames(window, 4);
        fixture.detectChanges();
        expect((hostComp.editableComponent as any).inViewportIndics).toEqual([0, 1, 2, 3, 4, 5, 6]);

        // Dynamically disable virtual scroll -> renders all 40 blocks again with 0px spacers
        hostComp.virtualScrollConfig = {
            enabled: false,
            scrollTop: 0,
            scrollContainer: container
        };
        fixture.detectChanges();
        await waitFrames();
        expect(editableEl.querySelectorAll('[data-slate-node="element"]').length).toBe(40);

        fixture.destroy();
    });
});
