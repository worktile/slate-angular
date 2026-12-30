import { Range } from 'slate';
import { roundTo } from './number';

export const DEFAULT_VIRTUAL_OVERSCAN_PX = 300;
export const DEFAULT_ANCHOR_EPSILON_PX = 0.5;
export const DEFAULT_SCROLL_ECHO_TOLERANCE_PX = 1;

export interface BuildVirtualHeightsInput {
    count: number;
    visibleStates: readonly boolean[];
    isFloating?: (index: number) => boolean;
    getCachedHeight: (index: number) => number | null | undefined;
    getRoughHeight: (index: number) => number;
}

export interface VirtualHeightsSnapshot {
    heights: number[];
    accumulatedHeights: number[];
    totalHeight: number;
}

export interface SelectionPinInput {
    selection: Range | null | undefined;
    previousRenderedIndices: readonly number[];
    totalCount: number;
    /**
     * True only while the user is actively holding pointer button 0 to drag-select
     * inside the editor, requiring `selection.anchor` DOM to remain mounted.
     */
    isDraggingSelection?: boolean;
    /**
     * True only while an IME composition session is active, requiring the composing
     * block DOM to remain mounted.
     */
    isComposing?: boolean;
}

export interface SelectionPinRange {
    startIndex: number;
    endIndex: number;
}

export interface CalculateViewportWindowInput {
    scrollTop: number;
    businessTop: number;
    viewportHeight: number;
    overscanPx?: number;
    heights: readonly number[];
    accumulatedHeights: readonly number[];
    visibleStates: readonly boolean[];
    isFloating?: (index: number) => boolean;
    selectionPinRange?: SelectionPinRange | null;
}

export interface ViewportWindowResult {
    indices: number[];
    topHeight: number;
    bottomHeight: number;
    visibleStartPosition: number;
    visibleEndPosition: number;
    renderStartPosition: number;
    renderEndPosition: number;
}

export interface RenderedBlockRect {
    key: string;
    index: number;
    /** Block top relative to the scroll viewport's top edge (blockRect.top - viewportTop). */
    offsetTopFromViewport: number;
    /** Block bottom relative to the scroll viewport's top edge (blockRect.bottom - viewportTop). */
    offsetBottomFromViewport: number;
}

export interface VisualAnchorSnapshot {
    key: string;
    index: number;
    offsetTopFromViewport: number;
}

export interface AnchorAdjustmentInput {
    anchor: VisualAnchorSnapshot | null;
    nextOffsetTopFromViewport: number | null | undefined;
    currentScrollTop: number;
    isFromScrollTo?: boolean;
    isDraggingScrollbar?: boolean;
    epsilonPx?: number;
}

export interface ScrollEchoGuard {
    recordProgrammaticScroll(assignedScrollTop: number): void;
    consumeIfEcho(incomingScrollTop: number): boolean;
    clear(): void;
}

const isNonNegativeFinite = (value: unknown): value is number => {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
};

/**
 * Build per-block heights and prefix-sum offsets (`accumulatedHeights` of length `count + 1`).
 * Guarantees monotonic non-decreasing prefix sums and prevents `NaN` or negative values from
 * poisoning downstream spacer calculations.
 */
export const buildVirtualHeights = (input: BuildVirtualHeightsInput): VirtualHeightsSnapshot => {
    const count = Math.max(0, input.count);
    const heights = new Array<number>(count);
    const accumulatedHeights = new Array<number>(count + 1);
    accumulatedHeights[0] = 0;

    for (let i = 0; i < count; i++) {
        const isVisible = input.visibleStates[i] !== false;
        const isFloating = !!input.isFloating?.(i);
        let height = 0;

        if (isVisible && !isFloating) {
            const cached = input.getCachedHeight(i);
            if (isNonNegativeFinite(cached)) {
                height = cached;
            } else {
                const rough = input.getRoughHeight(i);
                height = isNonNegativeFinite(rough) ? rough : 0;
            }
        }

        heights[i] = height;
        accumulatedHeights[i + 1] = accumulatedHeights[i] + height;
    }

    return {
        heights,
        accumulatedHeights,
        totalHeight: accumulatedHeights[count]
    };
};

/**
 * Resolve the index range that must stay mounted to preserve active DOM-dependent interactions.
 *
 * - Stationary selections (collapsed carets, `Cmd/Ctrl + A` full selections, or completed range
 *   selections after `mouseup`) return `null` during scrolling so offscreen blocks unmount cleanly
 *   by viewport without snowballing across frames.
 * - While actively pointer-dragging (`isDraggingSelection`), pins `selection.anchor` (if currently
 *   mounted) so browser native drag selection never loses its `anchorNode` across screens and can
 *   also shrink when dragging back toward the anchor.
 * - While actively composing IME (`isComposing`), pins the composing focus/anchor block(s).
 */
