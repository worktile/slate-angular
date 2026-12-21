import { Element } from 'slate';

export interface ClipboardData {
    files?: File[];
    elements?: Element[];
    /** The source selection covered the whole element, including its wrapper. */
    isWholeElement?: boolean;
    text?: string;
    html?: string;
}

export type OriginEvent = 'drag' | 'copy' | 'cut';
