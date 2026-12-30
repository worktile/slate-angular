import { getBlockCardByNativeElement } from '../components/block-card/block-card';
import { roundTo } from './number';
import { RenderedBlockRect } from './virtual-scroll-math';

export interface VirtualScrollHost {
    /** True when scrolling the page window/document rather than a dedicated HTMLElement container. */
    readonly isWindow: boolean;
    /** Target on which `scroll` events fire (`HTMLElement` or `Window`). */
    readonly eventTarget: HTMLElement | Window | null;
    /** Element on which `overflow-anchor: none` can be toggled (`scrollContainer` or `document.documentElement`). */
    readonly anchorStyleElement: HTMLElement | null;
    /** Read live vertical scroll offset in CSS pixels (`container.scrollTop` or `window.scrollY`). */
    getScrollTop(): number;
    /**
     * Synchronously write vertical scroll offset bypassing CSS `scroll-behavior: smooth`,
     * returning the resulting browser-clamped live `scrollTop`.
     */
    setScrollTop(nextScrollTop: number): number;
    /** Visible height of the scroll viewport excluding horizontal scrollbar (`clientHeight`). */
    getViewportHeight(): number;
    /** Top edge of the scroll viewport's inner clip box in client coordinates (`0` for `Window`). */
    getViewportTop(): number;
    /** Maximum vertical scroll offset currently permitted by the scroll host. */
    getMaxScrollTop(): number;
    /** Detect whether a primary-button pointer event landed on the host's native scrollbar gutter (LTR & RTL). */
    isPointOnScrollbar(event: MouseEvent): boolean;
    /** Measure a mounted block's vertical bounds relative to the scroll viewport's top edge. */
    measureBlockRectFromViewport(index: number, key: string, nativeElement: HTMLElement | null | undefined): RenderedBlockRect | null;
}

export const parseCssPixels = (value: string | null | undefined): number => {
    const parsed = Number.parseFloat(value ?? '');
    return Number.isFinite(parsed) ? parsed : 0;
};

export const resolveBlockMeasureTarget = (nativeElement: HTMLElement | null | undefined): HTMLElement | null => {
    if (!nativeElement) {
        return null;
    }
    return getBlockCardByNativeElement(nativeElement) || nativeElement;
};

/**
 * Measure a block element's vertical slot height in CSS pixels with sub-pixel accuracy (`0.01px`).
 *
 * - Prefers the outer `.slate-block-card` wrapper when present.
 * - Returns `null` when the target element is missing or disconnected from the DOM so callers
 *   never cache `0` or `NaN` from detached nodes.
 * - Avoids `Math.ceil(rect.height)` so fractional line heights do not accumulate hundreds of
 *   pixels of upward spacer drift across large documents.
 */
export const measureElementLayoutHeight = (nativeElement: HTMLElement | null | undefined, win?: Window | null): number | null => {
    const target = resolveBlockMeasureTarget(nativeElement);
    if (!target || !target.isConnected) {
        return null;
    }

    const rectHeight = target.getBoundingClientRect().height;
    if (!Number.isFinite(rectHeight)) {
        return null;
    }

    const view = target.ownerDocument?.defaultView ?? win ?? (typeof window !== 'undefined' ? window : null);
    const computedStyle = view ? view.getComputedStyle(target) : null;
    const marginTop = parseCssPixels(computedStyle?.marginTop);
    const marginBottom = parseCssPixels(computedStyle?.marginBottom);

    return Math.max(0, roundTo(rectHeight + marginTop + marginBottom, 2));
};

const isOverflowScrollableValue = (value: string | null | undefined): boolean => {
    return value === 'auto' || value === 'scroll' || value === 'overlay';
};

/**
 * Per CSS Overflow 3 §3.3, `body` overflow propagates to the root viewport when `documentElement`
 * has `overflow-x: visible` and `overflow-y: visible` (or in quirks mode where `scrollingElement === body`).
 */
const isBodyOverflowPropagatedToViewport = (doc: Document, win: Window | null): boolean => {
    if (!win) {
        return true;
    }
    if (doc.compatMode === 'BackCompat' || doc.scrollingElement === doc.body) {
        return true;
    }
    const htmlStyle = win.getComputedStyle(doc.documentElement);
    return htmlStyle.overflowX === 'visible' && htmlStyle.overflowY === 'visible';
};

/**
 * Determine whether `document.body` acts as its own independent scrollable element rather than
 * delegating vertical scrolling to `window`.
 */