export const resolveSelectionPinRange = (input: SelectionPinInput): SelectionPinRange | null => {
    const { selection, previousRenderedIndices, totalCount, isDraggingSelection = false, isComposing = false } = input;

    if (!selection || totalCount <= 0 || previousRenderedIndices.length === 0) {
        return null;
    }
    if (!isDraggingSelection && !isComposing) {
        return null;
    }
    if (!selection.anchor?.path?.length || !selection.focus?.path?.length) {
        return null;
    }

    const prevFirst = previousRenderedIndices[0];
    const prevLast = previousRenderedIndices[previousRenderedIndices.length - 1];
    const pinnedEndpoints: number[] = [];

    const tryPinEndpoint = (index: number) => {
        if (index >= 0 && index < totalCount && index >= prevFirst && index <= prevLast) {
            pinnedEndpoints.push(index);
        }
    };

    if (isDraggingSelection) {
        tryPinEndpoint(selection.anchor.path[0]);
    }
    if (isComposing) {
        tryPinEndpoint(selection.focus.path[0]);
        if (!Range.isCollapsed(selection)) {
            tryPinEndpoint(selection.anchor.path[0]);
        }
    }

    if (pinnedEndpoints.length === 0) {
        return null;
    }

    return {
        startIndex: Math.min(...pinnedEndpoints),
        endIndex: Math.max(...pinnedEndpoints)
    };
};

/**
 * Expand `[startIndex, endIndex]` so any 2D floating group (a non-floating host block followed by
 * one or more `isFloating` sibling blocks) enters and leaves the rendered window atomically.
 *
 * Resolves the first and last *visible* blocks inside `[startIndex, endIndex]` first so a folded
 * (hidden) boundary index never skips backtracking to the floating group's visible host block.
 */
export const expandRangeForFloatingGroups = (
    startIndex: number,
    endIndex: number,
    visibleStates: readonly boolean[],
    isFloating?: (index: number) => boolean
): { startIndex: number; endIndex: number } => {
    const totalCount = visibleStates.length;
    if (!isFloating || totalCount === 0 || startIndex > endIndex) {
        return { startIndex, endIndex };
    }

    const clampedStart = Math.max(0, startIndex);
    const clampedEnd = Math.min(totalCount - 1, endIndex);

    let firstVisible = -1;
    let lastVisible = -1;
    for (let i = clampedStart; i <= clampedEnd; i++) {
        if (visibleStates[i] !== false) {
            if (firstVisible === -1) {
                firstVisible = i;
            }
            lastVisible = i;
        }
    }

    if (firstVisible === -1) {
        return { startIndex, endIndex };
    }

    let expandedStart = Math.min(clampedStart, firstVisible);
    let expandedEnd = Math.max(clampedEnd, lastVisible);

    if (isFloating(firstVisible)) {
        for (let i = firstVisible - 1; i >= 0; i--) {
            if (visibleStates[i] === false) {
                continue;
            }
            expandedStart = Math.min(expandedStart, i);
            if (!isFloating(i)) {
                break;
            }
        }
    }

    for (let i = lastVisible + 1; i < totalCount; i++) {
        if (visibleStates[i] === false) {
            continue;
        }
        if (isFloating(i)) {
            expandedEnd = Math.max(expandedEnd, i);
        } else {
            break;
        }
    }

    return {
        startIndex: expandedStart,
        endIndex: expandedEnd
    };
};

/**
 * Slice the 1D block stack into `[renderStartPosition, renderEndPosition]` (with pixel overscan)
 * and compute single-ledger `topHeight` and `bottomHeight` spacers satisfying:
 *
 * `topHeight === accumulatedHeights[indices[0]]`
 * `bottomHeight === accumulatedHeights[N] - accumulatedHeights[indices[last] + 1]`
 */
