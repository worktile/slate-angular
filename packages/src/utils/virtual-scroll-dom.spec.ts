import { createEditor, Element } from 'slate';
import { EDITOR_TO_ELEMENT, EDITOR_TO_WINDOW, NODE_TO_ELEMENT } from 'slate-dom';
import { SlateBlockCard } from '../components/block-card/block-card';
import { withAngular } from '../plugins/with-angular';
import { ELEMENT_TO_COMPONENT } from './weak-maps';
import {
    calcBusinessTop,
    calcHeightByElement,
    EDITOR_TO_VIRTUAL_SCROLL_CONFIG,
    ELEMENT_KEY_TO_HEIGHTS,
    getCachedHeightByElement,
    getViewportHeight,
    resolveVirtualScrollHost,
    VIRTUAL_TOP_HEIGHT_CLASS_NAME
} from './virtual-scroll';
import { createVirtualScrollHost, measureElementLayoutHeight, parseCssPixels } from './virtual-scroll-dom';

describe('virtual-scroll-dom', () => {
    let sandbox: HTMLDivElement;

    beforeEach(() => {
        sandbox = document.createElement('div');
        document.body.appendChild(sandbox);
    });

    afterEach(() => {
        sandbox.remove();
    });

    describe('parseCssPixels & measureElementLayoutHeight', () => {
        it('should safely parse CSS pixel strings and guard against empty or invalid values', () => {
            expect(parseCssPixels('12.5px')).toBe(12.5);
            expect(parseCssPixels('-4px')).toBe(-4);
            expect(parseCssPixels('')).toBe(0);
            expect(parseCssPixels(null)).toBe(0);
            expect(parseCssPixels('auto')).toBe(0);
        });

        it('should preserve sub-pixel height accuracy without Math.ceil upward drift', () => {
            const block = document.createElement('div');
            block.style.height = '27.25px';
            block.style.marginTop = '4.5px';
            block.style.marginBottom = '8px';
            sandbox.appendChild(block);

            const measured = measureElementLayoutHeight(block);
            expect(measured).toBe(39.75);
        });

        it('should measure the outer .slate-block-card wrapper when an element is wrapped in a block card', () => {
            const inner = document.createElement('div');
            inner.style.height = '120px';

            const blockCard = new SlateBlockCard();
            blockCard.onInit();
            blockCard.initializeCenter([inner]);
            blockCard.nativeElement.style.paddingTop = '4px';
            blockCard.nativeElement.style.paddingBottom = '4px';
            blockCard.nativeElement.style.marginBottom = '8px';
            sandbox.classList.add('slate-editable-container');
            sandbox.appendChild(blockCard.nativeElement);

            const expectedOuterHeight = blockCard.nativeElement.getBoundingClientRect().height + 8;
            expect(measureElementLayoutHeight(inner)).toBe(expectedOuterHeight);
            expect(expectedOuterHeight).toBeGreaterThan(120);
        });

        it('should return null for detached elements and prevent calcHeightByElement from caching 0 or NaN', () => {
            const detached = document.createElement('div');
            detached.style.height = '80px';
            expect(measureElementLayoutHeight(detached)).toBeNull();

            const editor = withAngular(createEditor());
            const heights = new Map<string, number>();
            ELEMENT_KEY_TO_HEIGHTS.set(editor, heights);
            EDITOR_TO_VIRTUAL_SCROLL_CONFIG.set(editor, { enabled: true, scrollTop: 0 });

            const slateEl: Element = { type: 'paragraph', children: [{ text: 'detached' }] } as any;
            ELEMENT_TO_COMPONENT.set(slateEl, {
                nativeElement: detached,
                calcHeight: () => measureElementLayoutHeight(detached) ?? 0
            } as any);

            expect(calcHeightByElement(editor, slateEl)).toBeUndefined();
            expect(getCachedHeightByElement(editor, slateEl)).toBeNull();

            // Once mounted into live DOM, calcHeightByElement measures and caches accurately
            detached.style.marginBottom = '8px';
            sandbox.appendChild(detached);
            expect(calcHeightByElement(editor, slateEl)).toBe(88);
            expect(getCachedHeightByElement(editor, slateEl)).toBe(88);
        });

        it('should clamp negative net height (large negative margins) to 0', () => {
            const block = document.createElement('div');
            block.style.height = '10px';
            block.style.marginTop = '-25px';
            sandbox.appendChild(block);

            expect(measureElementLayoutHeight(block)).toBe(0);
        });
    });

    describe('createVirtualScrollHost (HTMLElement container mode)', () => {
        it('should accurately read/write scrollTop, viewport bounds with borders, maxScrollTop, and scrollbar hit-testing', () => {
            const styleEl = document.createElement('style');
            styleEl.textContent = `
                .vs-test-scroller::-webkit-scrollbar { width: 14px; height: 14px; }
                .vs-test-scroller::-webkit-scrollbar-thumb { background: #999; }
            `;
            sandbox.appendChild(styleEl);

            const container = document.createElement('div');
            container.className = 'vs-test-scroller';
            Object.assign(container.style, {
                position: 'fixed',
                top: '60px',
                left: '20px',
                width: '300px',
                height: '240px',
                boxSizing: 'border-box',
                border: '4px solid #000',
                overflowY: 'scroll'
            });

            const header = document.createElement('div');
            header.style.height = '110px';
            container.appendChild(header);

            const targetBlock = document.createElement('div');
            targetBlock.style.height = '50px';
            container.appendChild(targetBlock);

            const filler = document.createElement('div');
            filler.style.height = '1200px';
            container.appendChild(filler);

            sandbox.appendChild(container);

            const host = createVirtualScrollHost(container);
            expect(host.isWindow).toBeFalse();
            expect(host.eventTarget).toBe(container);
            expect(host.anchorStyleElement).toBe(container);
            // Top border is 4px, container fixed at top: 60px -> inner viewport top is 64px
            expect(host.getViewportTop()).toBe(64);
            expect(host.getViewportHeight()).toBe(container.clientHeight);
            expect(host.getMaxScrollTop()).toBe(container.scrollHeight - container.clientHeight);

            // Initial block rect relative to container's inner viewport top (64px)
            const initialRect = host.measureBlockRectFromViewport(1, 'k1', targetBlock);
            expect(initialRect).toEqual({
                key: 'k1',
                index: 1,
                offsetTopFromViewport: 110,
                offsetBottomFromViewport: 160
            });

            // Scroll read/write & clamping
            expect(host.setScrollTop(350)).toBe(350);
            expect(host.getScrollTop()).toBe(350);
            expect(host.setScrollTop(-40)).toBe(0);
            const maxScroll = host.getMaxScrollTop();
            expect(host.setScrollTop(99999)).toBe(maxScroll);

            // Scrollbar hit-testing:
            // Inner content X spans [24, 24 + container.clientWidth), vertical scrollbar gutter spans [24 + clientWidth, 316]
            const gutterX = 24 + container.clientWidth + 4;
            const onScrollbarEvent = new MouseEvent('mousedown', {
                button: 0,
                clientX: gutterX,
                clientY: 120
            });
            Object.defineProperty(onScrollbarEvent, 'target', { value: container });
            expect(host.isPointOnScrollbar(onScrollbarEvent)).toBeTrue();

            // Right-click on scrollbar -> false
            const rightClickEvent = new MouseEvent('mousedown', {
                button: 2,
                clientX: gutterX,
                clientY: 120
            });
            Object.defineProperty(rightClickEvent, 'target', { value: container });
            expect(host.isPointOnScrollbar(rightClickEvent)).toBeFalse();

            // Click inside content area -> false
            const contentClickEvent = new MouseEvent('mousedown', {
                button: 0,
                clientX: 100,
                clientY: 120
            });
            Object.defineProperty(contentClickEvent, 'target', { value: targetBlock });
            expect(host.isPointOnScrollbar(contentClickEvent)).toBeFalse();

            // Container WITHOUT scrollbar (overflow: hidden): clicking its right border must NOT count as scrollbar
            container.style.overflowY = 'hidden';
            const borderClickEvent = new MouseEvent('mousedown', {
                button: 0,
                clientX: 318, // inside 4px right border [316, 320]
                clientY: 120
            });
            Object.defineProperty(borderClickEvent, 'target', { value: container });
            expect(host.isPointOnScrollbar(borderClickEvent)).toBeFalse();
        });
    });

    describe('createVirtualScrollHost & calcBusinessTop (Window page-scroll mode via real iframe)', () => {
        let iframe: HTMLIFrameElement;

        beforeEach(() => {
            iframe = document.createElement('iframe');
            Object.assign(iframe.style, {
                width: '400px',
                height: '250px',
                border: '0'
            });
            sandbox.appendChild(iframe);
        });

        it('should read/write window.scrollY and compute invariant calcBusinessTop even when config.scrollTop is stale', () => {
            const iframeWin = iframe.contentWindow!;
            const iframeDoc = iframe.contentDocument!;
            iframeDoc.open();
            iframeDoc.write(`<!DOCTYPE html>
                <html>
                <head>
                    <style>
                        html, body { margin: 0; padding: 0; }
                        ::-webkit-scrollbar { width: 14px; height: 14px; }
                    </style>
                </head>
                <body>
                    <div id="page-header" style="height: 135.4px;"></div>
                    <div id="editable" data-slate-editor="true" style="border-top: 2px solid #ccc; padding-top: 28px;">
                        <div style="height: 2000px;"></div>
                    </div>
                </body>
                </html>`);
            iframeDoc.close();

            const editableEl = iframeDoc.getElementById('editable') as HTMLElement;

            // Both omitted scrollContainer, documentElement, and non-independent body resolve to Window mode
            const windowHost = createVirtualScrollHost(null, iframeWin);
            const docElHost = createVirtualScrollHost(iframeDoc.documentElement, iframeWin);
            const bodyHost = createVirtualScrollHost(iframeDoc.body, iframeWin);
            expect(windowHost.isWindow).toBeTrue();
            expect(docElHost.isWindow).toBeTrue();
            expect(bodyHost.isWindow).toBeTrue();
            expect(windowHost.getViewportTop()).toBe(0);
            expect(windowHost.getViewportHeight()).toBe(250);

            const editor = withAngular(createEditor());
            EDITOR_TO_WINDOW.set(editor, iframeWin);
            EDITOR_TO_ELEMENT.set(editor, editableEl);
            NODE_TO_ELEMENT.set(editor, editableEl);
            EDITOR_TO_VIRTUAL_SCROLL_CONFIG.set(editor, {
                enabled: true,
                scrollTop: 0,
                scrollContainer: null
            });

            expect(getViewportHeight(editor)).toBe(250);
            // Before .virtual-top-height exists: 135.4 (header) + 2 (border-top) + 28 (padding-top) = 165.4
            expect(calcBusinessTop(editor)).toBe(165.4);

            const virtualTopEl = iframeDoc.createElement('div');
            virtualTopEl.className = VIRTUAL_TOP_HEIGHT_CLASS_NAME;
            editableEl.prepend(virtualTopEl);
            expect(calcBusinessTop(editor)).toBe(165.4);

            // Scroll the window directly while leaving virtualScrollConfig.scrollTop stale at 0:
            // calcBusinessTop must still compute the exact invariant 165.4px!
            const host = resolveVirtualScrollHost(editor);
            expect(host.setScrollTop(420)).toBe(420);
            expect(iframeWin.scrollY).toBe(420);
            expect(calcBusinessTop(editor)).toBe(165.4);

            // Window scrollbar gutter hit-testing
            const docClientWidth = iframeDoc.documentElement.clientWidth;
            const winScrollbarClick = new MouseEvent('mousedown', {
                button: 0,
                clientX: docClientWidth + 4,
                clientY: 100
            });
            Object.defineProperty(winScrollbarClick, 'target', { value: iframeDoc.documentElement });
            expect(windowHost.isPointOnScrollbar(winScrollbarClick)).toBeTrue();

            const childAtEdgeClick = new MouseEvent('mousedown', {
                button: 0,
                clientX: docClientWidth,
                clientY: 100
            });
            Object.defineProperty(childAtEdgeClick, 'target', { value: editableEl });
            expect(windowHost.isPointOnScrollbar(childAtEdgeClick)).toBeFalse();
        });

        it('should treat document.body as a dedicated HTMLElement scroller when html is overflow:hidden and body is overflow-y:auto', () => {
            const iframeWin = iframe.contentWindow!;
            const iframeDoc = iframe.contentDocument!;
            iframeDoc.open();
            iframeDoc.write(`<!DOCTYPE html>
                <html>
                <head>
                    <style>
                        html { margin: 0; height: 250px; overflow: hidden; }
                        body { margin: 0; height: 250px; overflow-y: auto; }
                    </style>
                </head>
                <body>
                    <div style="height: 1500px;"></div>
                </body>
                </html>`);
            iframeDoc.close();

            const bodyHost = createVirtualScrollHost(iframeDoc.body, iframeWin);
            expect(bodyHost.isWindow).toBeFalse();
            expect(bodyHost.eventTarget).toBe(iframeDoc.body);
            expect(bodyHost.setScrollTop(300)).toBe(300);
            expect(iframeDoc.body.scrollTop).toBe(300);
        });
    });
});
