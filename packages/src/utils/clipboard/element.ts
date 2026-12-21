import type { Editor, Element } from 'slate';
import { getPlainTextFromFragment } from '../visible-selection';
import { buildHTMLText, setClipboardData } from './clipboard';
import { setDataTransferClipboard, setDataTransferClipboardText } from './data-transfer';

export function setElementClipboardData(editor: Editor, dataTransfer?: Pick<DataTransfer, 'getData' | 'setData'> | null): void {
    // The hidden caret has no DOM content. Use the same fragment hooks as text copy.
    const elements = editor.getFragment() as Element[];
    if (!elements.length) return;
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
