import { Element } from 'slate';
import { EDITOR_TO_ELEMENT } from 'slate-dom';
import { AngularEditor } from '../plugins/angular-editor';
import { SLATE_DEBUG_KEY, SLATE_DEBUG_KEY_SCROLL_TOP, SLATE_DEBUG_KEY_UPDATE } from './environment';
import { ELEMENT_TO_COMPONENT } from './weak-maps';
import { BaseElementComponent } from '../view/base';
import { BaseElementFlavour } from '../view/flavour/element';
import { VirtualScrollDebugOverlay } from '../components/editable/debug';
import { getBlockCardByNativeElement } from '../components/block-card/block-card';
import { roundTo } from './number';
import { SlateVirtualScrollConfig } from '../types/editable';
import { createVirtualScrollHost, parseCssPixels, resolveBlockMeasureTarget, VirtualScrollHost } from './virtual-scroll-dom';
import { buildVirtualHeights } from './virtual-scroll-math';

export * from './virtual-scroll-math';
export * from './virtual-scroll-dom';

export const VIRTUAL_TOP_HEIGHT_CLASS_NAME = 'virtual-top-height';

export const VIRTUAL_BOTTOM_HEIGHT_CLASS_NAME = 'virtual-bottom-height';

export const VIRTUAL_CENTER_OUTLET_CLASS_NAME = 'virtual-center-outlet';

export const isDebug = localStorage.getItem(SLATE_DEBUG_KEY) === 'true';
export const isDebugScrollTop = localStorage.getItem(SLATE_DEBUG_KEY_SCROLL_TOP) === 'true';
export const isDebugUpdate = localStorage.getItem(SLATE_DEBUG_KEY_UPDATE) === 'true';

export const ELEMENT_KEY_TO_HEIGHTS = new WeakMap<AngularEditor, Map<string, number>>();

export const EDITOR_TO_BUSINESS_TOP = new WeakMap<AngularEditor, number>();

export const EDITOR_TO_VIRTUAL_SCROLL_CONFIG = new WeakMap<AngularEditor, SlateVirtualScrollConfig>();

export const EDITOR_TO_VIEWPORT_HEIGHT = new WeakMap<AngularEditor, number>();

export const EDITOR_TO_ROOT_NODE_WIDTH = new WeakMap<AngularEditor, number>();

export const EDITOR_TO_IS_FROM_SCROLL_TO = new WeakMap<AngularEditor, boolean>();

export const isValidNumber = (value: any) => {
    return typeof value === 'number' && !Number.isNaN(value);
};

export const debugLog = (type: 'log' | 'warn', ...args: any[]) => {
    const doc = document;
    VirtualScrollDebugOverlay.log(doc, type, ...args);
};

export const cacheHeightByElement = (editor: AngularEditor, element: Element, height: number) => {
    if (!AngularEditor.isEnabledVirtualScroll(editor)) {
        return;
    }
    if (!isValidNumber(height)) {
        console.error('cacheHeightByElement: height must be number', height);
        return;
    }
    const key = AngularEditor.findKey(editor, element);
    const heights = ELEMENT_KEY_TO_HEIGHTS.get(editor);
    heights!.set(key.id, height);
};

export const setMinHeightByElement = (editor: AngularEditor, element: Element, rootElementMarginBottom: number) => {
    if (!AngularEditor.isEnabledVirtualScroll(editor)) {
        return;
    }
    const realHeight = getCachedHeightByElement(editor, element);
    if (realHeight) {
        const nativeElement = AngularEditor.toDOMNode(editor, element);
        const blockCard = getBlockCardByNativeElement(nativeElement);
        if (blockCard) {
            const minHeight = realHeight - rootElementMarginBottom;
            blockCard.style.minHeight = minHeight + 'px';
        }
    }
};

export const clearMinHeightByElement = (editor: AngularEditor, element: Element) => {
    if (!AngularEditor.isEnabledVirtualScroll(editor)) {
        return;
    }
    const nativeElement = AngularEditor.toDOMNode(editor, element);
    const blockCard = getBlockCardByNativeElement(nativeElement);
    if (blockCard && blockCard.style.minHeight) {
        blockCard.style.minHeight = '';
        return true;
    } else {
        return false;
    }
};

