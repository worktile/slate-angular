import { DOMElement, DOMNode, DOMText, isDOMElement, isDOMNode } from 'slate-dom';

export const SlateFragmentAttributeKey = 'data-slate-angular-fragment';

/**
 * Get x-slate-fragment attribute from data-slate-angular-fragment
 */
const catchSlateFragment = /data-slate-angular-fragment="(.+?)"/m;
export const getSlateFragmentAttribute = (htmlData: string): string | void => {
    const [, fragment] = htmlData.match(catchSlateFragment) || [];
    return fragment;
};

/**
 * Check if a DOM node is an element node.
 */
export const isDOMText = (value: any): value is DOMText => {
    return isDOMNode(value) && value.nodeType === 3;
};

/**
 * Get a plaintext representation of the content of a node, accounting for block
 * elements which get a newline appended.
 *
 * The domNode must be attached to the DOM.
 */
export const getPlainText = (domNode: DOMNode) => {
    let text = '';

    if (isDOMText(domNode) && domNode.nodeValue) {
        return domNode.nodeValue;
    }

    if (isDOMElement(domNode)) {
        for (const childNode of Array.from(domNode.childNodes)) {
            text += getPlainText(childNode);
        }

        const display = getComputedStyle(domNode).getPropertyValue('display');

        if (display === 'block' || display === 'list' || domNode.tagName === 'BR') {
            text += '\n';
        }
    }

    return text;
};

/**
 * Get the dom selection from Shadow Root if possible, otherwise from the document
 */
export const getSelection = (root: Document | ShadowRoot): Selection | null => {
    if ((root as { getSelection: () => Selection }).getSelection != null) {
        return (root as { getSelection: () => Selection }).getSelection();
    }
    return document.getSelection();
};

const NON_TEXT_INPUT_TYPES = ['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'];

/**
 * Check if an element accepts text input, e.g. <input type="text">, <textarea> or a contenteditable element
 */
export const isTextEditableElement = (element: globalThis.Element | null | undefined): boolean => {
    if (!isDOMElement(element)) {
        return false;
    }
    if (element.tagName === 'TEXTAREA') {
        return true;
    }
    if (element.tagName === 'INPUT') {
        return !NON_TEXT_INPUT_TYPES.includes((element as HTMLInputElement).type);
    }
    return (element as HTMLElement).isContentEditable;
};

export const getContentHeight = (element: globalThis.Element | null) => {
    if (!element) return 0;
    const style = window.getComputedStyle(element);
    const boxSizing = style.boxSizing;
    const height = parseFloat(style.height) || 0;
    const paddingTop = parseFloat(style.paddingTop) || 0;
    const paddingBottom = parseFloat(style.paddingBottom) || 0;
    const totalPadding = paddingTop + paddingBottom;

    const borderTop = parseFloat(style.borderTopWidth) || 0;
    const borderBottom = parseFloat(style.borderBottomWidth) || 0;
    const totalBorder = borderTop + borderBottom;

    let contentHeight;
    if (boxSizing === 'border-box') {
        contentHeight = height - totalPadding - totalBorder;
    } else {
        contentHeight = height;
    }

    return Math.max(contentHeight, 0);
};

export const getZeroTextNode = (): DOMText => {
    return document.createTextNode('\uFEFF');
};

const isSelectableVisibleElement = (element: globalThis.Element): boolean => {
    const view = element.ownerDocument?.defaultView || window;
    const style = view.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') {
        return false;
    }
    const userSelect = style.userSelect || (style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect;
    return userSelect !== 'none';
};

/**
 * Check whether a non-collapsed DOM range starts inside the editor and extends only up to
 * an external boundary without selecting any visible selectable text outside the editor.
 */
export const isTrailingExternalBoundaryRange = (editorElement: DOMElement, domRange: globalThis.Range): boolean => {
    if (domRange.collapsed) {
        return false;
    }
    if (!editorElement.contains(domRange.startContainer) || editorElement.contains(domRange.endContainer)) {
        return false;
    }
    const doc = editorElement.ownerDocument;
    if (!doc) {
        return false;
    }

    let afterRange: globalThis.Range;
    try {
        afterRange = doc.createRange();
        afterRange.setStartAfter(editorElement);
        afterRange.setEnd(domRange.endContainer, domRange.endOffset);
    } catch {
        return false;
    }

    if (afterRange.collapsed) {
        return true;
    }

    const hasSelectableVisibleText = (textNode: Text): boolean => {
        if (editorElement.contains(textNode)) {
            return false;
        }
        const value = textNode.nodeValue || '';
        const start = textNode === afterRange.startContainer ? afterRange.startOffset : 0;
        const end = textNode === afterRange.endContainer ? afterRange.endOffset : value.length;
        if (end <= start || !value.slice(start, end).trim()) {
            return false;
        }
        const parentEl = textNode.parentElement;
        return !parentEl || isSelectableVisibleElement(parentEl);
    };

    const root = afterRange.commonAncestorContainer;
    if (root.nodeType === 3) {
        return !hasSelectableVisibleText(root as Text);
    }

    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
        const textNode = walker.currentNode as Text;
        if (afterRange.intersectsNode(textNode) && hasSelectableVisibleText(textNode)) {
            return false;
        }
    }

    return true;
};
