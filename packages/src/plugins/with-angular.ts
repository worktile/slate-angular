import { Editor, Element, Node, Operation, Path, PathRef, Range, Transforms } from 'slate';
import { ClipboardData, OriginEvent } from '../types/clipboard';
import { SlateError } from '../types/error';
import {
    buildHTMLText,
    clampSelectionToVisibleRange,
    completeTable,
    EDITOR_TO_CLAMPED_SELECTION,
    EDITOR_TO_VIRTUAL_SCROLL_SELECTION,
    getClipboardData,
    getPlainTextFromFragment,
    hasInvisibleNodesInRange,
    isInvalidTable,
    setClipboardData,
    setDataTransferClipboard,
    setDataTransferClipboardText,
    VIRTUAL_SCROLL_DEFAULT_BLOCK_HEIGHT
} from '../utils';
import { getElementSelectionPath } from '../utils/element-selection';
import { withElementSelection } from './with-element-selection';
import { AngularEditor } from './angular-editor';
import { Key, NODE_TO_KEY, withDOM } from 'slate-dom';
import { getPlainText, isDOMText } from '../utils/dom';

export const withAngular = <T extends Editor>(editor: T, clipboardFormatKey = 'x-slate-fragment') => {
    let e = editor as T & AngularEditor;
    let { apply } = e;

    e = withDOM(e, clipboardFormatKey);
    e = withElementSelection(e);

    e.setFragmentData = (dataTransfer?: Pick<DataTransfer, 'getData' | 'setData'>, originEvent?: OriginEvent) => {
        const { selection } = e;

        if (!selection) {
            return;
        }

        if (getElementSelectionPath(selection)) {
            if (originEvent !== 'drag') setElementClipboardData(e, dataTransfer);
            return;
        }

        const [start] = Range.edges(selection);
        const startVoid = Editor.void(e, { at: start.path });

        if (Range.isCollapsed(selection) && !startVoid) {
            return;
        }

        // Create a fake selection so that we can add a Base64-encoded copy of the
        // fragment to the HTML, to decode on future pastes.
        let domSelection: Range | null = selection;
        if (AngularEditor.isEnabledVirtualScroll(e)) {
            const virtualScrollSelection = EDITOR_TO_VIRTUAL_SCROLL_SELECTION.get(e);
            if (virtualScrollSelection) {
                domSelection = virtualScrollSelection;
            }
        }
        const clampedRecord = EDITOR_TO_CLAMPED_SELECTION.get(e);
        if (clampedRecord && Range.equals(clampedRecord.selection, selection)) {
            domSelection = clampedRecord.domSelection;
        } else if (domSelection) {
            domSelection = clampSelectionToVisibleRange(e, domSelection);
        }
        if (!domSelection) {
            return;
        }

        const [domStart, domEnd] = Range.edges(domSelection);
        const domStartVoid = Editor.void(e, { at: domStart.path });
        const domEndVoid = Editor.void(e, { at: domEnd.path });
        const domRange = AngularEditor.toDOMRange(e, domSelection);
        let contents = domRange.cloneContents();
        let attach = contents.childNodes[0] as HTMLElement;

        // Make sure attach is non-empty, since empty nodes will not get copied.
        const contentsArray = Array.from(contents.children);
        contentsArray.forEach(node => {
            if (node.textContent && node.textContent.trim() !== '') {
                attach = node as HTMLElement;
            }
        });

        // COMPAT: If the end node is a void node, we need to move the end of the
        // range from the void node's spacer span, to the end of the void node's
        // content, since the spacer is before void's content in the DOM.
        if (domEndVoid) {
            const [voidNode] = domEndVoid;
            const r = domRange.cloneRange();
            const domNode = AngularEditor.toDOMNode(e, voidNode);
            r.setEndAfter(domNode);
            contents = r.cloneContents();
        }

        // COMPAT: If the start node is a void node, we need to attach the encoded
        // fragment to the void node's content node instead of the spacer, because
        // attaching it to empty `<div>/<span>` nodes will end up having it erased by
        // most browsers. (2018/04/27)
        if (domStartVoid) {
            attach = contents.querySelector('[data-slate-spacer]')! as HTMLElement;
        }

        // Remove any zero-width space spans from the cloned DOM so that they don't
        // show up elsewhere when pasted.
        Array.from(contents.querySelectorAll('[data-slate-zero-width]')).forEach(zw => {
            const isNewline = zw.getAttribute('data-slate-zero-width') === 'n';
            zw.textContent = isNewline ? '\n' : '';
        });

        // On copy/cut/drag: drop .the-break-char / .link-break-char from the cloned DOM only.
        Array.from(contents.querySelectorAll('.the-break-char, .link-break-char')).forEach(el => {
            el.remove();
        });

        // Set a `data-slate-fragment` attribute on a non-empty node, so it shows up
        // in the HTML, and can be used for intra-Slate pasting. If it's a text
        // node, wrap it in a `<span>` so we have something to set an attribute on.
        if (isDOMText(attach)) {
            const span = attach.ownerDocument.createElement('span');
            // COMPAT: In Chrome and Safari, if we don't add the `white-space` style
            // then leading and trailing spaces will be ignored. (2017/09/21)
            span.style.whiteSpace = 'pre';
            span.appendChild(attach);
            contents.appendChild(span);
            attach = span;
        }

        const fragment = e.getFragment();

        // Add the content to a <div> so that we can get its inner HTML.
        const div = contents.ownerDocument.createElement('div');
        const attachWrapper = document.createElement('div');
        const elements = Array.from(contents.children);
        if (isInvalidTable(elements)) {
            contents = completeTable(contents.cloneNode(true) as DocumentFragment);
        }

        attachWrapper.appendChild(contents);
        div.appendChild(attachWrapper);
        div.setAttribute('hidden', 'true');
        contents.ownerDocument.body.appendChild(div);
        const shouldSerializePlainTextFromFragment = !Range.equals(domSelection, selection) || hasInvisibleNodesInRange(e, selection);
        const plainText = shouldSerializePlainTextFromFragment ? getPlainTextFromFragment(e, fragment) : getPlainText(div);
        setClipboardData({ text: plainText, elements: fragment as Element[] }, div, attachWrapper, dataTransfer);
        contents.ownerDocument.body.removeChild(div);
    };

    e.deleteCutData = () => {
        const { selection } = editor;
        if (selection) {
            if (Range.isExpanded(selection) || getElementSelectionPath(selection)) {
                Editor.deleteFragment(editor);
            } else {
                const node = Node.parent(editor, selection.anchor.path);
                if (Element.isElement(node) && Editor.isVoid(editor, node)) {
                    Transforms.delete(editor);
                }
            }
        }
    };

    e.insertData = async (data: DataTransfer) => {
        if (!(await e.customInsertFragmentData(data, null))) {
            e.insertTextData(data);
        }
    };

    e.customInsertFragmentData = async (data: DataTransfer, contextClipboardData: ClipboardData | null): Promise<boolean> => {
        /**
         * Checking copied fragment from application/x-slate-fragment or data-slate-fragment
         */
        const clipboardData = contextClipboardData || (await getClipboardData(data));
        if (clipboardData && clipboardData.elements) {
            const { elements, isWholeElement } = clipboardData;
            if (isWholeElement && shouldInsertAsBlock(e, elements)) {
                e.insertNodes(elements);
            } else {
                e.insertFragment(elements);
            }
            return true;
        }
        return false;
    };

    e.customInsertTextData = async (data: DataTransfer): Promise<boolean> => {
        const clipboardData = await getClipboardData(data);

        if (clipboardData && clipboardData.text) {
            const lines = clipboardData.text.split(/\r\n|\r|\n/);
            let split = false;

            for (const line of lines) {
                if (split) {
                    Transforms.splitNodes(e, { always: true });
                }

                e.insertText(line);
                split = true;
            }
            return true;
        }
        return false;
    };

    e.onKeydown = () => {};

    e.onClick = () => {};

    e.isBlockCard = element => false;

    e.isSelectableElement = () => false;

    e.isExpanded = element => true;

    e.onError = (errorData: SlateError) => {
        if (errorData.nativeError) {
            console.error(errorData.nativeError);
        } else {
            console.error(errorData);
        }
    };

    // exist issue for move operation in withDOM
    e.apply = (op: Operation) => {
        const matches: [Path | PathRef, Key][] = [];

        switch (op.type) {
            case 'insert_text':
            case 'remove_text':
            case 'set_node': {
                matches.push(...getMatches(e, op.path));
                break;
            }

            case 'insert_node':
            case 'remove_node': {
                matches.push(...getMatches(e, Path.parent(op.path)));
                break;
            }

            case 'split_node': {
                matches.push(...getMatches(e, op.path));
                break;
            }

            case 'merge_node': {
                matches.push(...getMatches(e, Path.previous(op.path)));
                break;
            }

            case 'move_node': {
                const commonPath = Path.common(Path.parent(op.path), Path.parent(op.newPath));
                for (const [node, path] of Editor.levels(e, {
                    at: Path.parent(op.path)
                })) {
                    const key = AngularEditor.findKey(e, node);
                    matches.push([Editor.pathRef(editor, path), key]);
                }
                for (const [node, path] of Editor.levels(e, {
                    at: Path.parent(op.newPath)
                })) {
                    if (path.length > commonPath.length) {
                        const key = AngularEditor.findKey(e, node);
                        matches.push([Editor.pathRef(editor, path), key]);
                    }
                }
                break;
            }
        }

        apply(op);

        for (const [source, key] of matches) {
            const [node] = Editor.node(e, Path.isPath(source) ? source : source.current!);
            NODE_TO_KEY.set(node, key);
        }
    };

    e.selectAll = () => {
        Transforms.select(e, []);
    };

    e.isVisible = element => {
        return true;
    };

    e.getAllVisibleStates = () => {
        return e.children.map(child => (Element.isElement(child) ? e.isVisible(child) : true));
    };

    e.getRoughHeight = (element: Element, defaultHeight?: number) => {
        return defaultHeight === undefined ? VIRTUAL_SCROLL_DEFAULT_BLOCK_HEIGHT : defaultHeight;
    };

    e.isFloating = element => false;

    return e;
};