export const calculateViewportWindow = (input: CalculateViewportWindowInput): ViewportWindowResult => {
    const { heights, accumulatedHeights, visibleStates, isFloating, selectionPinRange } = input;
    const totalCount = heights.length;

    const safeScrollTop = Number.isFinite(input.scrollTop) ? input.scrollTop : 0;
    const safeBusinessTop = Number.isFinite(input.businessTop) ? input.businessTop : 0;
    const safeViewportHeight = isNonNegativeFinite(input.viewportHeight) ? input.viewportHeight : 0;
    const safeOverscan = isNonNegativeFinite(input.overscanPx) ? input.overscanPx : DEFAULT_VIRTUAL_OVERSCAN_PX;

    const rawOffset = safeScrollTop - safeBusinessTop;
    const visibleStartPosition = Math.max(0, rawOffset);
    const visibleEndPosition = Math.max(0, rawOffset + safeViewportHeight);
    const renderStartPosition = Math.max(0, visibleStartPosition - safeOverscan);
    const renderEndPosition = Math.max(renderStartPosition, visibleEndPosition + safeOverscan);

    if (totalCount === 0) {
        return {
            indices: [],
            topHeight: 0,
            bottomHeight: 0,
            visibleStartPosition,
            visibleEndPosition,
            renderStartPosition,
            renderEndPosition
        };
    }

    let firstVisibleDocIndex = -1;
    let lastVisibleDocIndex = -1;
    for (let i = 0; i < totalCount; i++) {
        if (visibleStates[i] !== false) {
            if (firstVisibleDocIndex === -1) {
                firstVisibleDocIndex = i;
            }
            lastVisibleDocIndex = i;
        }
    }

    if (firstVisibleDocIndex === -1) {
        return {
            indices: [],
            topHeight: 0,
            bottomHeight: 0,
            visibleStartPosition,
            visibleEndPosition,
            renderStartPosition,
            renderEndPosition
        };
    }

    let windowStart = -1;
    let windowEnd = -1;

    for (let i = firstVisibleDocIndex; i <= lastVisibleDocIndex; i++) {
        if (visibleStates[i] === false) {
            continue;
        }
        const blockStart = accumulatedHeights[i];
        const blockEnd = accumulatedHeights[i + 1];
        const blockHeight = heights[i];

        if (blockStart >= renderEndPosition && windowStart !== -1) {
            break;
        }

        let intersects = false;
        if (blockHeight > 0) {
            intersects = blockEnd > renderStartPosition && blockStart < renderEndPosition;
        } else if (!isFloating?.(i)) {
            intersects =
                (blockStart > renderStartPosition && blockStart < renderEndPosition) || (blockStart === 0 && renderStartPosition === 0);
        } else if (blockStart === 0 && renderStartPosition === 0) {
            // Defense-in-depth: never drop an orphan floating block at the very top of the document.
            intersects = true;
        }

        if (intersects) {
            if (windowStart === -1) {
                windowStart = i;
            }
            windowEnd = i;
        }
    }

    if (windowStart === -1) {
        const totalHeight = accumulatedHeights[totalCount] ?? 0;
        if (totalHeight > 0 && renderStartPosition >= totalHeight) {
            windowStart = lastVisibleDocIndex;
            windowEnd = lastVisibleDocIndex;
        } else {
            windowStart = firstVisibleDocIndex;
            windowEnd = firstVisibleDocIndex;
        }
    }

    if (selectionPinRange) {
        const pinStart = Math.max(0, Math.min(totalCount - 1, selectionPinRange.startIndex));
        const pinEnd = Math.max(0, Math.min(totalCount - 1, selectionPinRange.endIndex));
        if (pinStart <= pinEnd) {
            windowStart = Math.min(windowStart, pinStart);
            windowEnd = Math.max(windowEnd, pinEnd);
        }
    }

    const expanded = expandRangeForFloatingGroups(windowStart, windowEnd, visibleStates, isFloating);

    const indices: number[] = [];
    for (let i = expanded.startIndex; i <= expanded.endIndex; i++) {
        if (visibleStates[i] !== false) {
            indices.push(i);
        }
    }

    const firstRendered = indices[0];
    const lastRendered = indices[indices.length - 1];
    const topHeight = roundTo(accumulatedHeights[firstRendered] ?? 0, 1);
    const bottomHeight = roundTo(Math.max(0, (accumulatedHeights[totalCount] ?? 0) - (accumulatedHeights[lastRendered + 1] ?? 0)), 1);

    return {
        indices,
        topHeight,
        bottomHeight,
        visibleStartPosition,
        visibleEndPosition,
        renderStartPosition,
        renderEndPosition
    };
};

/**
 * Pick the visual anchor block before applying a DOM / spacer update.
 * Prefers the first block overlapping the visible viewport `[0, viewportHeight)` that will remain
 * mounted after the update (`nextMountedKeys`), falling back to the surviving block nearest the top edge.
 */
