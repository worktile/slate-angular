import { Editor, Element, Node, NodeEntry, Path, Point, Range } from 'slate';
import type { AngularEditor } from '../plugins/angular-editor';

export enum ElementPointOffset {
    Before = -1,
    After = -2,
    Selected = -3
}

export function createElementPoint(path: Path, offset: ElementPointOffset): Point {
    return { path, offset };
}

export function isSelectedElementPoint(point: Point): boolean {
    return point.offset === ElementPointOffset.Selected;
}

export function isElementSelection(selection: Range | null): boolean {
    return !!selection && isSelectedElementPoint(selection.anchor) && Range.isCollapsed(selection);
}

export function getSelectableElement(editor: AngularEditor, path: Path): NodeEntry<Element> | null {
    const node = Node.getIf(editor, path);
    return Element.isElement(node) && !Editor.isVoid(editor, node) && editor.isSelectableElement(node) ? [node, path] : null;
}

export function getSelectedElement(editor: AngularEditor): NodeEntry<Element> | null {
    return editor.selection && isElementSelection(editor.selection) ? getSelectableElement(editor, editor.selection.anchor.path) : null;
}