function setElementClipboardData(editor: Editor, dataTransfer?: Pick<DataTransfer, 'getData' | 'setData'>) {
    // The local caret has no DOM contents. Use the host's fragment for both formats.
    const elements = editor.getFragment() as Element[];
    if (!elements.length) return;

    const text = getPlainTextFromFragment(editor, elements);
    const wrapper = document.createElement('div');
    const content = wrapper.appendChild(document.createElement('div'));
    content.setAttribute('data-slate-angular-whole-element', 'true');
    content.style.whiteSpace = 'pre-wrap';
    content.textContent = text;

    if (dataTransfer) {
        setDataTransferClipboard(dataTransfer, buildHTMLText(wrapper, content, elements));
        setDataTransferClipboardText(dataTransfer, text);
    } else {
        setClipboardData({ elements, text }, wrapper, content);
    }
}

function shouldInsertAsBlock(editor: Editor, elements: Element[]): boolean {
    if (elements.length !== 1 || !Element.isElement(elements[0]) || editor.isInline(elements[0])) return false;
    const { selection } = editor;
    if (!selection) return true;

    // insertFragment replaces empty or fully selected paragraphs, but unwraps the block when merging with text.
    const [start, end] = Range.edges(Editor.unhangRange(editor, selection));
    if (Editor.void(editor, { at: end })) return false;
    const match = (node: Node) => Element.isElement(node) && Editor.isBlock(editor, node);
    const first = Editor.above(editor, { at: start, match });
    const last = Range.isCollapsed(selection) ? first : Editor.above(editor, { at: end, match });
    if (!first || !last) return false;
    return !Editor.isStart(editor, start, first[1]) || !Editor.isEnd(editor, end, last[1]);
}

const getMatches = (editor: AngularEditor, path: Path): [Path, Key][] => {
    const matches: [Path, Key][] = [];
    for (const [node, nodePath] of Editor.levels(editor, { at: path })) {
        matches.push([nodePath, AngularEditor.findKey(editor, node)]);
    }
    return matches;
};
