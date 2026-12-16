import { Node, Editor, Range, Selection } from 'slate';
import { BaseElementComponent } from '../view/base';
import { BaseFlavour } from '../view/flavour/base';

/**
 * Symbols.
 */

export const PLACEHOLDER_SYMBOL = Symbol('placeholder') as unknown as string;

/**
 * Weak map for associating the html element with the component.
 */
export const ELEMENT_TO_COMPONENT: WeakMap<Node, BaseElementComponent | BaseFlavour> = new WeakMap();

export const TEXT_TO_LEAVES_RENDER: WeakMap<Node, { syncDOM(): void }> = new WeakMap();

export interface ClampedDOMSelectionRecord {
    selection: Range;
    domSelection: Range;
}

export const EDITOR_TO_VIRTUAL_SCROLL_SELECTION = new WeakMap<Editor, Selection | null>();

export const EDITOR_TO_CLAMPED_SELECTION = new WeakMap<Editor, ClampedDOMSelectionRecord | null>();

export const EDITOR_TO_AFTER_VIEW_INIT_QUEUE: WeakMap<Editor, (() => void)[]> = new WeakMap();