export const resolveVirtualScrollHost = (editor: AngularEditor, configOverride?: SlateVirtualScrollConfig | null): VirtualScrollHost => {
    const config = configOverride ?? EDITOR_TO_VIRTUAL_SCROLL_CONFIG.get(editor);
    let win: Window | null = null;
    try {
        const editable = EDITOR_TO_ELEMENT.get(editor);
        win = (editable?.isConnected ? editable.ownerDocument?.defaultView : null) ?? AngularEditor.getWindow(editor);
    } catch {
        win = typeof window !== 'undefined' ? window : null;
    }
    return createVirtualScrollHost(config?.scrollContainer ?? null, win);
};

export const calcHeightByElement = (editor: AngularEditor, element: Element) => {
    const view = ELEMENT_TO_COMPONENT.get(element) as BaseElementComponent | BaseElementFlavour | undefined;
    if (!view) {
        return;
    }
    const target = resolveBlockMeasureTarget(view.nativeElement);
    if (!target || !target.isConnected) {
        return;
    }
    const height = view.calcHeight();
    if (!isValidNumber(height) || height < 0) {
        return;
    }
    cacheHeightByElement(editor, element, height);
    return height;
};

export const measureHeightByIndics = (
    editor: AngularEditor,
    indics: number[],
    source: 'need-remove-from-top' | 'need-add-from-top' | 'data-changed'
) => {
    let hasChanged = false;
    indics.forEach((index, i) => {
        const element = editor.children[index] as Element;
        const preHeight = getCachedHeightByElement(editor, element);
        const currentHeight = calcHeightByElement(editor, element);
        if (isValidNumber(currentHeight) && currentHeight !== preHeight) {
            hasChanged = true;
        }
        if (isDebug && isValidNumber(currentHeight)) {
            debugLog('log', `measureHeightByIndics（${source}）, index: `, index, 'preHeight: ', preHeight, 'height: ', currentHeight);
        }
    });
    return hasChanged;
};

export const getBusinessTop = (editor: AngularEditor) => {
    return EDITOR_TO_BUSINESS_TOP.get(editor) ?? 0;
};

export const getViewportHeight = (editor: AngularEditor) => {
    const cached = EDITOR_TO_VIEWPORT_HEIGHT.get(editor);
    if (typeof cached === 'number' && cached > 0) {
        return cached;
    }
    const host = resolveVirtualScrollHost(editor);
    const hostHeight = host.getViewportHeight();
    if (hostHeight > 0) {
        return hostHeight;
    }
    let win: Window | null = null;
    try {
        win = AngularEditor.getWindow(editor);
    } catch {
        win = typeof window !== 'undefined' ? window : null;
    }
    return win?.innerHeight || 0;
};

export const getScrollContainer = (editor: AngularEditor) => {
    const config = EDITOR_TO_VIRTUAL_SCROLL_CONFIG.get(editor);
    return config?.scrollContainer || document.body;
};

export const getCachedHeightByElement = (editor: AngularEditor, element: Element) => {
    const heights = ELEMENT_KEY_TO_HEIGHTS.get(editor);
    const key = AngularEditor.findKey(editor, element);
    const height = heights?.get(key.id);
    if (typeof height === 'number') {
        return height;
    }
    if (heights?.has(key.id)) {
        console.error('getBlockHeight: invalid height value', key.id, height);
    }
    return null;
};

