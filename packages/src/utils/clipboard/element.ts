import type { Editor, Element } from 'slate';
import { getPlainTextFromFragment } from '../visible-selection';
import { buildHTMLText, setClipboardData } from './clipboard';
import { setDataTransferClipboard, setDataTransferClipboardText } from './data-transfer';

export function setElementClipboardData(editor: Editor, element: Element, dataTransfer?: DataTransfer | null): void {
    // The DOM selection is a hidden caret. Copy the model so header controls stay out of the clipboard.
    const elements = [element];
    const text = getPlainTextFromFragment(editor, elements);
    const wrapper = document.createElement('div');
    const content = wrapper.appendChild(document.createElement('div'));
    content.style.whiteSpace = 'pre-wrap';
    content.textContent = text;

    // A copy or cut event must receive its data synchronously.
    if (dataTransfer) {
        setDataTransferClipboard(dataTransfer, buildHTMLText(wrapper, content, elements));
        setDataTransferClipboardText(dataTransfer, text);
        return;
    }
    setClipboardData({ text, elements }, wrapper, content);
}
