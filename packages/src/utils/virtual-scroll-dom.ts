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
     * Synchronously write vertical scroll offset (`container.scrollTop = next` or `window.scrollTo`),
     * returning the resulting browser-clamped live `scrollTop`.
     */
    setScrollTop(nextScrollTop: number): number;
    /** Visible height of the scroll viewport (`container.clientHeight` or `window.innerHeight`). */
    getViewportHeight(): number;
    /** Top edge of the scroll viewport's inner clip box in client coordinates (`0` for `Window`). */
    getViewportTop(): number;
    /** Maximum vertical scroll offset currently permitted by the scroll host. */
    getMaxScrollTop(): number;
    /** Detect whether a primary-button pointer event landed on the host's native scrollbar gutter. */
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

const isIndependentBodyScroller = (body: HTMLElement, doc: Document, win: Window | null): boolean => {
    if (!win) {
        return false;
    }
    const htmlOverflowY = win.getComputedStyle(doc.documentElement).overflowY;
    const bodyOverflowY = win.getComputedStyle(body).overflowY;
    return (htmlOverflowY === 'hidden' || htmlOverflowY === 'clip') && isOverflowScrollableValue(bodyOverflowY);
};

/**
 * Create a unified scroll host adapter abstracting dedicated `HTMLElement` scroll containers
 * (e.g., `.thy-layout-content`) and page-level `Window` scrolling (`window.scrollY` / `window.scrollTo`).
 */
export const createVirtualScrollHost = (scrollContainer?: HTMLElement | null, win?: Window | null): VirtualScrollHost => {
    const resolvedWin = scrollContainer?.ownerDocument?.defaultView ?? win ?? (typeof window !== 'undefined' ? window : null);
    const doc = scrollContainer?.ownerDocument ?? resolvedWin?.document ?? (typeof document !== 'undefined' ? document : null);

    const isBodyDelegatingToWindow = !!doc && scrollContainer === doc.body && !isIndependentBodyScroller(doc.body, doc, resolvedWin);

    const isWindow = !scrollContainer || (!!doc && scrollContainer === doc.documentElement) || isBodyDelegatingToWindow;

    const container = isWindow ? null : scrollContainer!;

    const getScrollTop = (): number => {
        if (isWindow) {
            if (!resolvedWin) {
                return 0;
            }
            const y = resolvedWin.scrollY ?? resolvedWin.pageYOffset ?? doc?.documentElement?.scrollTop ?? 0;
            return Number.isFinite(y) ? y : 0;
        }
        return Number.isFinite(container!.scrollTop) ? container!.scrollTop : 0;
    };

    const getViewportHeight = (): number => {
        if (isWindow) {
            const h = resolvedWin?.innerHeight || doc?.documentElement?.clientHeight || 0;
            return Number.isFinite(h) && h > 0 ? h : 0;
        }
        const h = container!.clientHeight || container!.getBoundingClientRect().height || 0;
        return Number.isFinite(h) && h > 0 ? h : 0;
    };

    const getViewportTop = (): number => {
        if (isWindow) {
            return 0;
        }
        const rectTop = container!.getBoundingClientRect().top;
        const borderTop = container!.clientTop || 0;
        return (Number.isFinite(rectTop) ? rectTop : 0) + borderTop;
    };

    const setScrollTop = (nextScrollTop: number): number => {
        const clamped = Math.max(0, Number.isFinite(nextScrollTop) ? nextScrollTop : 0);
        if (isWindow) {
            if (resolvedWin) {
                const currentX = resolvedWin.scrollX ?? resolvedWin.pageXOffset ?? 0;
                resolvedWin.scrollTo(currentX, clamped);
            }
            return getScrollTop();
        }
        container!.scrollTop = clamped;
        return getScrollTop();
    };

    const getMaxScrollTop = (): number => {
        if (isWindow) {
            const scrollEl = (doc?.scrollingElement as HTMLElement | null) ?? doc?.documentElement;
            const scrollHeight = scrollEl?.scrollHeight ?? 0;
            return Math.max(0, scrollHeight - getViewportHeight());
        }
        const clientHeight = container!.clientHeight || getViewportHeight();
        return Math.max(0, container!.scrollHeight - clientHeight);
    };

    const isPointOnScrollbar = (event: MouseEvent): boolean => {
        if (!event || event.button !== 0) {
            return false;
        }

        if (isWindow) {
            const target = event.target as Node | null;
            if (target && target !== doc && target !== doc?.documentElement && target !== doc?.body) {
                return false;
            }
            const clientWidth = doc?.documentElement?.clientWidth ?? 0;
            const innerWidth = resolvedWin?.innerWidth ?? 0;
            const clientHeight = doc?.documentElement?.clientHeight ?? 0;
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

        if (!container || event.target !== container) {
            return false;
        }

        const rect = container.getBoundingClientRect();
        const style = resolvedWin ? resolvedWin.getComputedStyle(container) : null;
        const borderRight = parseCssPixels(style?.borderRightWidth);
        const borderBottom = parseCssPixels(style?.borderBottomWidth);

        const innerLeft = rect.left + (container.clientLeft || 0);
        const innerTop = rect.top + (container.clientTop || 0);
        const innerRightEdge = rect.right - borderRight;
        const innerBottomEdge = rect.bottom - borderBottom;
        const clientWidth = container.clientWidth;
        const clientHeight = container.clientHeight;

        const hasVerticalGutter = clientWidth > 0 && innerRightEdge - (innerLeft + clientWidth) > 0.5;
        const onVertical =
            hasVerticalGutter &&
            event.clientX >= innerLeft + clientWidth &&
            event.clientX <= innerRightEdge &&
            event.clientY >= innerTop &&
            event.clientY <= innerBottomEdge;

        const hasHorizontalGutter = clientHeight > 0 && innerBottomEdge - (innerTop + clientHeight) > 0.5;
        const onHorizontal =
            hasHorizontalGutter &&
            event.clientY >= innerTop + clientHeight &&
            event.clientY <= innerBottomEdge &&
            event.clientX >= innerLeft &&
            event.clientX <= innerRightEdge;

        return onVertical || onHorizontal;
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

    const anchorStyleElement = isWindow ? ((doc?.scrollingElement as HTMLElement | null) ?? doc?.documentElement ?? null) : container;

    return {
        isWindow,
        eventTarget: isWindow ? resolvedWin : container,
        anchorStyleElement,
        getScrollTop,
        setScrollTop,
        getViewportHeight,
        getViewportTop,
        getMaxScrollTop,
        isPointOnScrollbar,
        measureBlockRectFromViewport
    };
};
