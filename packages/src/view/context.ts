import { NodeEntry, Range, Element, Ancestor, Text, Path, LeafPosition } from 'slate';
import { AngularEditor } from '../plugins/angular-editor';
import { ViewType } from '../types/view';

export interface SlateViewContext<T extends AngularEditor = AngularEditor> {
    editor: T;
    trackBy: (element: Element) => any;
    renderElement?: (element: Element) => ViewType | null;
    renderLeaf?: (text: Text) => ViewType | null;
    renderText?: (text: Text) => ViewType | null;
    isStrictDecorate: boolean;
}

export interface SlateChildrenContext {
    parent: Ancestor;
    selection: Range | null;
    decorations: Range[];
    decorate: (entry: NodeEntry) => Range[];
    readonly: boolean;
}

export interface SlateElementContext<T extends Element = Element> {
    element: T;
    selection: Range | null;
    /** Ancestors forward a whole-element selection here. The target sets null to stop it. */
    childrenSelection?: Range | null;
    decorations: Range[];
    attributes: SlateElementAttributes;
    contentEditable?: boolean;
    decorate: (entry: NodeEntry) => Range[];
    readonly: boolean;
}

export interface SlateTextContext<T extends Text = Text> {
    text: T;
    decorations: Range[];
    isLast: boolean;
    parent: Element;
}

export interface SlateLeafContext {
    leaf: Text;
    leafPosition?: LeafPosition;
    text: Text;
    parent: Element;
    isLast: boolean;
    index: number;
}

export interface SlateElementAttributes {
    'data-slate-node': 'element';
    'data-slate-void'?: boolean;
    'data-slate-inline'?: boolean;
    'data-slate-key'?: string;
    dir?: 'rtl';
}

export interface SlateStringContext {
    text: string;
    elementStringLength: number;
    type: 'string' | 'lineBreakEmptyString';
}
