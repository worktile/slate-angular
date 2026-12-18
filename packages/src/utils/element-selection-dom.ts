import { DOMNode, isDOMElement } from 'slate-dom';
import { getZeroTextNode } from './dom';

export const SLATE_ELEMENT_SELECT_ATTR = 'data-slate-node-select';

// Only clicks inside an explicitly non-editable region can select a whole element.
// SVG descendants of editable content do not implement HTMLElement.isContentEditable.
export function isElementSelectionTarget(node: DOMNode): boolean {
    const target = isDOMElement(node) ? node : node.parentElement;
    return (
        target?.closest('[contenteditable]')?.getAttribute('contenteditable') === 'false' &&
        !target.closest('input, textarea, select, [card-target="card-left"], [card-target="card-right"]')
    );
}

export function isElementSelectNode(node: DOMNode | null): boolean {
    if (!node) {
        return false;
    }
    return !!(
        node.parentElement?.hasAttribute(SLATE_ELEMENT_SELECT_ATTR) ||
        (isDOMElement(node) && node.hasAttribute(SLATE_ELEMENT_SELECT_ATTR))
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
