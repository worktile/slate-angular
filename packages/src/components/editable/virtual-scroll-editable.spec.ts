import { ChangeDetectionStrategy, Component, HostBinding, ViewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideAnimations } from '@angular/platform-browser/animations';
import { createEditor, Editor, Element, Transforms } from 'slate';
import { AngularEditor } from '../../plugins/angular-editor';
import { withAngular } from '../../plugins/with-angular';
import { configureBasicEditableTestingModule } from '../../testing';
import { SlateVirtualScrollConfig } from '../../types/editable';
import {
    buildHeightsAndAccumulatedHeights,
    cacheHeightByElement,
    EDITOR_TO_IS_FROM_SCROLL_TO,
    scrollToElement,
    VIRTUAL_BOTTOM_HEIGHT_CLASS_NAME,
    VIRTUAL_TOP_HEIGHT_CLASS_NAME
} from '../../utils/virtual-scroll';
import { BaseElementComponent } from '../../view/base';
import { BaseElementFlavour } from '../../view/flavour/element';
import { SlateEditable } from './editable.component';

@Component({
    selector: 'div[vs-animated-component-block]',
    template: `<span></span>`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true
})
class AnimatedComponentBlock extends BaseElementComponent {
    @HostBinding('style.min-height.px') minHeight = 32;
    @HostBinding('style.margin-bottom.px') marginBottom = 8;
}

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
        if ((element as any).type === 'comp-block') {
            return AnimatedComponentBlock;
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

const waitUntil = (predicate: () => boolean, win: Window = window, maxFrames = 120): Promise<boolean> => {
    return new Promise(resolve => {
        let frames = 0;
        const step = () => {
            let matched = false;
            try {
                matched = predicate();
            } catch {
                matched = false;
            }
            if (matched) {
                resolve(true);
                return;
            }
            if (frames >= maxFrames) {
                resolve(false);
                return;
            }
            frames += 1;
            win.requestAnimationFrame(step);
        };
        step();
    });
};

describe('SlateEditable Virtual Scroll (Single-Ledger Window & Visual Anchor Lock)', () => {
    let sandbox: HTMLDivElement;

    beforeEach(() => {
        configureBasicEditableTestingModule([VirtualScrollEditableSpecHostComponent], [], [provideAnimations() as any]);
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

    it('should reuse accurate heights on scroll and refill the viewport when new blocks are shorter than estimated', async () => {
        const container = createScroller();
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const host = fixture.componentInstance;
        const { editor } = host;
        editor.getRoughHeight = () => 64;
        host.value = Array.from(
            { length: 100 },
            (_, i) => ({ type: 'sized-block', customHeight: i < 40 ? 64 : 32, children: [{ text: `Row ${i}` }] }) as any
        );
        host.virtualScrollConfig = { enabled: true, scrollTop: 0, scrollContainer: container };
        container.appendChild(fixture.nativeElement);
        const unlisten = wireContainerScroll(container, host, fixture);
        fixture.detectChanges();
        await fixture.whenStable();
        await waitFrames();

        // A small scroll keeps the same blocks and only needs to refresh the reading anchor.
        const editable = host.editableComponent as any;
        const measureRects = spyOn(editable, 'measureMountedBlockRects').and.callThrough();
        container.scrollTop = 1;
        await waitFrames();
        expect(measureRects).toHaveBeenCalledTimes(1);

        // Each full height calculation estimates the last (still unmounted) block once.
        const estimates = spyOn(editor, 'getRoughHeight').and.callThrough();
        container.scrollTop += 64;
        await waitFrames();
        expect(estimates.calls.allArgs().filter(([element]) => element === editor.children[99]).length).toBe(1);

        // Jump into the shorter blocks. The first slice alone covers only 128px of the 240px viewport.
        container.scrollTop = 50 * 64;
        await waitFrames();
        const indices: number[] = editable.inViewportIndics;
        const last = AngularEditor.toDOMNode(editor, editor.children[indices[indices.length - 1]]);
        expect(last.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(container.getBoundingClientRect().bottom);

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

    it('should keep synchronous peak mounted block count bounded (no 200+ offscreen burst) when narrowing width after scrolling 30 screens of long paragraphs', async () => {
        const container = createScroller(1185, 900);
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        hostComp.editor.getRoughHeight = () => 34;

        const longParagraphText =
            '这是一段用于模拟真实知识库长文档折行测量的百字长段落文本，在较宽全宽布局下占据多行高度，切换为标准窄宽布局后折行行数进一步增加，用于验证清空高度缓存重排时的同步挂载峰值开销。'.repeat(
                3
            );
        hostComp.value = Array.from(
            { length: 500 },
            (_, i) =>
                ({
                    type: 'paragraph',
                    children: [{ text: `[P${i}] ${longParagraphText}` }]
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

        // Scroll downward 550px × 30 steps so upper ~150+ long paragraphs are measured well above 34px roughHeight
        for (let step = 0; step < 30; step++) {
            container.scrollTop += 550;
            await waitFrames(window, 1);
        }
        await waitFrames(window, 3);
        fixture.detectChanges();

        const containerTop = container.getBoundingClientRect().top;
        const preResizeIndices: number[] = (hostComp.editableComponent as any).inViewportIndics;
        const preResizeCount = preResizeIndices.length;
        let anchorEl: Element | null = null;
        let expectedOffset = 0;
        for (const idx of preResizeIndices) {
            const candidate = hostComp.editor.children[idx] as Element;
            const rect = AngularEditor.toDOMNode(hostComp.editor, candidate).getBoundingClientRect();
            if (rect.bottom - containerTop > 0 && rect.top - containerTop < 900) {
                anchorEl = candidate;
                expectedOffset = rect.top - containerTop;
                break;
            }
        }
        expect(anchorEl).not.toBeNull();

        // Instrument listRender.update to capture synchronous peak mounted block count across ALL intermediate passes
        const editableEl = AngularEditor.toDOMNode(hostComp.editor, hostComp.editor);
        let synchronousPeakMountedCount = editableEl.querySelectorAll('[data-slate-node="element"]').length;
        const origListUpdate = hostComp.editableComponent.listRender.update.bind(hostComp.editableComponent.listRender);
        spyOn(hostComp.editableComponent.listRender, 'update').and.callFake((...args: any[]) => {
            const passedChildren = args[0] as unknown[];
            synchronousPeakMountedCount = Math.max(synchronousPeakMountedCount, passedChildren.length);
            const res = (origListUpdate as any)(...args);
            const domCount = editableEl.querySelectorAll('[data-slate-node="element"]').length;
            synchronousPeakMountedCount = Math.max(synchronousPeakMountedCount, domCount);
            return res;
        });

        // Switch width from 1185px -> 870px (standard Wiki width switch) and then 870px -> 620px
        container.style.width = '870px';
        await waitFrames(window, 4);
        fixture.detectChanges();

        const midOffset = AngularEditor.toDOMNode(hostComp.editor, anchorEl!).getBoundingClientRect().top - containerTop;
        expect(Math.abs(midOffset - expectedOffset)).toBeLessThanOrEqual(0.5);

        container.style.width = '620px';
        await waitFrames(window, 4);
        fixture.detectChanges();

        const finalOffset = AngularEditor.toDOMNode(hostComp.editor, anchorEl!).getBoundingClientRect().top - containerTop;
        expect(Math.abs(finalOffset - expectedOffset)).toBeLessThanOrEqual(0.5);

        // Peak synchronous mounted blocks MUST remain bounded near normal single-window size (never spiking to 200+ blocks)
        expect(synchronousPeakMountedCount).toBeLessThanOrEqual(Math.max(preResizeCount + 10, 50));

        unlisten();
        fixture.destroy();
    });

    it('should keep the mounted visual anchor locked when an on-screen block above it grows asynchronously via shared ResizeObserver', async () => {
        const container = createScroller(360, 240);
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        hostComp.editor.getRoughHeight = () => 34;
        hostComp.value = Array.from(
            { length: 60 },
            (_, i) =>
                ({
                    type: 'sized-block',
                    customHeight: 40,
                    children: [{ text: `Async row ${i}` }]
                }) as any
        );
        hostComp.virtualScrollConfig = {
            enabled: true,
            scrollTop: 800,
            scrollContainer: container
        };

        container.appendChild(fixture.nativeElement);
        const unlisten = wireContainerScroll(container, hostComp, fixture);
        fixture.detectChanges();
        await fixture.whenStable();
        container.scrollTop = 800;
        container.dispatchEvent(new Event('scroll'));
        await waitFrames(window, 3);
        fixture.detectChanges();

        const editableComponent = hostComp.editableComponent as any;
        expect(editableComponent.mountedBlockResizeObserver).toBeDefined();

        const containerTop = container.getBoundingClientRect().top;
        const indices: number[] = editableComponent.inViewportIndics;
        let anchorIndex = -1;
        for (const idx of indices) {
            const rect = AngularEditor.toDOMNode(hostComp.editor, hostComp.editor.children[idx] as Element).getBoundingClientRect();
            if (rect.bottom - containerTop > 0 && rect.top - containerTop < 240) {
                anchorIndex = idx;
                break;
            }
        }
        expect(anchorIndex).toBeGreaterThan(0);

        const growingIndex = indices.find(idx => idx < anchorIndex)!;
        expect(growingIndex).toBeDefined();

        const anchorElement = hostComp.editor.children[anchorIndex] as Element;
        const growingElement = hostComp.editor.children[growingIndex] as Element;
        const anchorBefore =
            AngularEditor.toDOMNode(hostComp.editor, anchorElement).getBoundingClientRect().top - containerTop;
        const scrollTopBefore = container.scrollTop;
        const growingDom = AngularEditor.toDOMNode(hostComp.editor, growingElement);

        // Simulate an image/table/canvas finishing layout asynchronously without any Slate operation.
        growingDom.style.height = '600px';
        await waitFrames(window, 4);
        fixture.detectChanges();

        const anchorAfter =
            AngularEditor.toDOMNode(hostComp.editor, anchorElement).getBoundingClientRect().top - containerTop;
        expect(Math.abs(anchorAfter - anchorBefore)).toBeLessThanOrEqual(0.5);
        expect(container.scrollTop).toBeGreaterThan(scrollTopBefore + 500);
        expect(editableComponent.observedBlockTargets.size).toBeGreaterThan(0);

        const snapshot = buildHeightsAndAccumulatedHeights(hostComp.editor, hostComp.editor.getAllVisibleStates());
        expect(Math.abs(snapshot.heights[growingIndex] - 600)).toBeLessThanOrEqual(0.2);

        const editableEl = AngularEditor.toDOMNode(hostComp.editor, hostComp.editor);
        const topSpacer = editableEl.querySelector(`.${VIRTUAL_TOP_HEIGHT_CLASS_NAME}`) as HTMLElement;
        const bottomSpacer = editableEl.querySelector(`.${VIRTUAL_BOTTOM_HEIGHT_CLASS_NAME}`) as HTMLElement;
        const mountedSum: number = editableComponent.inViewportIndics.reduce(
            (sum: number, idx: number) => sum + snapshot.heights[idx],
            0
        );
        const topH = parseFloat(topSpacer.style.height || '0');
        const bottomH = parseFloat(bottomSpacer.style.height || '0');
        expect(Math.abs(topH + mountedSum + bottomH - snapshot.totalHeight)).toBeLessThanOrEqual(0.2);

        // Growing a block BELOW the visual anchor should never move the scroll position.
        const belowAnchorIndex = editableComponent.inViewportIndics.find((idx: number) => idx > anchorIndex + 2);
        if (belowAnchorIndex !== undefined) {
            const scrollTopBeforeBelowGrowth = container.scrollTop;
            const anchorBeforeBelowGrowth =
                AngularEditor.toDOMNode(hostComp.editor, anchorElement).getBoundingClientRect().top - containerTop;
            const belowDom = AngularEditor.toDOMNode(hostComp.editor, hostComp.editor.children[belowAnchorIndex] as Element);
            const visibilityReads = spyOn(hostComp.editor, 'getAllVisibleStates').and.callThrough();
            belowDom.style.height = '520px';
            await waitFrames(window, 4);
            fixture.detectChanges();

            // The observer delegates the single visibility pass to the viewport update.
            expect(visibilityReads).toHaveBeenCalledTimes(1);
            const anchorAfterBelowGrowth =
                AngularEditor.toDOMNode(hostComp.editor, anchorElement).getBoundingClientRect().top - containerTop;
            expect(Math.abs(anchorAfterBelowGrowth - anchorBeforeBelowGrowth)).toBeLessThanOrEqual(0.5);
            expect(Math.abs(container.scrollTop - scrollTopBeforeBelowGrowth)).toBeLessThanOrEqual(0.5);
        }

        unlisten();
        fixture.destroy();
    });

    it('should converge scrollToElement to the target DOM top while preserving business offset and handle end-of-document maxScrollTop clamp', async () => {
        const container = createScroller(360, 240);
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        hostComp.editor.getRoughHeight = () => 34;
        hostComp.value = Array.from(
            { length: 80 },
            (_, i) =>
                ({
                    type: 'sized-block',
                    customHeight: 120,
                    children: [{ text: `Scroll target row ${i}` }]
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
        await waitFrames(window, 3);

        const target = hostComp.editor.children[40] as Element;
        let scrollToCalls = 0;
        scrollToElement(hostComp.editor, target, top => {
            scrollToCalls += 1;
            container.scrollTop = Math.max(0, top - 52);
        });

        const converged = await waitUntil(() => {
            const indices: number[] = (hostComp.editableComponent as any).inViewportIndics;
            if (!indices.includes(40) || EDITOR_TO_IS_FROM_SCROLL_TO.get(hostComp.editor) !== false) {
                return false;
            }
            const rect = AngularEditor.toDOMNode(hostComp.editor, target).getBoundingClientRect();
            return Math.abs(rect.top - container.getBoundingClientRect().top - 52) <= 0.5;
        });
        expect(converged).toBeTrue();
        expect(scrollToCalls).toBeGreaterThan(1);
        expect(container.scrollTop).toBeGreaterThan(2000);

        // Near end of document, convergence must stop at maxScrollTop clamp with the last block visible (never spin forever).
        const lastTarget = hostComp.editor.children[79] as Element;
        scrollToElement(hostComp.editor, lastTarget, top => {
            container.scrollTop = Math.max(0, top - 52);
        });
        const lastVisible = await waitUntil(() => {
            const indices: number[] = (hostComp.editableComponent as any).inViewportIndics;
            if (!indices.includes(79) || EDITOR_TO_IS_FROM_SCROLL_TO.get(hostComp.editor) !== false) {
                return false;
            }
            const rect = AngularEditor.toDOMNode(hostComp.editor, lastTarget).getBoundingClientRect();
            const relativeTop = rect.top - container.getBoundingClientRect().top;
            return relativeTop >= 0 && relativeTop < 240;
        });
        expect(lastVisible).toBeTrue();

        unlisten();
        fixture.destroy();
    });

    it('should reach the target on the first click after the preceding block shrinks offscreen', async () => {
        const container = createScroller();
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        const { editor } = hostComp;
        editor.getRoughHeight = () => 42;
        hostComp.value = Array.from(
            { length: 80 },
            (_, i) =>
                ({
                    type: 'sized-block',
                    customHeight: i === 39 ? 600 : 42,
                    children: [{ text: `Row ${i}` }]
                }) as any
        );
        hostComp.virtualScrollConfig = { enabled: true, scrollTop: 0, scrollContainer: container };
        container.appendChild(fixture.nativeElement);
        const unlisten = wireContainerScroll(container, hostComp, fixture);
        fixture.detectChanges();
        await fixture.whenStable();
        await waitFrames();

        // Measure the tall block, then edit it while its cached height is still 600px.
        container.scrollTop = 39 * 42;
        await waitFrames();
        expect(buildHeightsAndAccumulatedHeights(editor, editor.getAllVisibleStates()).heights[39]).toBe(600);
        container.scrollTop = 0;
        await waitFrames();
        expect((hostComp.editableComponent as any).inViewportIndics).not.toContain(39);
        Transforms.setNodes(editor, { customHeight: 42 } as any, { at: [39] });
        fixture.detectChanges();
        await waitFrames();

        const target = editor.children[40] as Element;
        const requests: number[] = [];
        scrollToElement(editor, target, top => {
            requests.push(top);
            container.scrollTop = top - 52;
        });
        await waitFrames(window, 8);
        expect(requests).toEqual([39 * 42 + 600, 40 * 42]);
        expect(EDITOR_TO_IS_FROM_SCROLL_TO.get(editor)).toBeFalse();
        expect(AngularEditor.toDOMNode(editor, target).getBoundingClientRect().top - container.getBoundingClientRect().top).toBe(52);

        unlisten();
        fixture.destroy();
    });

    it('should only retry the latest jump once and stop if the target never mounts', async () => {
        const editor = withAngular(createEditor());
        const first = { type: 'paragraph', children: [{ text: 'First' }] } as Element;
        const second = { type: 'paragraph', children: [{ text: 'Second' }] } as Element;
        editor.children = [first, second];
        const previous = jasmine.createSpy('previous');
        const latest = jasmine.createSpy('latest');

        scrollToElement(editor, first, previous);
        scrollToElement(editor, second, latest);
        await waitFrames(window, 8);
        expect(previous).toHaveBeenCalledTimes(1);
        expect(latest).toHaveBeenCalledTimes(2);
        expect(EDITOR_TO_IS_FROM_SCROLL_TO.get(editor)).toBeFalse();
    });

    it('should converge scrollToElement in window page-scroll mode and preserve business offset', async () => {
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
                    html { margin: 0; padding: 0; }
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
            { length: 70 },
            (_, i) =>
                ({
                    type: 'sized-block',
                    customHeight: 120,
                    children: [{ text: `Window target row ${i}` }]
                }) as any
        );
        hostComp.virtualScrollConfig = {
            enabled: true,
            scrollTop: 0,
            scrollContainer: null
        };

        iframeDoc.getElementById('mount-point')!.appendChild(fixture.nativeElement);
        fixture.detectChanges();
        await fixture.whenStable();

        const onWinScroll = () => {
            hostComp.virtualScrollConfig = {
                enabled: true,
                scrollTop: iframeWin.scrollY,
                scrollContainer: null
            };
            fixture.detectChanges();
        };
        iframeWin.addEventListener('scroll', onWinScroll);
        await waitFrames(iframeWin, 3);
        await waitFrames(window, 2);

        const target = hostComp.editor.children[35] as Element;
        scrollToElement(hostComp.editor, target, top => {
            iframeWin.scrollTo(0, Math.max(0, top - 52));
        });

        const converged = await waitUntil(
            () => {
                const indices: number[] = (hostComp.editableComponent as any).inViewportIndics;
                if (!indices.includes(35) || EDITOR_TO_IS_FROM_SCROLL_TO.get(hostComp.editor) !== false) {
                    return false;
                }
                const top = AngularEditor.toDOMNode(hostComp.editor, target).getBoundingClientRect().top;
                return Math.abs(top - 52) <= 0.5;
            },
            iframeWin,
            120
        );
        expect(converged).toBeTrue();
        expect(iframeWin.scrollY).toBeGreaterThan(1000);

        iframeWin.removeEventListener('scroll', onWinScroll);
        fixture.destroy();
    });

    it('should cancel scrollToElement immediately on user scroll input or a container change', async () => {
        const container = createScroller(360, 240);
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        hostComp.editor.getRoughHeight = () => 34;
        hostComp.value = Array.from(
            { length: 80 },
            (_, i) =>
                ({
                    type: 'sized-block',
                    customHeight: 120,
                    children: [{ text: `Interrupt row ${i}` }]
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
        await waitFrames(window, 3);

        const { editor } = hostComp;
        const target = editor.children[40] as Element;
        const rect = container.getBoundingClientRect();
        for (const event of [
            new WheelEvent('wheel', { deltaY: -40 }),
            new Event('touchstart'),
            new KeyboardEvent('keydown', { key: 'PageDown' }),
            new MouseEvent('mousedown', { clientX: rect.right - 2, clientY: rect.top + 60 })
        ]) {
            const scrollTo = jasmine.createSpy('scrollTo').and.callFake((top: number) => (container.scrollTop = top - 52));
            scrollToElement(editor, target, scrollTo);
            // Interrupt PageDown after the first correction, the other inputs during the rough jump.
            if (event.type === 'keydown') {
                expect(await waitUntil(() => scrollTo.calls.count() === 2, window, 8)).toBeTrue();
            }
            expect(EDITOR_TO_IS_FROM_SCROLL_TO.get(editor)).withContext(event.type).toBeTrue();
            const callsBeforeInput = scrollTo.calls.count();
            container.dispatchEvent(event);
            expect(EDITOR_TO_IS_FROM_SCROLL_TO.get(editor)).withContext(event.type).toBeFalse();
            container.scrollTop = 400;
            await waitFrames(window, 4);
            expect(scrollTo).withContext(event.type).toHaveBeenCalledTimes(callsBeforeInput);
            expect(container.scrollTop).toBe(400);
        }

        scrollToElement(editor, target, top => (container.scrollTop = top - 52));
        hostComp.virtualScrollConfig = { enabled: true, scrollTop: 0, scrollContainer: createScroller() };
        fixture.detectChanges();
        expect(EDITOR_TO_IS_FROM_SCROLL_TO.get(editor)).toBeFalse();

        unlisten();
        fixture.destroy();
    });

    it('should lock reading block across 48-block batch collab inserts/deletes and section folds (with & without cursor) while keeping local edit auto-scroll', async () => {
        const container = createScroller(420, 320);
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        hostComp.editor.getRoughHeight = () => 32;

        hostComp.value = Array.from(
            { length: 360 },
            (_, i) =>
                ({
                    type: 'sized-block',
                    customHeight: 32,
                    children: [{ text: `p${i}` }]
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

        // Scroll to 4740px: p148 (148 * 32 = 4736px) sits at -4px relative to viewport top (partially clipped top line!)
        container.scrollTop = 4740;
        await waitFrames(window, 3);
        fixture.detectChanges();

        const containerTop = container.getBoundingClientRect().top;
        const p148 = hostComp.editor.children[148] as Element;
        const initialP148Offset = AngularEditor.toDOMNode(hostComp.editor, p148).getBoundingClientRect().top - containerTop;
        expect(initialP148Offset).toBe(-4);

        // 1. No selection: remote-style batch insert of 48 blocks at [0..47]
        Editor.withoutNormalizing(hostComp.editor, () => {
            for (let k = 0; k < 48; k++) {
                hostComp.editor.apply({
                    type: 'insert_node',
                    path: [k],
                    node: { type: 'sized-block', customHeight: 32, children: [{ text: `remote-ins-${k}` }] } as any
                });
            }
        });
        fixture.detectChanges();
        await waitFrames(window, 3);

        expect(hostComp.editor.children[196]).toBe(p148);
        expect(
            Math.abs(AngularEditor.toDOMNode(hostComp.editor, p148).getBoundingClientRect().top - containerTop - initialP148Offset)
        ).toBeLessThanOrEqual(0.5);

        // 2. No selection: remote-style batch delete of 48 blocks at [0]
        Editor.withoutNormalizing(hostComp.editor, () => {
            for (let k = 0; k < 48; k++) {
                hostComp.editor.apply({
                    type: 'remove_node',
                    path: [0],
                    node: hostComp.editor.children[0]
                });
            }
        });
        fixture.detectChanges();
        await waitFrames(window, 3);

        expect(hostComp.editor.children[148]).toBe(p148);
        expect(
            Math.abs(AngularEditor.toDOMNode(hostComp.editor, p148).getBoundingClientRect().top - containerTop - initialP148Offset)
        ).toBeLessThanOrEqual(0.5);

        // 3. Heading fold above viewport hiding 48 blocks [40..87]
        let foldedAbove = true;
        hostComp.editor.getAllVisibleStates = () =>
            hostComp.editor.children.map((_, idx) => (foldedAbove && idx >= 40 && idx < 88 ? false : true));
        hostComp.editableComponent.forceRender();
        fixture.detectChanges();
        await waitFrames(window, 3);

        expect(
            Math.abs(AngularEditor.toDOMNode(hostComp.editor, p148).getBoundingClientRect().top - containerTop - initialP148Offset)
        ).toBeLessThanOrEqual(0.5);

        foldedAbove = false;
        hostComp.editableComponent.forceRender();
        fixture.detectChanges();
        await waitFrames(window, 3);
        expect(
            Math.abs(AngularEditor.toDOMNode(hostComp.editor, p148).getBoundingClientRect().top - containerTop - initialP148Offset)
        ).toBeLessThanOrEqual(0.5);

        // 4. Active collapsed cursor in p148 (with p148 top at -4px so default scrollIntoView block:'center' would jump to p143/p136 if triggered!)
        AngularEditor.focus(hostComp.editor);
        Transforms.select(hostComp.editor, { path: [148, 0], offset: 2 });
        fixture.detectChanges();
        await waitFrames(window, 3);
        // Re-position to -4px after initial selection focus
        container.scrollTop = 4740;
        await waitFrames(window, 3);
        expect(AngularEditor.toDOMNode(hostComp.editor, p148).getBoundingClientRect().top - containerTop).toBe(-4);

        // Apply remote-style batch insert of 48 blocks at [0..47] WITHOUT set_selection
        Editor.withoutNormalizing(hostComp.editor, () => {
            for (let k = 0; k < 48; k++) {
                hostComp.editor.apply({
                    type: 'insert_node',
                    path: [k],
                    node: { type: 'sized-block', customHeight: 32, children: [{ text: `remote-cursor-ins-${k}` }] } as any
                });
            }
        });
        fixture.detectChanges();
        await waitFrames(window, 4);

        expect(hostComp.editor.selection).toEqual({
            anchor: { path: [196, 0], offset: 2 },
            focus: { path: [196, 0], offset: 2 }
        });
        expect(
            Math.abs(AngularEditor.toDOMNode(hostComp.editor, p148).getBoundingClientRect().top - containerTop - -4)
        ).toBeLessThanOrEqual(0.5);

        // Apply remote-style batch delete of 48 blocks IMMEDIATELY above p148 (path: [148] × 48, sliding p148 from 196 -> 148)
        Editor.withoutNormalizing(hostComp.editor, () => {
            for (let k = 0; k < 48; k++) {
                hostComp.editor.apply({
                    type: 'remove_node',
                    path: [148],
                    node: hostComp.editor.children[148]
                });
            }
        });
        fixture.detectChanges();
        await waitFrames(window, 4);

        expect(hostComp.editor.selection).toEqual({
            anchor: { path: [148, 0], offset: 2 },
            focus: { path: [148, 0], offset: 2 }
        });
        expect(
            Math.abs(AngularEditor.toDOMNode(hostComp.editor, p148).getBoundingClientRect().top - containerTop - -4)
        ).toBeLessThanOrEqual(0.5);

        // 5. Local user typing when cursor is scrolled offscreen MUST still auto-scroll back to cursor block!
        container.scrollTop = 600;
        await waitFrames(window, 3);
        expect((hostComp.editableComponent as any).inViewportIndics.includes(148)).toBeFalse();

        Editor.insertText(hostComp.editor, '!');
        fixture.detectChanges();
        await waitFrames(window, 4);
        expect(container.scrollTop).toBeGreaterThan(4000);
        expect((hostComp.editableComponent as any).inViewportIndics.includes(148)).toBeTrue();

        unlisten();
        fixture.destroy();
    });

    it('should preserve reading anchor when business pre-writes cacheHeightByElement before ResizeObserver fires', async () => {
        const container = createScroller(360, 240);
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        hostComp.editor.getRoughHeight = () => 40;

        hostComp.value = Array.from(
            { length: 60 },
            (_, i) =>
                ({
                    type: 'sized-block',
                    customHeight: 40,
                    children: [{ text: `Pre-cached async block ${i}` }]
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
        container.scrollTop = 1000;
        await waitFrames(window, 3);

        const containerTop = container.getBoundingClientRect().top;
        // At scrollTop = 1000 (40px per block), block 25 is at viewport top (0px) and block 22 is mounted above in overscan
        const upperBlock = hostComp.editor.children[22] as Element;
        const anchorBlock = hostComp.editor.children[25] as Element;
        const upperDom = AngularEditor.toDOMNode(hostComp.editor, upperBlock);
        const anchorDom = AngularEditor.toDOMNode(hostComp.editor, anchorBlock);
        const beforeAnchorOffset = anchorDom.getBoundingClientRect().top - containerTop;

        // Business component (e.g. image / relation-list) pre-writes cacheHeightByElement BEFORE ResizeObserver callback runs
        cacheHeightByElement(hostComp.editor, upperBlock, 600);
        upperDom.style.height = '600px';

        await waitFrames(window, 4);

        const afterAnchorOffset = anchorDom.getBoundingClientRect().top - containerTop;
        expect(Math.abs(afterAnchorOffset - beforeAnchorOffset)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(container.scrollTop - 1560)).toBeLessThanOrEqual(0.5);

        unlisten();
        fixture.destroy();
    });

    it('should preserve projected reading anchor when user scrolling and upper mounted block expansion occur in the same frame', async () => {
        const container = createScroller(360, 240);
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        hostComp.editor.getRoughHeight = () => 40;

        hostComp.value = Array.from(
            { length: 80 },
            (_, i) =>
                ({
                    type: 'sized-block',
                    customHeight: 40,
                    children: [{ text: `Concurrent scroll+resize block ${i}` }]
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
        container.scrollTop = 1000;
        await waitFrames(window, 3);

        const containerTop = container.getBoundingClientRect().top;
        // At scrollTop = 1000: block 25 is at 0px, block 27 is at +80px, block 28 is at +120px.
        // Scrolling down +90px (1000 -> 1090) should place block 27 at -10px and block 28 at +30px.
        // Simultaneously expand block 21 (in top overscan) from 40px -> 600px (+560px) AND pre-write cacheHeightByElement!
        const upperExpandDown = hostComp.editor.children[21] as Element;
        const targetAfterDownScroll = hostComp.editor.children[28] as Element;
        const upperExpandDownDom = AngularEditor.toDOMNode(hostComp.editor, upperExpandDown);

        cacheHeightByElement(hostComp.editor, upperExpandDown, 600);
        upperExpandDownDom.style.height = '600px';
        container.scrollTop = 1090;
        container.dispatchEvent(new Event('scroll'));

        await waitFrames(window, 4);

        const afterDownOffset = AngularEditor.toDOMNode(hostComp.editor, targetAfterDownScroll).getBoundingClientRect().top - containerTop;
        expect(Math.abs(afterDownOffset - 30)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(container.scrollTop - 1650)).toBeLessThanOrEqual(0.5);

        // Now test scrolling UP -90px (1650 -> 1560) in the same frame that block 22 (above viewport) expands 40px -> 500px (+460px):
        // Block 28 was at +30px; scrolling up -90px should move block 28 to +120px (and block 25 back to 0px).
        const upperExpandUp = hostComp.editor.children[22] as Element;
        const upperExpandUpDom = AngularEditor.toDOMNode(hostComp.editor, upperExpandUp);
        cacheHeightByElement(hostComp.editor, upperExpandUp, 500);
        upperExpandUpDom.style.height = '500px';
        container.scrollTop = 1560;
        container.dispatchEvent(new Event('scroll'));

        await waitFrames(window, 4);

        const afterUpOffset = AngularEditor.toDOMNode(hostComp.editor, targetAfterDownScroll).getBoundingClientRect().top - containerTop;
        expect(Math.abs(afterUpOffset - 120)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(container.scrollTop - 2020)).toBeLessThanOrEqual(0.5);

        unlisten();
        fixture.destroy();
    });

    it('should completely fill visible viewport without blank spacer invasion under continuous 15x rough-height overestimation', async () => {
        const container = createScroller(360, 240);
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        // Continuous 15x overestimation: rough height 450px vs actual rendered height 30px
        hostComp.editor.getRoughHeight = () => 450;

        hostComp.value = Array.from(
            { length: 100 },
            (_, i) =>
                ({
                    type: 'sized-block',
                    customHeight: 30,
                    children: [{ text: `Overestimated block ${i}` }]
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
        await waitFrames(window, 3);

        const editableEl = AngularEditor.toDOMNode(hostComp.editor, hostComp.editor);
        const topSpacer = editableEl.querySelector(`.${VIRTUAL_TOP_HEIGHT_CLASS_NAME}`) as HTMLElement;
        const bottomSpacer = editableEl.querySelector(`.${VIRTUAL_BOTTOM_HEIGHT_CLASS_NAME}`) as HTMLElement;

        const assertViewportFullyCoveredByBlocks = () => {
            const containerRect = container.getBoundingClientRect();
            const topSpacerBottom = topSpacer.getBoundingClientRect().bottom - containerRect.top;
            const bottomSpacerTop = bottomSpacer.getBoundingClientRect().top - containerRect.top;
            // Neither top nor bottom virtual spacer may invade [0, viewportHeight (240)]
            expect(topSpacerBottom).toBeLessThanOrEqual(0.5);
            expect(bottomSpacerTop).toBeGreaterThanOrEqual(240 - 0.5);

            const indices: number[] = (hostComp.editableComponent as any).inViewportIndics;
            expect(indices.length).toBeGreaterThanOrEqual(8); // At least 240px / 30px = 8 real blocks covering the viewport
            const firstDom = AngularEditor.toDOMNode(hostComp.editor, hostComp.editor.children[indices[0]]);
            const lastDom = AngularEditor.toDOMNode(hostComp.editor, hostComp.editor.children[indices[indices.length - 1]]);
            expect(firstDom.getBoundingClientRect().top - containerRect.top).toBeLessThanOrEqual(0.5);
            expect(lastDom.getBoundingClientRect().bottom - containerRect.top).toBeGreaterThanOrEqual(240 - 0.5);
        };

        // 1. Initial viewport at scrollTop = 0 is 100% covered despite 450px rough estimate
        assertViewportFullyCoveredByBlocks();

        // 2. Trigger scrollToElement to middle block (index 50) under 15x overestimation:
        // Even after single-retry rough jump budget exhausts, the resulting visible viewport MUST have 0px blank spacer!
        scrollToElement(hostComp.editor, hostComp.editor.children[50] as Element, top => {
            container.scrollTop = top;
        });
        const settled = await waitUntil(() => !EDITOR_TO_IS_FROM_SCROLL_TO.get(hostComp.editor), window, 60);
        expect(settled).toBeTrue();
        await waitFrames(window, 3);
        assertViewportFullyCoveredByBlocks();

        // 3. Direct large scroll jump into unmeasured region also fills 100% of visible viewport in the same render cycle
        container.scrollTop = 9000;
        container.dispatchEvent(new Event('scroll'));
        await waitFrames(window, 3);
        assertViewportFullyCoveredByBlocks();

        unlisten();
        fixture.destroy();
    });

    it('should synchronously detach non-BlockCard ComponentRef blocks under provideAnimations without zombie anchor drift or ResizeObserver loop errors', async () => {
        const runtimeErrors: string[] = [];
        const onWindowError = (event: ErrorEvent) => {
            if (event.message) {
                runtimeErrors.push(event.message);
            }
        };
        window.addEventListener('error', onWindowError);

        const container = createScroller(360, 240);
        const fixture = TestBed.createComponent(VirtualScrollEditableSpecHostComponent);
        const hostComp = fixture.componentInstance;
        hostComp.editor.getRoughHeight = () => 34;

        // Mix non-BlockCard Angular ComponentRef blocks (`comp-block`, like TheTodoItem) immediately above the target block
        hostComp.value = Array.from({ length: 80 }, (_, i) => {
            if (i % 6 === 2 || i % 6 === 3) {
                return {
                    type: 'comp-block',
                    children: [{ text: `Component todo item ${i} with enough text to wrap` }]
                } as any;
            }
            return {
                type: 'sized-block',
                customHeight: i % 5 === 0 ? 180 : 32,
                marginBottom: 8,
                children: [{ text: `Standard block ${i}` }]
            } as any;
        });
        hostComp.virtualScrollConfig = {
            enabled: true,
            scrollTop: 0,
            scrollContainer: container
        };

        container.appendChild(fixture.nativeElement);
        const unlisten = wireContainerScroll(container, hostComp, fixture);
        fixture.detectChanges();
        await fixture.whenStable();
        await waitFrames(window, 3);

        const targetBlock = hostComp.editor.children[40] as Element;
        scrollToElement(hostComp.editor, targetBlock, top => {
            container.scrollTo({ top });
        });

        const converged = await waitUntil(() => !EDITOR_TO_IS_FROM_SCROLL_TO.get(hostComp.editor), window, 60);
        expect(converged).toBeTrue();
        await waitFrames(window, 4);

        const targetDom = AngularEditor.toDOMNode(hostComp.editor, targetBlock);
        const targetOffset = targetDom.getBoundingClientRect().top - container.getBoundingClientRect().top;
        expect(Math.abs(targetOffset)).toBeLessThanOrEqual(1);

        // Trigger width resize + async block height expansion and confirm 0 ResizeObserver loop errors
        container.style.width = '240px';
        await waitFrames(window, 4);
        container.style.width = '360px';
        await waitFrames(window, 4);
        expect(runtimeErrors).toEqual([]);

        window.removeEventListener('error', onWindowError);
        unlisten();
        fixture.destroy();
    });
});
