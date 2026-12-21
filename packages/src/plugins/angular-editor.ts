import { Editor, Node, Path, Transforms, Element } from 'slate';
import { Injector } from '@angular/core';
import { SlateError } from '../types/error';
import { FAKE_LEFT_BLOCK_CARD_OFFSET, FAKE_RIGHT_BLOCK_CARD_OFFSET } from '../utils/block-card';
import { ELEMENT_SELECTION_OFFSET, getElementSelectionTarget, getSelectedElement } from '../utils/element-selection';
import { CustomDOMEditor } from './with-dom';
import { DOMEditor, EDITOR_TO_ELEMENT, IS_FOCUSED, NODE_TO_ELEMENT } from 'slate-dom';
import { getSelection } from '../utils/dom';
import { ClipboardData } from '../types/clipboard';
import { isPointVisible } from '../utils/visible-selection';
import { EDITOR_TO_VIRTUAL_SCROLL_CONFIG } from '../utils/virtual-scroll';

/**
 * An Angular and DOM-specific version of the `Editor` interface.
 */
export interface AngularEditor extends CustomDOMEditor {
    deleteCutData: () => void;
    selectAll: () => void;
    isVisible: (element: Element) => boolean;
    getAllVisibleStates: () => boolean[];
    onKeydown: (event: KeyboardEvent) => void;
    onClick: (event: MouseEvent) => void;
    injector: Injector;
    isBlockCard: (node: Node) => boolean;
    /** Opt non-void elements into whole-element selection. Disabled by default. */
    isSelectableElement: (element: Element) => boolean;
    isExpanded: (node: Element) => boolean;
    isFloating: (node: Element) => boolean;
    getRoughHeight: (node: Element, defaultHeight?: number) => number;
    onError: (errorData: SlateError) => void;
    customInsertFragmentData: (data: DataTransfer, clipboardData: ClipboardData | null) => Promise<boolean>;
    customInsertTextData: (data: DataTransfer) => Promise<boolean>;
}

export const AngularEditor = {
    ...CustomDOMEditor,
    /**
     * handle editor error.
     */

    onError(errorData: SlateError) {
        if (errorData.nativeError) {
            throw errorData.nativeError;
        }
    },

    /**
     * onKeydown hook.
     */
    onKeydown(editor: AngularEditor, data: KeyboardEvent): void {
        editor.onKeydown(data);
    },

    /**
     * onClick hook.
     */
    onClick(editor: AngularEditor, data: MouseEvent): void {
        editor.onClick(data);
    },

    deleteCutData(editor: AngularEditor): void {
        editor.deleteCutData();
    },

    isLeafBlock(editor: AngularEditor, node: Node): boolean {
        return Element.isElement(node) && !editor.isInline(node) && Editor.hasInlines(editor, node);
    },

    /** Select an opted-in element and focus the editor. On failure, leave the selection and focus unchanged. */
    selectElement(editor: AngularEditor, path: Path): boolean {
        if (DOMEditor.isReadOnly(editor)) return false;
        const entry = getElementSelectionTarget(editor, path);
        if (!entry || !editor.isSelectableElement(entry[0])) return false;

        const point = { path, offset: ELEMENT_SELECTION_OFFSET };
        if (!isPointVisible(editor, point)) return false;

        const previous = editor.selection;
        Transforms.select(editor, point);
        const el = EDITOR_TO_ELEMENT.get(editor);
        el?.focus({ preventScroll: true });

        // Slate skips identical selections, but a header control may have moved the native caret.
        if (el && editor.selection === previous && NODE_TO_ELEMENT.has(entry[0])) {
            const root = DOMEditor.findDocumentOrShadowRoot(editor);
            getSelection(root)?.collapse(...DOMEditor.toDOMPoint(editor, point));
        }
        return true;
    },

    /** Return the whole selected element, or null for text selections and block card cursors. */
    getSelectedElement,

    /** Whether the editor has a whole-element selection at any path. */
    isElementSelected(editor: Editor): boolean {
        return getSelectedElement(editor) !== null;
    },

    /**
     * move native selection to card-left or card-right
     * @param editor
     * @param blockCardNode
     * @param options
     */
    moveBlockCard(
        editor: AngularEditor,
        blockCardNode: Node,
        options: {
            direction: 'left' | 'right';
        }
    ) {
        const cursorNode = AngularEditor.getCardCursorNode(editor, blockCardNode, options);
        const window = AngularEditor.getWindow(editor);
        const domSelection = window.getSelection();
        domSelection!.setBaseAndExtent(cursorNode!, 1, cursorNode!, 1);
    },

    /**
     * move slate selection to card-left or card-right
     * @param editor
     * @param path
     * @param options
     */
    moveBlockCardCursor(
        editor: AngularEditor,
        path: Path,
        options: {
            direction: 'left' | 'right';
        }
    ) {
        const cursor = {
            path,
            offset: options.direction === 'left' ? FAKE_LEFT_BLOCK_CARD_OFFSET : FAKE_RIGHT_BLOCK_CARD_OFFSET
        };
        Transforms.select(editor, { anchor: cursor, focus: cursor });
    },
    focus: (editor: AngularEditor, options = { retries: 5 }) => {
        // Return if already focused
        if (IS_FOCUSED.get(editor)) {
            return;
        }

        // Return if no dom node is associated with the editor, which means the editor is not yet mounted
        // or has been unmounted. This can happen especially, while retrying to focus the editor.
        if (!EDITOR_TO_ELEMENT.get(editor)) {
            return;
        }

        IS_FOCUSED.set(editor, true);
        const el = DOMEditor.toDOMNode(editor, editor);
        const root = DOMEditor.findDocumentOrShadowRoot(editor);
        if (root.activeElement !== el) {
            // IS_FOCUSED should be set before calling el.focus() to ensure that
            // FocusedContext is updated to the correct value
            el.focus({ preventScroll: true });
        }
    },
    isEnabledVirtualScroll(editor: AngularEditor): boolean {
        const config = EDITOR_TO_VIRTUAL_SCROLL_CONFIG.get(editor);
        return config?.enabled || false;
    }
};