export const selectVisualAnchor = (
    blocks: readonly RenderedBlockRect[],
    viewportHeight: number,
    nextMountedKeys?: ReadonlySet<string>
): VisualAnchorSnapshot | null => {
    const surviving = blocks.filter(
        block =>
            (!nextMountedKeys || nextMountedKeys.has(block.key)) &&
            Number.isFinite(block.offsetTopFromViewport) &&
            Number.isFinite(block.offsetBottomFromViewport)
    );
    if (surviving.length === 0) {
        return null;
    }

    const safeViewportHeight = isNonNegativeFinite(viewportHeight) ? viewportHeight : 0;
    for (const block of surviving) {
        const overlapsTop = block.offsetBottomFromViewport > 0;
        const overlapsBottom = safeViewportHeight === 0 || block.offsetTopFromViewport < safeViewportHeight;
        if (overlapsTop && overlapsBottom) {
            return {
                key: block.key,
                index: block.index,
                offsetTopFromViewport: block.offsetTopFromViewport
            };
        }
    }

    let closest = surviving[0];
    let minDistance =
        closest.offsetBottomFromViewport <= 0 ? -closest.offsetBottomFromViewport : Math.max(0, closest.offsetTopFromViewport);

    for (let i = 1; i < surviving.length; i++) {
        const candidate = surviving[i];
        const distance =
            candidate.offsetBottomFromViewport <= 0 ? -candidate.offsetBottomFromViewport : Math.max(0, candidate.offsetTopFromViewport);
        if (distance < minDistance) {
            minDistance = distance;
            closest = candidate;
        }
    }

    return {
        key: closest.key,
        index: closest.index,
        offsetTopFromViewport: closest.offsetTopFromViewport
    };
};

/**
 * Project a previously recorded visual anchor snapshot to the expected viewport offset at
 * `currentScrollTop` (deducting any user scroll since `baselineScrollTop`).
 *
 * Used when `ResizeObserver` fires asynchronously AFTER the browser has already applied the new
 * layout (e.g., an off-anchor image or async block expanding from `34px` to `600px`).
 */
export const projectAnchorOffsetForScroll = (
    baselineAnchor: VisualAnchorSnapshot | null,
    baselineScrollTop: number,
    currentScrollTop: number
): VisualAnchorSnapshot | null => {
    if (!baselineAnchor || !Number.isFinite(baselineScrollTop) || !Number.isFinite(currentScrollTop)) {
        return baselineAnchor;
    }
    const userScrollDelta = currentScrollTop - baselineScrollTop;
    return {
        ...baselineAnchor,
        offsetTopFromViewport: baselineAnchor.offsetTopFromViewport - userScrollDelta
    };
};

/**
 * Compute the synchronous `scrollTop` delta required to keep `anchor` at the exact same screen Y
 * after blocks above it mount, unmount, or resize.
 */
export const computeAnchorScrollAdjustment = (input: AnchorAdjustmentInput): number => {
    const {
        anchor,
        nextOffsetTopFromViewport,
        currentScrollTop,
        isFromScrollTo = false,
        isDraggingScrollbar = false,
        epsilonPx = DEFAULT_ANCHOR_EPSILON_PX
    } = input;

    if (
        !anchor ||
        nextOffsetTopFromViewport === null ||
        nextOffsetTopFromViewport === undefined ||
        !Number.isFinite(nextOffsetTopFromViewport) ||
        isFromScrollTo ||
        isDraggingScrollbar
    ) {
        return 0;
    }

    const rawDelta = nextOffsetTopFromViewport - anchor.offsetTopFromViewport;
    const safeCurrentScrollTop = Number.isFinite(currentScrollTop) ? Math.max(0, currentScrollTop) : 0;
    const clampedTargetScrollTop = Math.max(0, safeCurrentScrollTop + rawDelta);
    const effectiveDelta = clampedTargetScrollTop - safeCurrentScrollTop;

    if (Math.abs(effectiveDelta) <= epsilonPx) {
        return 0;
    }

    return effectiveDelta;
};

/**
 * One-shot guard that suppresses the synthetic `scroll` event fired by a programmatic
 * `scrollContainer.scrollTop` anchor adjustment without swallowing subsequent or coalesced user scrolls.
 */
export const createScrollEchoGuard = (tolerancePx = DEFAULT_SCROLL_ECHO_TOLERANCE_PX): ScrollEchoGuard => {
    let expectedScrollTop: number | null = null;

    return {
        recordProgrammaticScroll(assignedScrollTop: number) {
            expectedScrollTop = Number.isFinite(assignedScrollTop) ? assignedScrollTop : null;
        },
        consumeIfEcho(incomingScrollTop: number): boolean {
            if (expectedScrollTop === null || !Number.isFinite(incomingScrollTop)) {
                expectedScrollTop = null;
                return false;
            }
            const target = expectedScrollTop;
            expectedScrollTop = null;
            return Math.abs(incomingScrollTop - target) <= tolerancePx;
        },
        clear() {
            expectedScrollTop = null;
        }
    };
};
