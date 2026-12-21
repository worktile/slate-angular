import { DOMNode, DOMSelection } from 'slate-dom';
import { ElementPointOffset } from './element-point';

export const FAKE_LEFT_BLOCK_CARD_OFFSET = ElementPointOffset.Before;

export const FAKE_RIGHT_BLOCK_CARD_OFFSET = ElementPointOffset.After;

export function hasBlockCardWithNode(node: DOMNode | null) {
    return !!(
        node &&
        (node.parentElement?.hasAttribute('card-target') || (node instanceof HTMLElement && node.hasAttribute('card-target')))
    );
}

export function hasBlockCard(selection: DOMSelection | null) {
    return hasBlockCardWithNode(selection?.anchorNode ?? null) || hasBlockCardWithNode(selection?.focusNode ?? null);
}

export function getCardTargetAttribute(node: DOMNode) {
    return (
        (node.parentElement?.attributes as any)?.['card-target'] ||
        (node instanceof HTMLElement && (node.attributes as any)['card-target'])
    );
}

export function isCardLeft(node: DOMNode) {
    const cardTarget = getCardTargetAttribute(node);
    return cardTarget && cardTarget.nodeValue === 'card-left';
}

export function isCardLeftByTargetAttr(targetAttr: any) {
    return targetAttr && targetAttr.nodeValue === 'card-left';
}

export function isCardRightByTargetAttr(targetAttr: any) {
    return targetAttr && targetAttr.nodeValue === 'card-right';
}

export function isCardCenterByTargetAttr(targetAttr: any) {
    return targetAttr && targetAttr.nodeValue === 'card-center';
}