export const buildHeightsAndAccumulatedHeights = (editor: AngularEditor, visibleStates: boolean[], targetKey?: string) => {
    const children = (editor.children || []) as Element[];
    const heightsMap = ELEMENT_KEY_TO_HEIGHTS.get(editor);
    let targetIndex = -1;
    let currentIndexKey = '';
    const snapshot = buildVirtualHeights({
        count: children.length,
        visibleStates,
        isFloating: index => {
            currentIndexKey = AngularEditor.findKey(editor, children[index]).id;
            if (targetKey && targetIndex === -1 && visibleStates[index] !== false && currentIndexKey === targetKey) {
                targetIndex = index;
            }
            return editor.isFloating(children[index]);
        },
        getCachedHeight: () => {
            const height = heightsMap?.get(currentIndexKey);
            if (typeof height === 'number') {
                return height;
            }
            if (heightsMap?.has(currentIndexKey)) {
                console.error('getBlockHeight: invalid height value', currentIndexKey, height);
            }
            return null;
        },
        getRoughHeight: index => {
            try {
                return editor.getRoughHeight(children[index]);
            } catch (error) {
                console.error('buildHeightsAndAccumulatedHeights: getRoughHeight error', error);
                return 0;
            }
        }
    });
    return {
        ...snapshot,
        targetIndex
    };
};

export const calculateAccumulatedTopHeight = (editor: AngularEditor, startIndex: number, visibleStates: boolean[]) => {
    const { accumulatedHeights } = buildHeightsAndAccumulatedHeights(editor, visibleStates);
    const virtualTopHeight = roundTo(accumulatedHeights[startIndex] ?? 0, 1);
    return virtualTopHeight;
};

export const calcBusinessTop = (editor: AngularEditor) => {
    let editable: HTMLElement | null = null;
    try {
        editable = AngularEditor.toDOMNode(editor, editor);
    } catch {
        return 0;
    }
    const virtualTopElement = editable.querySelector(`.${VIRTUAL_TOP_HEIGHT_CLASS_NAME}`) as HTMLElement | null;
    const anchorElement = virtualTopElement ?? editable;
    if (!anchorElement.isConnected) {
        return 0;
    }
    const host = resolveVirtualScrollHost(editor);
    let anchorBoundingTop = anchorElement.getBoundingClientRect().top;
    if (!virtualTopElement) {
        const view = editable.ownerDocument?.defaultView ?? (typeof window !== 'undefined' ? window : null);
        const paddingTop = parseCssPixels(view?.getComputedStyle(editable).paddingTop);
        anchorBoundingTop += (editable.clientTop || 0) + paddingTop;
    }
    const viewportTop = host.getViewportTop();
    const liveScrollTop = host.getScrollTop();
    const businessTop = roundTo(anchorBoundingTop - viewportTop + liveScrollTop, 1);
    if (virtualTopElement) {
        EDITOR_TO_BUSINESS_TOP.set(editor, businessTop);
    }
    if (isDebug && virtualTopElement) {
        debugLog('log', 'calcBusinessTop: ', businessTop);
        virtualTopElement.setAttribute('data-business-top', businessTop.toString());
    }
    return businessTop;
};

const SCROLL_TO_MAX_FRAMES = 90;
const SCROLL_TO_MOUNT_FRAMES = 3;
const SCROLL_TO_CONVERGE_EPSILON_PX = 0.5;
const SCROLL_TO_NO_PROGRESS_EPSILON_PX = 0.1;
const SCROLL_TO_STABLE_FRAME_TOLERANCE = 2;

interface ScrollToConvergenceState {
    finished: boolean;
    cancelFrame: (() => void) | null;
    unlisten: () => void;
}

const EDITOR_TO_SCROLL_TO_CONVERGENCE = new WeakMap<AngularEditor, ScrollToConvergenceState>();

const finishScrollToConvergence = (editor: AngularEditor, state: ScrollToConvergenceState) => {
    if (state.finished) {
        return;
    }
    state.finished = true;
    state.cancelFrame?.();
    state.cancelFrame = null;
    state.unlisten();
    if (EDITOR_TO_SCROLL_TO_CONVERGENCE.get(editor) === state) {
        EDITOR_TO_SCROLL_TO_CONVERGENCE.delete(editor);
        EDITOR_TO_IS_FROM_SCROLL_TO.set(editor, false);
    }
};

