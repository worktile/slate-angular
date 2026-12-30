import { Range } from 'slate';
import {
    buildVirtualHeights,
    calculateViewportWindow,
    computeAnchorScrollAdjustment,
    createScrollEchoGuard,
    expandRangeForFloatingGroups,
    RenderedBlockRect,
    resolveSelectionPinRange,
    selectVisualAnchor
} from './virtual-scroll-math';

describe('virtual-scroll-math', () => {
    describe('buildVirtualHeights', () => {
        it('should prioritize cached heights, fall back to rough heights, and zero out hidden or floating blocks', () => {
            const cached = new Map<number, number>([
                [0, 120],
                [3, 550]
            ]);
            const snapshot = buildVirtualHeights({
                count: 5,
                visibleStates: [true, true, false, true, true],
                isFloating: index => index === 4,
                getCachedHeight: index => cached.get(index) ?? null,
                getRoughHeight: () => 34
            });

            expect(snapshot.heights).toEqual([120, 34, 0, 550, 0]);
            expect(snapshot.accumulatedHeights).toEqual([0, 120, 154, 154, 704, 704]);
            expect(snapshot.totalHeight).toBe(704);
        });

        it('should sanitize NaN or negative heights so prefix sums are never poisoned', () => {
            const snapshot = buildVirtualHeights({
                count: 3,
                visibleStates: [true, true, true],
                getCachedHeight: index => (index === 0 ? Number.NaN : index === 1 ? -50 : null),
                getRoughHeight: index => (index === 0 ? 40 : Number.NaN)
            });

            expect(snapshot.heights).toEqual([40, 0, 0]);
            expect(snapshot.accumulatedHeights).toEqual([0, 40, 40, 40]);
            expect(snapshot.totalHeight).toBe(40);
        });
    });

    describe('resolveSelectionPinRange', () => {
        const collapsedAt = (blockIndex: number): Range => ({
            anchor: { path: [blockIndex, 0], offset: 0 },
            focus: { path: [blockIndex, 0], offset: 0 }
        });

        const rangeBetween = (anchorBlock: number, focusBlock: number): Range => ({
            anchor: { path: [anchorBlock, 0], offset: 0 },
            focus: { path: [focusBlock, 0], offset: 2 }
        });

        it('should NOT pin a normal collapsed caret during scrolling so top blocks can unmount', () => {
            const pin = resolveSelectionPinRange({
                selection: collapsedAt(1),
                previousRenderedIndices: [0, 1, 2, 3, 4],
                totalCount: 500,
                pinCollapsedSelection: false
            });

            expect(pin).toBeNull();
        });

        it('should pin a collapsed caret when pointer drag or IME composition is active', () => {
            const pin = resolveSelectionPinRange({
                selection: collapsedAt(3),
                previousRenderedIndices: [0, 1, 2, 3, 4],
                totalCount: 500,
                pinCollapsedSelection: true
            });

            expect(pin).toEqual({ startIndex: 3, endIndex: 3 });
        });

        it('should preserve anchor across multi-screen forward and backward drag selections', () => {
            // Frame 1: user started dragging at block 3 while [0..20] was mounted, now at block 25
            const forwardFrame1 = resolveSelectionPinRange({
                selection: rangeBetween(3, 20),
                previousRenderedIndices: Array.from({ length: 21 }, (_, i) => i),
                totalCount: 200
            });
            expect(forwardFrame1).toEqual({ startIndex: 3, endIndex: 20 });

            // Backward drag: user started at block 90 while [75..95] was mounted, dragging up to block 75
            const backwardFrame1 = resolveSelectionPinRange({
                selection: rangeBetween(90, 75),
                previousRenderedIndices: Array.from({ length: 21 }, (_, i) => 75 + i),
                totalCount: 200
            });
            expect(backwardFrame1).toEqual({ startIndex: 75, endIndex: 90 });
        });

        it('should clamp full-document selection (Cmd+A) to previously rendered bounds without mounting all blocks', () => {
            const pin = resolveSelectionPinRange({
                selection: rangeBetween(0, 999),
                previousRenderedIndices: [50, 51, 52, 53, 54, 55],
                totalCount: 1000
            });

            expect(pin).toEqual({ startIndex: 50, endIndex: 55 });
        });

        it('should return null when selection lies completely outside previously rendered bounds', () => {
            const pin = resolveSelectionPinRange({
                selection: rangeBetween(2, 5),
                previousRenderedIndices: [80, 81, 82],
                totalCount: 200
            });

            expect(pin).toBeNull();
        });
    });

    describe('expandRangeForFloatingGroups', () => {
        it('should expand forward from host block and backward from wrapped floating block', () => {
            // Block 10: floating host image; Blocks 11, 12: wrapped paragraphs; Block 13: normal paragraph
            const visibleStates = Array.from({ length: 20 }, () => true);
            const isFloating = (idx: number) => idx === 11 || idx === 12;

            expect(expandRangeForFloatingGroups(5, 10, visibleStates, isFloating)).toEqual({
                startIndex: 5,
                endIndex: 12
            });

            expect(expandRangeForFloatingGroups(12, 16, visibleStates, isFloating)).toEqual({
                startIndex: 10,
                endIndex: 16
            });

            expect(expandRangeForFloatingGroups(13, 18, visibleStates, isFloating)).toEqual({
                startIndex: 13,
                endIndex: 18
            });
        });

        it('should return original bounds when isFloating is omitted and skip hidden blocks inside floating runs', () => {
            const visibleStates = [true, true, false, true, true];
            expect(expandRangeForFloatingGroups(1, 3, visibleStates)).toEqual({ startIndex: 1, endIndex: 3 });

            // Block 1: host, Block 2: hidden, Block 3: floating, Block 4: normal
            const isFloating = (idx: number) => idx === 3;
            expect(expandRangeForFloatingGroups(0, 1, visibleStates, isFloating)).toEqual({
                startIndex: 0,
                endIndex: 3
            });
            expect(expandRangeForFloatingGroups(3, 4, visibleStates, isFloating)).toEqual({
                startIndex: 1,
                endIndex: 4
            });
        });
    });

    describe('calculateViewportWindow', () => {
        const buildUniformDoc = (count: number, blockHeight = 50, visibleStates?: boolean[], isFloating?: (i: number) => boolean) => {
            const vis = visibleStates ?? Array.from({ length: count }, () => true);
            const snap = buildVirtualHeights({
                count,
                visibleStates: vis,
                isFloating,
                getCachedHeight: () => null,
                getRoughHeight: () => blockHeight
            });
            return { ...snap, visibleStates: vis };
        };

        it('should slice blocks with pixel overscan and conserve total height (top + rendered + bottom === total)', () => {
            const doc = buildUniformDoc(100, 50); // totalHeight = 5000px
            // scrollTop = 1000, businessTop = 0, viewport = 500 -> visible [1000, 1500], overscan 200 -> render [800, 1700]
            // Block i occupies [50*i, 50*(i+1)]: 800..1700 covers indices 16 ([800, 850]) through 33 ([1650, 1700])
            const win = calculateViewportWindow({
                scrollTop: 1000,
                businessTop: 0,
                viewportHeight: 500,
                overscanPx: 200,
                heights: doc.heights,
                accumulatedHeights: doc.accumulatedHeights,
                visibleStates: doc.visibleStates
            });

            expect(win.indices[0]).toBe(16);
            expect(win.indices[win.indices.length - 1]).toBe(33);
            expect(win.topHeight).toBe(800);
            expect(win.bottomHeight).toBe(5000 - 1700);
            const renderedSum = win.indices.reduce((sum, idx) => sum + doc.heights[idx], 0);
            expect(win.topHeight + renderedSum + win.bottomHeight).toBe(doc.totalHeight);
        });

        it('should account for businessTop when scrollTop < businessTop and never mount all blocks when header exceeds viewport', () => {
            const doc = buildUniformDoc(500, 50);
            // Tall header above editor: businessTop = 1200 > viewportHeight = 800 at scrollTop = 0
            const win = calculateViewportWindow({
                scrollTop: 0,
                businessTop: 1200,
                viewportHeight: 800,
                overscanPx: 100,
                heights: doc.heights,
                accumulatedHeights: doc.accumulatedHeights,
                visibleStates: doc.visibleStates
            });

            // visibleEndPosition clamps to 0, renderEndPosition = 100 -> only mounts top 2 blocks [0, 1], NOT all 500!
            expect(win.indices).toEqual([0, 1]);
            expect(win.topHeight).toBe(0);
            expect(win.bottomHeight).toBe(500 * 50 - 100);
        });

        it('should keep only the last visible block on bottom rubber-band overscroll instead of mounting all blocks', () => {
            const doc = buildUniformDoc(300, 50); // totalHeight = 15000
            const win = calculateViewportWindow({
                scrollTop: 16000, // overscrolled past bottom
                businessTop: 0,
                viewportHeight: 800,
                overscanPx: 200,
                heights: doc.heights,
                accumulatedHeights: doc.accumulatedHeights,
                visibleStates: doc.visibleStates
            });

            expect(win.indices).toEqual([299]);
            expect(win.topHeight).toBe(299 * 50);
            expect(win.bottomHeight).toBe(0);
        });

        it('should skip folded (hidden) blocks while preserving exact spacer conservation', () => {
            const visibleStates = Array.from({ length: 20 }, (_, i) => !(i >= 5 && i <= 14)); // 5..14 folded
            const doc = buildUniformDoc(20, 100, visibleStates); // 10 visible blocks -> totalHeight = 1000

            const win = calculateViewportWindow({
                scrollTop: 300,
                businessTop: 0,
                viewportHeight: 400,
                overscanPx: 0,
                heights: doc.heights,
                accumulatedHeights: doc.accumulatedHeights,
                visibleStates: doc.visibleStates
            });

            // Visible blocks 0..4 occupy [0..500], 15..19 occupy [500..1000]; [300..700] intersects 3, 4, 15, 16
            expect(win.indices).toEqual([3, 4, 15, 16]);
            expect(win.topHeight).toBe(300);
            expect(win.bottomHeight).toBe(300);
        });

        it('should keep floating image and its wrapped paragraphs mounted together and never drop orphan floating block 0 at top', () => {
            const isFloating = (i: number) => i === 2 || i === 3;
            const visibleStates = Array.from({ length: 10 }, () => true);
            const snap = buildVirtualHeights({
                count: 10,
                visibleStates,
                isFloating,
                getCachedHeight: i => (i === 1 ? 300 : null), // block 1 is floating host image (300px)
                getRoughHeight: () => 50
            });

            // Viewport [0..200] hits block 0 ([0..50]) and block 1 ([50..350]); wrapped blocks 2 & 3 (height 0) must ride along
            const winAtTop = calculateViewportWindow({
                scrollTop: 0,
                businessTop: 0,
                viewportHeight: 200,
                overscanPx: 0,
                heights: snap.heights,
                accumulatedHeights: snap.accumulatedHeights,
                visibleStates,
                isFloating
            });
            expect(winAtTop.indices).toEqual([0, 1, 2, 3]);

            // Defense-in-depth: even if block 0 was anomalously marked floating (height 0), at scrollTop = 0 it is kept
            const orphanFloating = (i: number) => i === 0;
            const orphanSnap = buildVirtualHeights({
                count: 5,
                visibleStates: [true, true, true, true, true],
                isFloating: orphanFloating,
                getCachedHeight: () => null,
                getRoughHeight: () => 50
            });
            const orphanWin = calculateViewportWindow({
                scrollTop: 0,
                businessTop: 0,
                viewportHeight: 100,
                overscanPx: 0,
                heights: orphanSnap.heights,
                accumulatedHeights: orphanSnap.accumulatedHeights,
                visibleStates: [true, true, true, true, true],
                isFloating: orphanFloating
            });
            expect(orphanWin.indices[0]).toBe(0);
        });

        it('should handle empty documents, all-hidden documents, mid-viewport zero-height blocks, and pinned selections', () => {
            const emptyWin = calculateViewportWindow({
                scrollTop: 0,
                businessTop: 0,
                viewportHeight: 800,
                heights: [],
                accumulatedHeights: [0],
                visibleStates: []
            });
            expect(emptyWin.indices).toEqual([]);
            expect(emptyWin.topHeight).toBe(0);
            expect(emptyWin.bottomHeight).toBe(0);

            const allHiddenWin = calculateViewportWindow({
                scrollTop: 0,
                businessTop: 0,
                viewportHeight: 800,
                heights: [0, 0],
                accumulatedHeights: [0, 0, 0],
                visibleStates: [false, false]
            });
            expect(allHiddenWin.indices).toEqual([]);

            // Mid-viewport non-floating 0-height block (index 2 at offset 100) + selectionPinRange extending to index 0
            const heights = [50, 50, 0, 50, 50, 50];
            const accumulatedHeights = [0, 50, 100, 100, 150, 200, 250];
            const visibleStates = [true, true, true, true, true, true];
            const pinnedWin = calculateViewportWindow({
                scrollTop: 60,
                businessTop: 0,
                viewportHeight: 90,
                overscanPx: 0,
                heights,
                accumulatedHeights,
                visibleStates,
                selectionPinRange: { startIndex: 0, endIndex: 3 }
            });
            expect(pinnedWin.indices).toEqual([0, 1, 2, 3]);
            expect(pinnedWin.topHeight).toBe(0);
            expect(pinnedWin.bottomHeight).toBe(100);
        });
    });

    describe('selectVisualAnchor & computeAnchorScrollAdjustment', () => {
        const sampleBlocks: RenderedBlockRect[] = [
            { key: 'b10', index: 10, offsetTopFromViewport: -180, offsetBottomFromViewport: -20 }, // in top overscan
            { key: 'b11', index: 11, offsetTopFromViewport: -20, offsetBottomFromViewport: 40 }, // first visible in viewport!
            { key: 'b12', index: 12, offsetTopFromViewport: 40, offsetBottomFromViewport: 120 }
        ];

        it('should select the first block overlapping the visible viewport that remains mounted after update', () => {
            const anchor = selectVisualAnchor(sampleBlocks, 800, new Set(['b10', 'b11', 'b12']));
            expect(anchor).toEqual({ key: 'b11', index: 11, offsetTopFromViewport: -20 });

            // If b11 is being unmounted, pick b12
            const fallbackAnchor = selectVisualAnchor(sampleBlocks, 800, new Set(['b12']));
            expect(fallbackAnchor).toEqual({ key: 'b12', index: 12, offsetTopFromViewport: 40 });

            // If all surviving blocks lie in overscan outside [0, viewportHeight), pick the one closest to viewport top
            const overscanOnly: RenderedBlockRect[] = [
                { key: 'aboveFar', index: 1, offsetTopFromViewport: -300, offsetBottomFromViewport: -150 },
                { key: 'aboveNear', index: 2, offsetTopFromViewport: -150, offsetBottomFromViewport: -10 },
                { key: 'belowFar', index: 8, offsetTopFromViewport: 850, offsetBottomFromViewport: 920 }
            ];
            expect(selectVisualAnchor(overscanOnly, 800)).toEqual({
                key: 'aboveNear',
                index: 2,
                offsetTopFromViewport: -150
            });
            expect(selectVisualAnchor(overscanOnly, 800, new Set(['non-existent']))).toBeNull();
        });

        it('should compute exact positive and negative scrollTop deltas and clamp at scrollTop >= 0', () => {
            const anchor = { key: 'b11', index: 11, offsetTopFromViewport: 20 };

            // Unmeasured 34px block above expanded to 600px -> pushed anchor down from 20px to 586px (+566px)
            expect(
                computeAnchorScrollAdjustment({
                    anchor,
                    nextOffsetTopFromViewport: 586,
                    currentScrollTop: 3000
                })
            ).toBe(566);

            // Async block above shrank by 222px -> pulled anchor up from 20px to -202px (-222px)
            expect(
                computeAnchorScrollAdjustment({
                    anchor,
                    nextOffsetTopFromViewport: -202,
                    currentScrollTop: 3000
                })
            ).toBe(-222);

            // Near document top (scrollTop = 50), shrinking by 200px must clamp delta to -50 so scrollTop lands at 0
            expect(
                computeAnchorScrollAdjustment({
                    anchor,
                    nextOffsetTopFromViewport: -180,
                    currentScrollTop: 50
                })
            ).toBe(-50);
        });

        it('should suppress sub-pixel jitter and exempt scrollTo / scrollbar-thumb dragging', () => {
            const anchor = { key: 'b11', index: 11, offsetTopFromViewport: 20 };

            expect(
                computeAnchorScrollAdjustment({
                    anchor,
                    nextOffsetTopFromViewport: 20.3,
                    currentScrollTop: 1000
                })
            ).toBe(0);

            expect(
                computeAnchorScrollAdjustment({
                    anchor,
                    nextOffsetTopFromViewport: 420,
                    currentScrollTop: 1000,
                    isFromScrollTo: true
                })
            ).toBe(0);

            expect(
                computeAnchorScrollAdjustment({
                    anchor,
                    nextOffsetTopFromViewport: 420,
                    currentScrollTop: 1000,
                    isDraggingScrollbar: true
                })
            ).toBe(0);
        });
    });

    describe('createScrollEchoGuard', () => {
        it('should consume matching programmatic scroll echo once and never swallow subsequent or coalesced user scrolls', () => {
            const guard = createScrollEchoGuard(1);

            guard.recordProgrammaticScroll(5300);
            expect(guard.consumeIfEcho(5300.5)).toBeTrue();
            // Second event at same position is real user/idle check, token already consumed
            expect(guard.consumeIfEcho(5300.5)).toBeFalse();

            // Coalesced user wheel event moved away from programmatic target (5300 -> 5240):
            // must return false AND clear stale 5300 token so passing 5300 later is not swallowed
            guard.recordProgrammaticScroll(5300);
            expect(guard.consumeIfEcho(5240)).toBeFalse();
            expect(guard.consumeIfEcho(5300)).toBeFalse();

            guard.recordProgrammaticScroll(1200);
            guard.clear();
            expect(guard.consumeIfEcho(1200)).toBeFalse();
        });
    });
});
