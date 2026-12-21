import { Element } from 'slate';
import { ClipboardData } from '../../types/clipboard';
import { isClipboardReadSupported, isClipboardWriteSupported, isClipboardWriteTextSupported } from './common';
import { getDataTransferClipboard, setDataTransferClipboard, setDataTransferClipboardText } from './data-transfer';
import { getNavigatorClipboard, setNavigatorClipboard } from './navigator-clipboard';
import { getSlateFragmentAttribute, SlateFragmentAttributeKey } from '../dom';

export const buildHTMLText = (wrapper: HTMLElement, attach: HTMLElement, data: Element[]) => {
    const stringObj = JSON.stringify(data);
    const encoded = window.btoa(encodeURIComponent(stringObj));
    attach.setAttribute(SlateFragmentAttributeKey, encoded);
    return wrapper.innerHTML;
};

export const getClipboardFromHTMLText = (html: string): ClipboardData | null => {
    const fragmentAttribute = getSlateFragmentAttribute(html);
    if (fragmentAttribute) {
        try {
            const decoded = decodeURIComponent(window.atob(fragmentAttribute));
            const result = JSON.parse(decoded);
            if (result && Array.isArray(result) && result.length > 0) {
                const data: ClipboardData = { elements: result };
                if (/<div\b[^<>]*\sdata-slate-angular-whole-element="true"/.test(html)) {
                    data.isWholeElement = true;
                }
                return data;
            }
        } catch (error) {
            console.error(error);
            return null;
        }
    }
    return null;
};

export const createClipboardData = (html: string, elements: Element[], text: string, files: File[]): ClipboardData => {
    const data = { elements, text, html, files };
    return data;
};

export const getClipboardData = async (dataTransfer?: DataTransfer): Promise<ClipboardData | null> => {
    let clipboardData: ClipboardData | null = null;
    if (dataTransfer) {
        let filesData = {};
        if (dataTransfer.files.length) {
            filesData = { ...filesData, files: Array.from(dataTransfer.files) };
        }
        clipboardData = getDataTransferClipboard(dataTransfer);
        return { ...clipboardData, ...filesData };
    }
    if (isClipboardReadSupported()) {
        return await getNavigatorClipboard();
    }
    return clipboardData;
};

/**
 * @param wrapper get wrapper.innerHTML string which will be written in clipboard
 * @param attach attach must be child element of wrapper which will be attached json data
 * @returns void
 */
export const setClipboardData = async (
    clipboardData: ClipboardData,
    wrapper: HTMLElement,
    attach: HTMLElement,
    dataTransfer?: Pick<DataTransfer, 'getData' | 'setData'>
) => {
    if (!clipboardData) {
        return;
    }
    const { elements, text } = clipboardData;
    if (isClipboardWriteSupported()) {
        const htmlText = buildHTMLText(wrapper, attach, elements!);
        // TODO
        // maybe fail to write when copy some cell in table
        return await setNavigatorClipboard(htmlText, elements!, text);
    }

    if (dataTransfer) {
        const htmlText = buildHTMLText(wrapper, attach, elements!);
        setDataTransferClipboard(dataTransfer, htmlText);
        setDataTransferClipboardText(dataTransfer, text!);
        return;
    }

    const htmlText = buildHTMLText(wrapper, attach, elements!);
    // Compatible with situations where navigator.clipboard.write is not supported and dataTransfer is empty
    // Such as contextmenu copy in Firefox.
    if (isClipboardWriteTextSupported()) {
        return await navigator.clipboard.writeText(htmlText);
    } else {
        return await fallbackCopyText(htmlText);
    }
};

export const fallbackCopyText = async (text: string): Promise<void> => {
    return new Promise((resolve, reject) => {
        const textArea = document.createElement('textarea');
        textArea.value = text;
        textArea.style.position = 'fixed';
        textArea.style.left = '-999999px';
        textArea.style.top = '-999999px';
        textArea.style.opacity = '0';

        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();

        try {
            const successful = document.execCommand('copy');
            document.body.removeChild(textArea);

            if (successful) {
                resolve();
            } else {
                reject(new Error('execCommand error'));
            }
        } catch (err) {
            document.body.removeChild(textArea);
            reject(err);
        }
    });
};