const isIndependentBodyScroller = (body: HTMLElement, doc: Document, win: Window | null): boolean => {
    if (!win || isBodyOverflowPropagatedToViewport(doc, win)) {
        return false;
    }
    const bodyStyle = win.getComputedStyle(body);
    if (!isOverflowScrollableValue(bodyStyle.overflowY)) {
        return false;
    }
    const bodyScrollRange = body.scrollHeight - body.clientHeight;
    if (bodyScrollRange > 1) {
        return true;
    }
    const rootEl = doc.documentElement;
    const rootClientHeight = rootEl.clientHeight || win.innerHeight || 0;
    const rootScrollRange = rootEl.scrollHeight - rootClientHeight;
    if (rootScrollRange > 1) {
        // Body expanded with content (auto height) while root holds the scrollable overflow.
        return false;
    }
    return true;
};

/**
 * Create a unified scroll host adapter abstracting dedicated `HTMLElement` scroll containers
 * (e.g., `.thy-layout-content`) and page-level `Window` scrolling (`window.scrollY` / `window.scrollTo`).
 */
export const createVirtualScrollHost = (scrollContainer?: HTMLElement | null, win?: Window | null): VirtualScrollHost => {
    const resolvedWin = scrollContainer?.ownerDocument?.defaultView ?? win ?? (typeof window !== 'undefined' ? window : null);
    const doc = scrollContainer?.ownerDocument ?? resolvedWin?.document ?? (typeof document !== 'undefined' ? document : null);

    const resolveIsWindow = (): boolean => {
        if (!scrollContainer) {
            return true;
        }
        if (doc && scrollContainer === doc.documentElement) {
            return true;
        }
        if (doc && scrollContainer === doc.body) {
            return !isIndependentBodyScroller(doc.body, doc, resolvedWin);
        }
        return false;
    };

    const getWindowViewportHeight = (): number => {
        if (doc) {
            const clientH = doc.compatMode === 'BackCompat' ? doc.body?.clientHeight : doc.documentElement?.clientHeight;
            if (typeof clientH === 'number' && clientH > 0) {
                return clientH;
            }
        }
        const innerH = resolvedWin?.innerHeight ?? 0;
        return Number.isFinite(innerH) && innerH > 0 ? innerH : 0;
    };

    const getScrollTop = (): number => {
        if (resolveIsWindow()) {
            if (!resolvedWin) {
                return 0;
            }
            const y = resolvedWin.scrollY ?? resolvedWin.pageYOffset ?? doc?.documentElement?.scrollTop ?? 0;
            return Number.isFinite(y) ? y : 0;
        }
        return Number.isFinite(scrollContainer!.scrollTop) ? scrollContainer!.scrollTop : 0;
    };

    const getViewportHeight = (): number => {
        if (resolveIsWindow()) {
            return getWindowViewportHeight();
        }
        const h = scrollContainer!.clientHeight || scrollContainer!.getBoundingClientRect().height || 0;
        return Number.isFinite(h) && h > 0 ? h : 0;
    };

    const getViewportTop = (): number => {
        if (resolveIsWindow()) {
            return 0;
        }
        const rectTop = scrollContainer!.getBoundingClientRect().top;
        const borderTop = scrollContainer!.clientTop || 0;
        return (Number.isFinite(rectTop) ? rectTop : 0) + borderTop;
    };

    const setScrollTop = (nextScrollTop: number): number => {
        const clamped = Math.max(0, Number.isFinite(nextScrollTop) ? nextScrollTop : 0);
        if (resolveIsWindow()) {
            if (resolvedWin) {
                const currentX = resolvedWin.scrollX ?? resolvedWin.pageXOffset ?? 0;
                if (typeof resolvedWin.scrollTo === 'function') {
                    resolvedWin.scrollTo({
                        left: currentX,
                        top: clamped,
                        behavior: 'instant' as ScrollBehavior
                    });
                }
            }
            return getScrollTop();
        }

        const container = scrollContainer!;
        if (typeof container.scrollTo === 'function') {
            container.scrollTo({
                left: container.scrollLeft,
                top: clamped,
                behavior: 'instant' as ScrollBehavior
            });
        } else {
            container.scrollTop = clamped;
        }
        return getScrollTop();
    };

    const getMaxScrollTop = (): number => {
        if (resolveIsWindow()) {
            const scrollEl = (doc?.scrollingElement as HTMLElement | null) ?? doc?.documentElement;
            const scrollHeight = scrollEl?.scrollHeight ?? 0;
            return Math.max(0, scrollHeight - getWindowViewportHeight());
        }
        const container = scrollContainer!;
        const clientHeight = container.clientHeight || getViewportHeight();
        return Math.max(0, container.scrollHeight - clientHeight);
    };

    const isPointOnScrollbar = (event: MouseEvent): boolean => {
        if (!event || event.button !== 0) {
            return false;
        }

        if (resolveIsWindow()) {
            const target = event.target as Node | null;
            if (target && target !== doc && target !== doc?.documentElement && target !== doc?.body) {
                return false;
            }
            const clientWidth = doc?.documentElement?.clientWidth ?? 0;
            const innerWidth = resolvedWin?.innerWidth ?? 0;
            const clientHeight = getWindowViewportHeight();
            const innerHeight = resolvedWin?.innerHeight ?? 0;

            const onVertical =
                clientWidth > 0 &&
                innerWidth - clientWidth > 0.5 &&
                event.clientX >= clientWidth &&
                event.clientX <= innerWidth &&
                event.clientY >= 0 &&
                event.clientY <= innerHeight;

            const onHorizontal =
                clientHeight > 0 &&
                innerHeight - clientHeight > 0.5 &&
                event.clientY >= clientHeight &&
                event.clientY <= innerHeight &&
                event.clientX >= 0 &&
                event.clientX <= innerWidth;

            return onVertical || onHorizontal;
        }

        const container = scrollContainer;
        if (!container || event.target !== container) {
            return false;
        }

        const rect = container.getBoundingClientRect();
        const style = resolvedWin ? resolvedWin.getComputedStyle(container) : null;
        const borderLeft = parseCssPixels(style?.borderLeftWidth);
        const borderRight = parseCssPixels(style?.borderRightWidth);
        const borderBottom = parseCssPixels(style?.borderBottomWidth);

        const clientLeft = container.clientLeft || 0;
        const innerLeft = rect.left + clientLeft;
        const innerTop = rect.top + (container.clientTop || 0);
        const innerLeftBorderEdge = rect.left + borderLeft;
        const innerRightEdge = rect.right - borderRight;
        const innerBottomEdge = rect.bottom - borderBottom;
        const clientWidth = container.clientWidth;
        const clientHeight = container.clientHeight;

        // In RTL (`direction: rtl`), browsers place the vertical scrollbar on the left, increasing `clientLeft` beyond `borderLeftWidth`.
        const hasLeftVerticalGutter = clientWidth > 0 && clientLeft - borderLeft > 0.5;
        const onLeftVertical =
            hasLeftVerticalGutter &&
            event.clientX >= innerLeftBorderEdge &&
            event.clientX <= innerLeft &&
            event.clientY >= innerTop &&
            event.clientY <= innerBottomEdge;

        const hasRightVerticalGutter = clientWidth > 0 && innerRightEdge - (innerLeft + clientWidth) > 0.5;
        const onRightVertical =
            hasRightVerticalGutter &&
            event.clientX >= innerLeft + clientWidth &&
            event.clientX <= innerRightEdge &&
            event.clientY >= innerTop &&
            event.clientY <= innerBottomEdge;

        const hasHorizontalGutter = clientHeight > 0 && innerBottomEdge - (innerTop + clientHeight) > 0.5;
        const onHorizontal =
            hasHorizontalGutter &&
            event.clientY >= innerTop + clientHeight &&
            event.clientY <= innerBottomEdge &&
            event.clientX >= innerLeftBorderEdge &&
            event.clientX <= innerRightEdge;

        return onLeftVertical || onRightVertical || onHorizontal;
    };

    const measureBlockRectFromViewport = (
        index: number,
        key: string,
        nativeElement: HTMLElement | null | undefined
    ): RenderedBlockRect | null => {
        const target = resolveBlockMeasureTarget(nativeElement);
        if (!target || !target.isConnected) {
            return null;
        }
        const rect = target.getBoundingClientRect();
        const viewportTop = getViewportTop();
        return {
            key,
            index,
            offsetTopFromViewport: rect.top - viewportTop,
            offsetBottomFromViewport: rect.bottom - viewportTop
        };
    };

    return {
        get isWindow() {
            return resolveIsWindow();
        },
        get eventTarget() {
            return resolveIsWindow() ? resolvedWin : scrollContainer!;
        },
        get anchorStyleElement() {
            return resolveIsWindow() ? ((doc?.scrollingElement as HTMLElement | null) ?? doc?.documentElement ?? null) : scrollContainer!;
        },
        getScrollTop,
        setScrollTop,
        getViewportHeight,
        getViewportTop,
        getMaxScrollTop,
        isPointOnScrollbar,
        measureBlockRectFromViewport
    };
};