export const cancelScrollToElementConvergence = (editor: AngularEditor) => {
    const state = EDITOR_TO_SCROLL_TO_CONVERGENCE.get(editor);
    if (state) {
        finishScrollToConvergence(editor, state);
    }
};

const resolveScrollToTargetNode = (element: Element): HTMLElement | null => {
    const view = ELEMENT_TO_COMPONENT.get(element) as { nativeElement?: HTMLElement } | undefined;
    if (!view?.nativeElement || !view.nativeElement.isConnected) {
        return null;
    }
    const target = resolveBlockMeasureTarget(view.nativeElement);
    return target && target.isConnected ? target : null;
};

const resolveScrollConvergenceWindow = (editor: AngularEditor, host: VirtualScrollHost): Window | null => {
    try {
        const doc = host.anchorStyleElement?.ownerDocument ?? EDITOR_TO_ELEMENT.get(editor)?.ownerDocument;
        if (doc?.defaultView) {
            return doc.defaultView;
        }
    } catch {
        // fall through to editor window
    }
    try {
        const editorWin = AngularEditor.getWindow(editor);
        if (editorWin) {
            return editorWin;
        }
    } catch {
        // fall through to global window
    }
    return typeof window !== 'undefined' ? window : null;
};

const scheduleScrollConvergenceFrame = (win: Window | null, state: ScrollToConvergenceState, callback: () => void) => {
    if (state.finished) {
        return;
    }
    const run = () => {
        if (state.finished) {
            return;
        }
        state.cancelFrame = null;
        callback();
    };
    if (win && typeof win.requestAnimationFrame === 'function') {
        const frameId = win.requestAnimationFrame(run);
        state.cancelFrame = () => win.cancelAnimationFrame(frameId);
        return;
    }
    if (typeof requestAnimationFrame === 'function') {
        const frameId = requestAnimationFrame(run);
        state.cancelFrame = () => cancelAnimationFrame(frameId);
        return;
    }
    const timeoutId = setTimeout(run, 16) as unknown as number;
    state.cancelFrame = () => clearTimeout(timeoutId);
};

const getRoughTargetScrollTop = (editor: AngularEditor, element: Element) => {
    const anchorIndex = editor.children.indexOf(element);
    if (anchorIndex < 0) {
        return null;
    }
    const visibleStates = editor.getAllVisibleStates();
    if (visibleStates[anchorIndex] === false) {
        return null;
    }
    const { accumulatedHeights } = buildHeightsAndAccumulatedHeights(editor, visibleStates);
    const businessTop = getBusinessTop(editor) || calcBusinessTop(editor);
    return Math.max(0, (accumulatedHeights[anchorIndex] ?? 0) + businessTop);
};

