import { Range } from 'slate';
import {
    buildVirtualHeights,
    calculateViewportWindow,
    computeAnchorScrollAdjustment,
    createScrollEchoGuard,
    expandRangeForFloatingGroups,
    projectAnchorOffsetForScroll,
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

        it('should NOT pin collapsed or stationary expanded selections during normal scrolling', () => {
            expect(
                resolveSelectionPinRange({
                    selection: collapsedAt(1),
                    previousRenderedIndices: [0, 1, 2, 3, 4],
                    totalCount: 500
                })
            ).toBeNull();

            expect(
                resolveSelectionPinRange({
                    selection: rangeBetween(1, 3),
                    previousRenderedIndices: [0, 1, 2, 3, 4],
                    totalCount: 500,
                    isDraggingSelection: false,
                    isComposing: false
                })
            ).toBeNull();
        });

        it('should pin anchor during active pointer drag and focus/anchor during IME composition', () => {
            expect(
                resolveSelectionPinRange({
                    selection: collapsedAt(3),
                    previousRenderedIndices: [0, 1, 2, 3, 4],
                    totalCount: 500,
                    isDraggingSelection: true
                })
            ).toEqual({ startIndex: 3, endIndex: 3 });

            expect(
                resolveSelectionPinRange({
                    selection: rangeBetween(2, 4),
                    previousRenderedIndices: [0, 1, 2, 3, 4],
                    totalCount: 500,
                    isComposing: true
                })
            ).toEqual({ startIndex: 2, endIndex: 4 });
        });

        it('should NOT snowball mounted blocks when scrolling round-trip after full selection (Cmd+A)', () => {
            const count = 1000;
            const visibleStates = Array.from({ length: count }, () => true);
            const snap = buildVirtualHeights({
                count,
                visibleStates,
                getCachedHeight: () => null,
                getRoughHeight: () => 50
            });
            const fullSelection = rangeBetween(0, 999);
            const scrollSequence = [0, 500, 5000, 49700, 0];
            let previousRenderedIndices: number[] = [];
            const mountedCounts: number[] = [];

            for (const scrollTop of scrollSequence) {
                const pin = resolveSelectionPinRange({
                    selection: fullSelection,
                    previousRenderedIndices,
                    totalCount: count,
                    isDraggingSelection: false
                });
                const win = calculateViewportWindow({
                    scrollTop,
                    businessTop: 0,
                    viewportHeight: 300,
                    overscanPx: 300,
                    heights: snap.heights,
                    accumulatedHeights: snap.accumulatedHeights,
                    visibleStates,
                    selectionPinRange: pin
                });
                previousRenderedIndices = win.indices;
                mountedCounts.push(win.indices.length);
            }

            // Viewport (300px = 6 blocks) + overscan (300px = 6 blocks each side): never exceeds 18 blocks!
            expect(mountedCounts).toEqual([12, 18, 18, 12, 12]);
        });

        it('should keep drag anchor alive across multi-frame drag-scroll, shrink when dragging back, and release on mouseup', () => {
            const count = 200;
            const visibleStates = Array.from({ length: count }, () => true);
            const snap = buildVirtualHeights({
                count,
                visibleStates,
                getCachedHeight: () => null,
                getRoughHeight: () => 50
            });

            // Frame 0: initial viewport at scrollTop = 0 ([0..11])
            let prev = calculateViewportWindow({
                scrollTop: 0,
                businessTop: 0,
                viewportHeight: 300,
                overscanPx: 300,
                heights: snap.heights,
                accumulatedHeights: snap.accumulatedHeights,
                visibleStates
            }).indices;

            // Frame 1: user holds mouse at block 3 and drags down to scrollTop = 2500 (block 50)
            const dragDownWin = calculateViewportWindow({
                scrollTop: 2500,
                businessTop: 0,
                viewportHeight: 300,
                overscanPx: 300,
                heights: snap.heights,
                accumulatedHeights: snap.accumulatedHeights,
                visibleStates,
                selectionPinRange: resolveSelectionPinRange({
                    selection: rangeBetween(3, 52),
                    previousRenderedIndices: prev,
                    totalCount: count,
                    isDraggingSelection: true
                })
            });
            expect(dragDownWin.indices[0]).toBe(3);
            expect(dragDownWin.indices[dragDownWin.indices.length - 1]).toBe(61);
            prev = dragDownWin.indices;

            // Frame 2: without releasing mouse, user scrolls back up to scrollTop = 500 (block 12) -> bottom unmounts!
            const dragBackWin = calculateViewportWindow({
                scrollTop: 500,
                businessTop: 0,
                viewportHeight: 300,
                overscanPx: 300,
                heights: snap.heights,
                accumulatedHeights: snap.accumulatedHeights,
                visibleStates,
                selectionPinRange: resolveSelectionPinRange({
                    selection: rangeBetween(3, 12),
                    previousRenderedIndices: prev,
                    totalCount: count,
                    isDraggingSelection: true
                })
            });
            expect(dragBackWin.indices[0]).toBe(3);
            expect(dragBackWin.indices[dragBackWin.indices.length - 1]).toBe(21);
            prev = dragBackWin.indices;

            // Frame 3: mouseup (isDraggingSelection = false), user scrolls down to scrollTop = 5000 -> top unmounts!
            const afterReleaseWin = calculateViewportWindow({
                scrollTop: 5000,
                businessTop: 0,
                viewportHeight: 300,
                overscanPx: 300,
                heights: snap.heights,
                accumulatedHeights: snap.accumulatedHeights,
                visibleStates,
                selectionPinRange: resolveSelectionPinRange({
                    selection: rangeBetween(3, 12),
                    previousRenderedIndices: prev,
                    totalCount: count,
                    isDraggingSelection: false
                })
            });
            expect(afterReleaseWin.indices[0]).toBe(94);
            expect(afterReleaseWin.indices.length).toBe(18);
        });

        it('should return null when active drag anchor is already outside previously rendered bounds', () => {
            const pin = resolveSelectionPinRange({
                selection: rangeBetween(2, 81),
                previousRenderedIndices: [80, 81, 82],
                totalCount: 200,
                isDraggingSelection: true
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

        it('should backtrack to visible floating host even when range starts or ends on a hidden block', () => {
            const visibleStates = [true, true, false, true, true];
            expect(expandRangeForFloatingGroups(1, 3, visibleStates)).toEqual({ startIndex: 1, endIndex: 3 });

            // Block 1: host, Block 2: hidden, Block 3: floating, Block 4: normal
            const isFloating = (idx: number) => idx === 3;
            expect(expandRangeForFloatingGroups(0, 1, visibleStates, isFloating)).toEqual({
                startIndex: 0,
                endIndex: 3
            });
            // Starting on hidden index 2 must still resolve first visible index 3 and backtrack to host 1!
            expect(expandRangeForFloatingGroups(2, 4, visibleStates, isFloating)).toEqual({
                startIndex: 1,
                endIndex: 4
            });
            // Ending on hidden index 2 must still resolve last visible index 1 and include floating 3!
            expect(expandRangeForFloatingGroups(0, 2, visibleStates, isFloating)).toEqual({
                startIndex: 0,
                endIndex: 3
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
            const win = calculateViewportWindow({
                scrollTop: 0,
                businessTop: 1200,
                viewportHeight: 800,
                overscanPx: 100,
                heights: doc.heights,
                accumulatedHeights: doc.accumulatedHeights,
                visibleStates: doc.visibleStates
            });

            expect(win.indices).toEqual([0, 1]);
            expect(win.topHeight).toBe(0);
            expect(win.bottomHeight).toBe(500 * 50 - 100);
        });

        it('should keep only the last visible block on bottom rubber-band overscroll instead of mounting all blocks', () => {
            const doc = buildUniformDoc(300, 50);
            const win = calculateViewportWindow({
                scrollTop: 16000,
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
            const visibleStates = Array.from({ length: 20 }, (_, i) => !(i >= 5 && i <= 14));
            const doc = buildUniformDoc(20, 100, visibleStates);

            const win = calculateViewportWindow({
                scrollTop: 300,
                businessTop: 0,
                viewportHeight: 400,
                overscanPx: 0,
                heights: doc.heights,
                accumulatedHeights: doc.accumulatedHeights,
                visibleStates: doc.visibleStates
            });

            expect(win.indices).toEqual([3, 4, 15, 16]);
            expect(win.topHeight).toBe(300);
            expect(win.bottomHeight).toBe(300);
        });

        it('should include floating host when pinned start lands on a preceding hidden block', () => {
            // Exact review reproduction: 5 blocks (50px rough), visibleStates = [true, true, false, true, true],
            // index 3 is floating paragraph whose host is index 1.
            const visibleStates = [true, true, false, true, true];
            const isFloating = (idx: number) => idx === 3;
            const snap = buildVirtualHeights({
                count: 5,
                visibleStates,
                isFloating,
                getCachedHeight: () => null,
                getRoughHeight: () => 50
            });

            const win = calculateViewportWindow({
                scrollTop: 100,
                businessTop: 0,
                viewportHeight: 50,
                overscanPx: 0,
                heights: snap.heights,
                accumulatedHeights: snap.accumulatedHeights,
                visibleStates,
                isFloating,
                selectionPinRange: { startIndex: 2, endIndex: 3 }
            });

            expect(win.indices).toEqual([1, 3, 4]);
            expect(win.topHeight).toBe(50);
            expect(win.bottomHeight).toBe(0);
        });

        it('should keep floating image and its wrapped paragraphs mounted together and never drop orphan floating block 0 at top', () => {
            const isFloating = (i: number) => i === 2 || i === 3;
            const visibleStates = Array.from({ length: 10 }, () => true);
            const snap = buildVirtualHeights({
                count: 10,
                visibleStates,
                isFloating,
                getCachedHeight: i => (i === 1 ? 300 : null),
                getRoughHeight: () => 50
            });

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

    describe('selectVisualAnchor, projectAnchorOffsetForScroll & computeAnchorScrollAdjustment', () => {
        const sampleBlocks: RenderedBlockRect[] = [
            { key: 'b10', index: 10, offsetTopFromViewport: -180, offsetBottomFromViewport: -20 },
            { key: 'b11', index: 11, offsetTopFromViewport: -20, offsetBottomFromViewport: 40 },
            { key: 'b12', index: 12, offsetTopFromViewport: 40, offsetBottomFromViewport: 120 }
        ];

        it('should select the first block overlapping the visible viewport that remains mounted after update', () => {
            const anchor = selectVisualAnchor(sampleBlocks, 800, new Set(['b10', 'b11', 'b12']));
            expect(anchor).toEqual({ key: 'b11', index: 11, offsetTopFromViewport: -20 });

            const fallbackAnchor = selectVisualAnchor(sampleBlocks, 800, new Set(['b12']));
            expect(fallbackAnchor).toEqual({ key: 'b12', index: 12, offsetTopFromViewport: 40 });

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

        it('should project baseline anchor offset across user scrolls for async ResizeObserver 34px -> 600px expansion', () => {
            // Baseline captured at scrollTop = 2000: anchor b15 sat at +40px from viewport top
            const baselineAnchor = { key: 'b15', index: 15, offsetTopFromViewport: 40 };
            // User scrolled down +15px to 2015 before an async image above b15 expanded 34px -> 600px (+566px)
            // In ResizeObserver callback, browser has already applied new layout so b15's DOM top is now 40 - 15 + 566 = 591px
            const projectedAnchor = projectAnchorOffsetForScroll(baselineAnchor, 2000, 2015);
            expect(projectedAnchor).toEqual({ key: 'b15', index: 15, offsetTopFromViewport: 25 });

            const delta = computeAnchorScrollAdjustment({
                anchor: projectedAnchor,
                nextOffsetTopFromViewport: 591,
                currentScrollTop: 2015
            });
            expect(delta).toBe(566);
        });

        it('should compute exact positive and negative scrollTop deltas and clamp at scrollTop >= 0', () => {
            const anchor = { key: 'b11', index: 11, offsetTopFromViewport: 20 };

            expect(
                computeAnchorScrollAdjustment({
                    anchor,
                    nextOffsetTopFromViewport: 586,
                    currentScrollTop: 3000
                })
            ).toBe(566);

            expect(
                computeAnchorScrollAdjustment({
                    anchor,
                    nextOffsetTopFromViewport: -202,
                    currentScrollTop: 3000
                })
            ).toBe(-222);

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
            expect(guard.consumeIfEcho(5300.5)).toBeFalse();

            guard.recordProgrammaticScroll(5300);
            expect(guard.consumeIfEcho(5240)).toBeFalse();
            expect(guard.consumeIfEcho(5300)).toBeFalse();

            guard.recordProgrammaticScroll(1200);
            guard.clear();
            expect(guard.consumeIfEcho(1200)).toBeFalse();
        });
    });
});
