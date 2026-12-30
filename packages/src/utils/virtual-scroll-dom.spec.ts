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
        it('should accurately read/write scrollTop, viewport bounds with borders, maxScrollTop, and LTR/RTL scrollbar hit-testing', () => {
            const styleEl = document.createElement('style');
            styleEl.textContent = `
                .vs-test-scroller::-webkit-scrollbar { width: 15px; height: 15px; }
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
            expect(host.getViewportTop()).toBe(64);
            expect(host.getViewportHeight()).toBe(container.clientHeight);
            expect(host.getMaxScrollTop()).toBe(container.scrollHeight - container.clientHeight);

            const initialRect = host.measureBlockRectFromViewport(1, 'k1', targetBlock);
            expect(initialRect).toEqual({
                key: 'k1',
                index: 1,
                offsetTopFromViewport: 110,
                offsetBottomFromViewport: 160
            });

            expect(host.setScrollTop(350)).toBe(350);
            expect(host.getScrollTop()).toBe(350);
            expect(host.setScrollTop(-40)).toBe(0);
            const maxScroll = host.getMaxScrollTop();
            expect(host.setScrollTop(99999)).toBe(maxScroll);

            // LTR scrollbar hit-testing (right gutter)
            const rightGutterX = 24 + container.clientWidth + 4;
            const onRightScrollbarEvent = new MouseEvent('mousedown', {
                button: 0,
                clientX: rightGutterX,
                clientY: 120
            });
            Object.defineProperty(onRightScrollbarEvent, 'target', { value: container });
            expect(host.isPointOnScrollbar(onRightScrollbarEvent)).toBeTrue();

            // Right-click on scrollbar -> false
            const rightClickEvent = new MouseEvent('mousedown', {
                button: 2,
                clientX: rightGutterX,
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

            // RTL scrollbar hit-testing: vertical scrollbar moves to left [left + 4px border, left + clientLeft (19px)]
            container.style.direction = 'rtl';
            expect(container.clientLeft).toBeGreaterThan(4);
            const onLeftRtlScrollbarEvent = new MouseEvent('mousedown', {
                button: 0,
                clientX: 20 + 7, // 7px from container left edge -> inside [24, 39] left scrollbar gutter
                clientY: 120
            });
            Object.defineProperty(onLeftRtlScrollbarEvent, 'target', { value: container });
            expect(host.isPointOnScrollbar(onLeftRtlScrollbarEvent)).toBeTrue();

            // Left border click (outside left scrollbar gutter, 2px from container left edge) -> false
            const onLeftBorderEvent = new MouseEvent('mousedown', {
                button: 0,
                clientX: 20 + 2,
                clientY: 120
            });
            Object.defineProperty(onLeftBorderEvent, 'target', { value: container });
            expect(host.isPointOnScrollbar(onLeftBorderEvent)).toBeFalse();

            // Container WITHOUT scrollbar (overflow: hidden): clicking its right border must NOT count as scrollbar
            container.style.direction = 'ltr';
            container.style.overflowY = 'hidden';
            const borderClickEvent = new MouseEvent('mousedown', {
                button: 0,
                clientX: 318,
                clientY: 120
            });
            Object.defineProperty(borderClickEvent, 'target', { value: container });
            expect(host.isPointOnScrollbar(borderClickEvent)).toBeFalse();
        });

        it('should bypass CSS scroll-behavior: smooth and read back updated scrollTop synchronously on container', () => {
            const container = document.createElement('div');
            Object.assign(container.style, {
                width: '300px',
                height: '200px',
                overflowY: 'auto',
                scrollBehavior: 'smooth'
            });
            const content = document.createElement('div');
            content.style.height = '1500px';
            container.appendChild(content);
            sandbox.appendChild(container);

            const host = createVirtualScrollHost(container);
            host.setScrollTop(0);
            container.scrollLeft = 0;
            expect(host.setScrollTop(300)).toBe(300);
            expect(container.scrollTop).toBe(300);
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

        it('should read/write window.scrollY synchronously even under scroll-behavior: smooth and preserve horizontal offset', () => {
            const iframeWin = iframe.contentWindow!;
            const iframeDoc = iframe.contentDocument!;
            iframeDoc.open();
            iframeDoc.write(`<!DOCTYPE html>
                <html>
                <head>
                    <style>
                        html { margin: 0; padding: 0; scroll-behavior: smooth; }
                        body { margin: 0; padding: 0; }
                        ::-webkit-scrollbar { width: 14px; height: 14px; }
                    </style>
                </head>
                <body>
                    <div id="page-header" style="height: 135.4px;"></div>
                    <div id="editable" data-slate-editor="true" style="border-top: 2px solid #ccc; padding-top: 28px; width: 1200px;">
                        <div style="height: 1500px;"></div>
                    </div>
                </body>
                </html>`);
            iframeDoc.close();

            const editableEl = iframeDoc.getElementById('editable') as HTMLElement;

            const windowHost = createVirtualScrollHost(null, iframeWin);
            const docElHost = createVirtualScrollHost(iframeDoc.documentElement, iframeWin);
            const bodyHost = createVirtualScrollHost(iframeDoc.body, iframeWin);
            expect(windowHost.isWindow).toBeTrue();
            expect(docElHost.isWindow).toBeTrue();
            expect(bodyHost.isWindow).toBeTrue();
            expect(windowHost.getViewportTop()).toBe(0);

            // With 1200px width inside 400px iframe and 14px horizontal scrollbar, visible clientHeight is 250 - 14 = 236
            expect(windowHost.getViewportHeight()).toBe(iframeDoc.documentElement.clientHeight);
            expect(windowHost.getViewportHeight()).toBe(236);

            // Scroll horizontally first and verify setScrollTop preserves scrollX AND jumps synchronously despite scroll-behavior: smooth
            iframeWin.scrollTo({ left: 120, top: 0, behavior: 'instant' as ScrollBehavior });
            expect(windowHost.setScrollTop(300)).toBe(300);
            expect(iframeWin.scrollY).toBe(300);
            expect(iframeWin.scrollX).toBe(120);

            // Verify getMaxScrollTop exactly matches browser's clamped max scrollY when horizontal scrollbar is present
            const expectedMaxScroll = windowHost.getMaxScrollTop();
            expect(windowHost.setScrollTop(99999)).toBe(expectedMaxScroll);
            expect(iframeWin.scrollY).toBe(expectedMaxScroll);

            // Verify calcBusinessTop invariance before & after .virtual-top-height and across window scroll
            windowHost.setScrollTop(0);
            const editor = withAngular(createEditor());
            EDITOR_TO_WINDOW.set(editor, iframeWin);
            EDITOR_TO_ELEMENT.set(editor, editableEl);
            NODE_TO_ELEMENT.set(editor, editableEl);
            EDITOR_TO_VIRTUAL_SCROLL_CONFIG.set(editor, {
                enabled: true,
                scrollTop: 0,
                scrollContainer: null
            });

            expect(getViewportHeight(editor)).toBe(236);
            expect(calcBusinessTop(editor)).toBe(165.4);

            const virtualTopEl = iframeDoc.createElement('div');
            virtualTopEl.className = VIRTUAL_TOP_HEIGHT_CLASS_NAME;
            editableEl.prepend(virtualTopEl);
            expect(calcBusinessTop(editor)).toBe(165.4);

            const host = resolveVirtualScrollHost(editor);
            expect(host.setScrollTop(420)).toBe(420);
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

        it('should select body when html is overflow:auto and body has constrained height:250px; overflow-y:auto', () => {
            const iframeWin = iframe.contentWindow!;
            const iframeDoc = iframe.contentDocument!;
            iframeDoc.open();
            iframeDoc.write(`<!DOCTYPE html>
                <html>
                <head>
                    <style>
                        html { margin: 0; overflow: auto; }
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

        it('should delegate to window when html is overflow:hidden and body has unconstrained auto height with overflow-y:auto', () => {
            const iframeWin = iframe.contentWindow!;
            const iframeDoc = iframe.contentDocument!;
            iframeDoc.open();
            iframeDoc.write(`<!DOCTYPE html>
                <html>
                <head>
                    <style>
                        html { margin: 0; overflow: hidden; }
                        body { margin: 0; overflow-y: auto; }
                    </style>
                </head>
                <body>
                    <div style="height: 1500px;"></div>
                </body>
                </html>`);
            iframeDoc.close();

            const bodyHost = createVirtualScrollHost(iframeDoc.body, iframeWin);
            expect(bodyHost.isWindow).toBeTrue();
            expect(bodyHost.eventTarget).toBe(iframeWin);
            expect(bodyHost.setScrollTop(300)).toBe(300);
            expect(iframeWin.scrollY).toBe(300);
        });

        it('should select body when html is overflow:hidden and body has constrained height:250px; overflow-y:auto', () => {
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