export const scrollToElement = (editor: AngularEditor, element: Element, scrollTo: (scrollTop: number) => void) => {
    cancelScrollToElementConvergence(editor);
    const roughTargetScrollTop = getRoughTargetScrollTop(editor, element);
    if (roughTargetScrollTop === null) {
        return;
    }

    const host = resolveVirtualScrollHost(editor);
    const win = resolveScrollConvergenceWindow(editor, host);

    // Phase 1: rough jump using the current height ledger so the target block gets mounted.
    const beforeRoughScrollTop = host.getScrollTop();
    EDITOR_TO_IS_FROM_SCROLL_TO.set(editor, true);
    scrollTo(roughTargetScrollTop);

    // Infer the business top offset applied by the caller's `scrollTo` callback (e.g., a sticky toolbar offset).
    const afterRoughScrollTop = host.getScrollTop();
    const maxScrollTopAfterRough = host.getMaxScrollTop();
    const roughMovedScroll = Math.abs(afterRoughScrollTop - beforeRoughScrollTop) > SCROLL_TO_CONVERGE_EPSILON_PX;
    const atTopBound = afterRoughScrollTop <= SCROLL_TO_CONVERGE_EPSILON_PX;
    const atBottomBound =
        maxScrollTopAfterRough > SCROLL_TO_CONVERGE_EPSILON_PX &&
        afterRoughScrollTop >= maxScrollTopAfterRough - SCROLL_TO_CONVERGE_EPSILON_PX;
    let businessTopOffset = 0;
    if (!atBottomBound && (roughMovedScroll || Math.abs(afterRoughScrollTop - roughTargetScrollTop) <= SCROLL_TO_CONVERGE_EPSILON_PX)) {
        businessTopOffset = roughTargetScrollTop - afterRoughScrollTop;
    } else if (atTopBound && roughTargetScrollTop > SCROLL_TO_CONVERGE_EPSILON_PX) {
        businessTopOffset = roughTargetScrollTop;
    }

    let missingFrames = 0;
    let frameCount = 0;
    let lastCorrectionTargetTop: number | null = null;
    let unchangedAfterCorrectionFrames = 0;
    const state: ScrollToConvergenceState = {
        finished: false,
        cancelFrame: null,
        unlisten: () => {}
    };

    const cancelOnUserInput = () => {
        finishScrollToConvergence(editor, state);
    };
    if (win) {
        const captureOptions: AddEventListenerOptions = { capture: true, passive: true };
        win.addEventListener('wheel', cancelOnUserInput, captureOptions);
        win.addEventListener('touchstart', cancelOnUserInput, captureOptions);
        win.addEventListener('touchmove', cancelOnUserInput, captureOptions);
        state.unlisten = () => {
            win.removeEventListener('wheel', cancelOnUserInput, { capture: true });
            win.removeEventListener('touchstart', cancelOnUserInput, { capture: true });
            win.removeEventListener('touchmove', cancelOnUserInput, { capture: true });
        };
    }
    EDITOR_TO_SCROLL_TO_CONVERGENCE.set(editor, state);

    const tick = () => {
        if (state.finished) {
            return;
        }
        frameCount += 1;
        if (frameCount > SCROLL_TO_MAX_FRAMES) {
            finishScrollToConvergence(editor, state);
            return;
        }

        const targetNode = resolveScrollToTargetNode(element);
        if (!targetNode) {
            // Allow the scroll event and viewport render to run. Newly measured blocks
            // may have pushed the target out of the window, so retry the rough jump once.
            missingFrames += 1;
            if (missingFrames >= 2 * SCROLL_TO_MOUNT_FRAMES) {
                finishScrollToConvergence(editor, state);
                return;
            }
            if (missingFrames === SCROLL_TO_MOUNT_FRAMES) {
                const retryTop = getRoughTargetScrollTop(editor, element);
                if (retryTop === null) {
                    finishScrollToConvergence(editor, state);
                    return;
                }
                scrollTo(retryTop);
            }
            scheduleScrollConvergenceFrame(win, state, tick);
            return;
        }

        const viewportTop = host.getViewportTop();
        const targetTopFromViewport = targetNode.getBoundingClientRect().top - viewportTop;
        const delta = targetTopFromViewport - businessTopOffset;
        if (Math.abs(delta) <= SCROLL_TO_CONVERGE_EPSILON_PX) {
            finishScrollToConvergence(editor, state);
            return;
        }

        if (lastCorrectionTargetTop !== null) {
            if (Math.abs(targetTopFromViewport - lastCorrectionTargetTop) <= SCROLL_TO_NO_PROGRESS_EPSILON_PX) {
                unchangedAfterCorrectionFrames += 1;
                if (unchangedAfterCorrectionFrames >= SCROLL_TO_STABLE_FRAME_TOLERANCE) {
                    finishScrollToConvergence(editor, state);
                    return;
                }
                scheduleScrollConvergenceFrame(win, state, tick);
                return;
            }
            unchangedAfterCorrectionFrames = 0;
        }

        lastCorrectionTargetTop = targetTopFromViewport;
        // The callback applies its own offset. Pass the block's absolute top in the current host.
        scrollTo(host.getScrollTop() + targetTopFromViewport);
        scheduleScrollConvergenceFrame(win, state, tick);
    };

    scheduleScrollConvergenceFrame(win, state, tick);
};
