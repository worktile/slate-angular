import { Descendant, Editor, Element, Node, Path, Point, Range, Text as SlateText } from 'slate';
import { AngularEditor } from '../plugins/angular-editor';

const isRootIndexVisible = (editor: AngularEditor, index: number, visibleStates?: boolean[]): boolean => {
    if (visibleStates && index < visibleStates.length) {
        return visibleStates[index] !== false;
    }
    const child = editor.children[index];
    return !Element.isElement(child) || editor.isVisible(child);
};

export const isPointVisible = (editor: AngularEditor, point: Point, visibleStates?: boolean[]): boolean => {
    const rootIndex = point.path[0];
    if (rootIndex === undefined || rootIndex < 0 || rootIndex >= editor.children.length) {
        return false;
    }
    if (!isRootIndexVisible(editor, rootIndex, visibleStates)) {
        return false;
    }
    if (!Node.has(editor, point.path)) {
        return false;
    }

    let current: Node = editor;
    for (let i = 0; i < point.path.length - 1; i++) {
        const child: Descendant | undefined = (current as Element | Editor).children[point.path[i]];
        if (!child) {
            return false;
        }
        if (Element.isElement(child)) {
            if (Editor.isVoid(editor, child)) {
                return true;
            }
            if (!editor.isExpanded(child)) {
                return false;
            }
        }
        current = child;
    }
    return true;
};

const findBoundaryVisiblePoint = (
    editor: AngularEditor,
    node: Descendant,
    path: Path,
    minPoint: Point,
    maxPoint: Point,
    edge: 'start' | 'end'
): Point | null => {
    if (Path.isBefore(path, minPoint.path) || Path.isAfter(path, maxPoint.path)) {
        return null;
    }

    if (SlateText.isText(node)) {
        const minOffset = Path.equals(path, minPoint.path) ? minPoint.offset : 0;
        const maxOffset = Path.equals(path, maxPoint.path) ? maxPoint.offset : node.text.length;
        if (minOffset > maxOffset) {
            return null;
        }
        return {
            path,
            offset: edge === 'start' ? minOffset : maxOffset
        };
    }

    if (Element.isElement(node)) {
        if (Editor.isVoid(editor, node)) {
            const point = edge === 'start' ? Editor.start(editor, path) : Editor.end(editor, path);
            if (Point.isBefore(point, minPoint) || Point.isAfter(point, maxPoint)) {
                return null;
            }
            return point;
        }

        if (!editor.isExpanded(node)) {
            return null;
        }

        if (edge === 'start') {
            for (let i = 0; i < node.children.length; i++) {
                const point = findBoundaryVisiblePoint(editor, node.children[i], [...path, i], minPoint, maxPoint, 'start');
                if (point) {
                    return point;
                }
            }
        } else {
            for (let i = node.children.length - 1; i >= 0; i--) {
                const point = findBoundaryVisiblePoint(editor, node.children[i], [...path, i], minPoint, maxPoint, 'end');
                if (point) {
                    return point;
                }
            }
        }
    }

    return null;
};

/**
 * Clamp a Slate selection to the visible and expanded range that has rendered DOM.
 * - Returns the original selection when both endpoints are visible and expanded.
 * - Returns null for collapsed selections landing in invisible/unexpanded nodes,
 *   or expanded selections that do not intersect any visible and expanded node.
 * - Preserves selection direction (forward/backward).
 */
export const clampSelectionToVisibleRange = (editor: AngularEditor, selection: Range, visibleStates?: boolean[]): Range | null => {
    const resolvedVisibleStates = visibleStates ?? editor.getAllVisibleStates();
    const anchorVisible = isPointVisible(editor, selection.anchor, resolvedVisibleStates);
    const focusVisible = isPointVisible(editor, selection.focus, resolvedVisibleStates);

    if (anchorVisible && focusVisible) {
        return selection;
    }

    if (Range.isCollapsed(selection)) {
        return null;
    }

    const [start, end] = Range.edges(selection);
    const isBackward = Range.isBackward(selection);
    const startVisible = isBackward ? focusVisible : anchorVisible;
    const endVisible = isBackward ? anchorVisible : focusVisible;

    const startRootIndex = Math.max(0, start.path[0] ?? 0);
    const endRootIndex = Math.min(editor.children.length - 1, end.path[0] ?? editor.children.length - 1);
    if (startRootIndex > endRootIndex) {
        return null;
    }

    let clampedStart: Point | null = startVisible ? start : null;
    if (!clampedStart) {
        for (let i = startRootIndex; i <= endRootIndex; i++) {
            if (!isRootIndexVisible(editor, i, resolvedVisibleStates)) {
                continue;
            }
            const point = findBoundaryVisiblePoint(editor, editor.children[i], [i], start, end, 'start');
            if (point) {
                clampedStart = point;
                break;
            }
        }
    }

    let clampedEnd: Point | null = endVisible ? end : null;
    if (!clampedEnd) {
        for (let i = endRootIndex; i >= startRootIndex; i--) {
            if (!isRootIndexVisible(editor, i, resolvedVisibleStates)) {
                continue;
            }
            const point = findBoundaryVisiblePoint(editor, editor.children[i], [i], start, end, 'end');
            if (point) {
                clampedEnd = point;
                break;
            }
        }
    }

    if (!clampedStart || !clampedEnd || Point.isBefore(clampedEnd, clampedStart)) {
        return null;
    }

    return isBackward ? { anchor: clampedEnd, focus: clampedStart } : { anchor: clampedStart, focus: clampedEnd };
};

export const hasInvisibleNodesInRange = (editor: AngularEditor, range: Range, visibleStates?: boolean[]): boolean => {
    const resolvedVisibleStates = visibleStates ?? editor.getAllVisibleStates();
    const [start, end] = Range.edges(range);
    const startRootIndex = Math.max(0, start.path[0] ?? 0);
    const endRootIndex = Math.min(editor.children.length - 1, end.path[0] ?? editor.children.length - 1);
    if (startRootIndex > endRootIndex) {
        return false;
    }

    const hasUnexpandedInNode = (node: Descendant, path: Path): boolean => {
        if (Path.isBefore(path, start.path) || Path.isAfter(path, end.path)) {
            return false;
        }
        if (Element.isElement(node)) {
            if (Editor.isVoid(editor, node)) {
                return false;
            }
            if (!editor.isExpanded(node)) {
                return true;
            }
            return node.children.some((child, i) => hasUnexpandedInNode(child, [...path, i]));
        }
        return false;
    };

    for (let i = startRootIndex; i <= endRootIndex; i++) {
        if (!isRootIndexVisible(editor, i, resolvedVisibleStates)) {
            return true;
        }
        if (hasUnexpandedInNode(editor.children[i], [i])) {
            return true;
        }
    }

    return false;
};

export const getPlainTextFromFragment = (editor: Editor, nodes: Descendant[]): string => {
    return nodes
        .map(node => {
            if (SlateText.isText(node)) {
                return node.text;
            }
            if (Element.isElement(node)) {
                const hasBlockChild = node.children.some(child => Element.isElement(child) && !Editor.isInline(editor, child));
                if (hasBlockChild) {
                    return getPlainTextFromFragment(editor, node.children);
                }
                return Node.string(node);
            }
            return '';
        })
        .join('\n');
};
