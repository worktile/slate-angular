import { DOMNode } from 'slate-dom';
import { getZeroTextNode } from './dom';

export const SLATE_ELEMENT_SELECT_ATTR = 'data-slate-node-select';

export function isElementSelectNode(node: DOMNode | null): boolean {
    if (!node) {
        return false;
    }
    return !!(
        node.parentElement?.hasAttribute(SLATE_ELEMENT_SELECT_ATTR) ||
        (node instanceof HTMLElement && node.hasAttribute(SLATE_ELEMENT_SELECT_ATTR))
    );
}

export function getOrCreateElementSelectNode(editorElement: HTMLElement): Text {
    let anchor = editorElement.querySelector<HTMLElement>(`:scope > [${SLATE_ELEMENT_SELECT_ATTR}]`);
    if (!anchor) {
        anchor = editorElement.ownerDocument.createElement('span');
        anchor.setAttribute(SLATE_ELEMENT_SELECT_ATTR, 'true');
        anchor.style.position = 'fixed';
        anchor.style.top = '0';
        anchor.style.left = '0';
        anchor.style.width = '0';
        anchor.style.height = '0';
        anchor.style.overflow = 'hidden';
        anchor.style.opacity = '0';
        anchor.style.pointerEvents = 'none';
        anchor.style.caretColor = 'transparent';
        anchor.style.userSelect = 'text';
        anchor.appendChild(getZeroTextNode());
        editorElement.appendChild(anchor);
    }
    // A cancelled IME composition can empty the text or leave extra nodes behind.
    if (anchor.childNodes.length !== 1 || anchor.firstChild?.nodeType !== Node.TEXT_NODE || anchor.firstChild.textContent !== '\uFEFF') {
        anchor.replaceChildren(getZeroTextNode());
    }
    return anchor.firstChild as Text;
}
