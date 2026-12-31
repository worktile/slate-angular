import {
    AfterViewChecked,
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DoCheck,
    ElementRef,
    forwardRef,
    HostBinding,
    inject,
    Injector,
    Input,
    NgZone,
    OnChanges,
    OnDestroy,
    OnInit,
    Renderer2,
    SimpleChanges,
    ViewContainerRef
} from '@angular/core';
import { NG_VALUE_ACCESSOR } from '@angular/forms';
import { direction } from 'direction';
import { isKeyHotkey } from 'is-hotkey';
import { Subject } from 'rxjs';
import scrollIntoView from 'scroll-into-view-if-needed';
import { Descendant, Editor, Element, Node, NodeEntry, Path, Point, Range, Selection, Text as SlateText, Transforms } from 'slate';
import {
    DOMElement,
    DOMRange,
    DOMSelection,
    DOMStaticRange,
    EDITOR_TO_ELEMENT,
    EDITOR_TO_ON_CHANGE,
    EDITOR_TO_WINDOW,
    ELEMENT_TO_NODE,
    getDefaultView,
    IS_FOCUSED,
    IS_READ_ONLY,
    isDOMElement,
    isDOMNode,
    isPlainTextOnlyPaste,
    NODE_TO_ELEMENT,
    TRIPLE_CLICK
} from 'slate-dom';
import { HistoryEditor } from 'slate-history';
import { BeforeInputEvent, extractBeforeInputEvent } from '../../custom-event/BeforeInputEventPlugin';
import { BEFORE_INPUT_EVENTS } from '../../custom-event/before-input-polyfill';
import { AngularEditor } from '../../plugins/angular-editor';
import { SlateVirtualScrollConfig } from '../../types';
import { SlateErrorCode } from '../../types/error';
import { SlatePlaceholder } from '../../types/feature';
import { ViewType } from '../../types/view';
import {
    buildHeightsAndAccumulatedHeights,
    clampSelectionToVisibleRange,
    EDITOR_TO_CLAMPED_SELECTION,
    EDITOR_TO_VIRTUAL_SCROLL_SELECTION,
    ELEMENT_KEY_TO_HEIGHTS,
    ELEMENT_TO_COMPONENT,
    getSelection,
    isDebug,
    isDebugScrollTop,
    isDecoratorRangeListEqual,
    isTextEditableElement,
    isTrailingExternalBoundaryRange,
    roundTo
} from '../../utils';
import { HAS_BEFORE_INPUT_SUPPORT, IS_ANDROID, IS_CHROME, IS_FIREFOX, IS_SAFARI } from '../../utils/environment';
import Hotkeys from '../../utils/hotkeys';
import { restoreDom } from '../../utils/restore-dom';
import {
    calcBusinessTop,
    calcHeightByElement,
    calculateViewportWindow,
    cancelScrollToElementConvergence,
    computeAnchorScrollAdjustment,
    createScrollEchoGuard,
    debugLog,
    EDITOR_TO_BUSINESS_TOP,
    EDITOR_TO_IS_FROM_SCROLL_TO,
    EDITOR_TO_ROOT_NODE_WIDTH,
    EDITOR_TO_VIEWPORT_HEIGHT,
    EDITOR_TO_VIRTUAL_SCROLL_CONFIG,
    getViewportHeight,
    isDebugUpdate,
    projectAnchorOffsetForScroll,
    RenderedBlockRect,
    resolveBlockMeasureTarget,
    resolveSelectionPinRange,
    resolveVirtualScrollHost,
    scrollToElement,
    selectVisualAnchor,
    VIRTUAL_BOTTOM_HEIGHT_CLASS_NAME,
    VIRTUAL_CENTER_OUTLET_CLASS_NAME,
    VIRTUAL_TOP_HEIGHT_CLASS_NAME,
    VirtualScrollHost,
    VisualAnchorSnapshot
} from '../../utils/virtual-scroll';
import { SlateChildrenContext, SlateViewContext } from '../../view/context';
import { syncDOM } from '../string/string-render';
import { ListRender } from '../../view/render/list-render';

// not correctly clipboardData on beforeinput
const forceOnDOMPaste = IS_SAFARI;

const VERTICAL_SCROLL_KEYS = ['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '];

const OVERFLOW_ANCHOR_REFS = new WeakMap<HTMLElement, { count: number; previousValue: string }>();

const acquireOverflowAnchorNone = (element: HTMLElement | null | undefined) => {
    if (!element) {
        return;
    }
    const existing = OVERFLOW_ANCHOR_REFS.get(element);
    if (existing) {
        existing.count += 1;
        return;
    }
    const previousValue = element.style.getPropertyValue('overflow-anchor');
    OVERFLOW_ANCHOR_REFS.set(element, { count: 1, previousValue });
    element.style.setProperty('overflow-anchor', 'none');
};

const releaseOverflowAnchorNone = (element: HTMLElement | null | undefined) => {
    if (!element) {
        return;
    }
    const existing = OVERFLOW_ANCHOR_REFS.get(element);
    if (!existing) {
        return;
    }
    existing.count -= 1;
    if (existing.count <= 0) {
        OVERFLOW_ANCHOR_REFS.delete(element);
        if (existing.previousValue) {
            element.style.setProperty('overflow-anchor', existing.previousValue);
        } else {
            element.style.removeProperty('overflow-anchor');
        }
    }
};

const areIndexArraysEqual = (a: readonly number[], b: readonly number[]): boolean => {
    if (a.length !== b.length) {
        return false;
    }
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) {
            return false;
        }
    }
    return true;
};

@Component({
    selector: 'slate-editable',
    host: {
        class: 'slate-editable-container',
        '[attr.contenteditable]': '!readonly',
        '[attr.role]': `readonly ? undefined : 'textbox'`,
        '[attr.spellCheck]': `!hasBeforeInputSupport ? false : spellCheck`,
        '[attr.autoCorrect]': `!hasBeforeInputSupport ? 'false' : autoCorrect`,
        '[attr.autoCapitalize]': `!hasBeforeInputSupport ? 'false' : autoCapitalize`
    },
    template: '',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [
        {
            provide: NG_VALUE_ACCESSOR,
            useExisting: forwardRef(() => SlateEditable),
            multi: true
        }
    ],
    imports: []
})
export class SlateEditable implements OnInit, OnChanges, OnDestroy, AfterViewChecked, DoCheck {
    viewContext!: SlateViewContext;
    context!: SlateChildrenContext;

    private destroy$ = new Subject();
    // A fresh object distinguishes consecutive compositions on the same text node.
    private composition: { element?: HTMLElement } | null = null;

    isComposing = false;
    isDraggingInternally = false;
    isUpdatingSelection = false;
    latestElement = null as DOMElement | null;

    protected manualListeners: (() => void)[] = [];

    private initialized = false;

    private onTouchedCallback: () => void = () => {};

    private onChangeCallback: (_: any) => void = () => {};

    @Input() editor!: AngularEditor;

    @Input() renderElement?: (element: Element) => ViewType | null;

    @Input() renderLeaf?: (text: SlateText) => ViewType | null;

    @Input() renderText?: (text: SlateText) => ViewType | null;

    @Input() decorate: (entry: NodeEntry) => Range[] = () => [];

    @Input() placeholderDecorate?: (editor: Editor) => SlatePlaceholder[];

    @Input() scrollSelectionIntoView: (editor: AngularEditor, domRange: DOMRange) => void = defaultScrollSelectionIntoView;

    @Input() isStrictDecorate: boolean = true;

    @Input() trackBy: (node: Element) => any = () => null;

    @Input() readonly = false;

    @Input() placeholder?: string;

    @Input()
    set virtualScroll(config: SlateVirtualScrollConfig) {
        const previousContainer = this.virtualScrollConfig?.scrollContainer ?? null;
        const previousEnabled = !!this.virtualScrollConfig?.enabled;
        const previousOverscan = this.virtualScrollConfig?.overscanPx;
        this.virtualScrollConfig = config;
        EDITOR_TO_VIRTUAL_SCROLL_CONFIG.set(this.editor, config);
        if (isDebugScrollTop) {
            debugLog('log', 'virtualScrollConfig scrollTop:', config.scrollTop);
        }
        const containerChanged = previousContainer !== (config?.scrollContainer ?? null);
        const enabledChanged = previousEnabled !== !!config?.enabled;
        const overscanChanged = previousOverscan !== config?.overscanPx;
        if (containerChanged || !config?.enabled) {
            cancelScrollToElementConvergence(this.editor);
        }
        if (this.virtualScrollInitialized && containerChanged) {
            this.scrollEchoGuard.clear();
            this.baselineAnchor = null;
            this.baselineBlockRects = [];
            this.baselineCenterOutletHeight = 0;
            this.lastMeasuredBlockHeights.clear();
            this.syncScrollContainerResizeObserver();
        }
        if (this.isEnabledVirtualScroll()) {
            if (!this.virtualScrollInitialized && this.initialized) {
                this.initializeVirtualScroll();
                if (this.editor.children.length > 0) {
                    this.syncVirtualViewport(this.listRender?.initialized ? 'mutation' : 'init');
                    return;
                }
            }
            const liveTop = resolveVirtualScrollHost(this.editor, config).getScrollTop();
            this.useSyntheticConfigScrollTop = (config?.scrollTop ?? 0) > 0 && liveTop === 0;
            if (
                this.virtualScrollInitialized &&
                !containerChanged &&
                !enabledChanged &&
                !overscanChanged &&
                this.scrollEchoGuard.consumeIfEcho(config.scrollTop)
            ) {
                return;
            }
            this.tryUpdateVirtualViewport();
        } else {
            this.scrollEchoGuard.clear();
            this.baselineAnchor = null;
            this.baselineBlockRects = [];
            this.baselineCenterOutletHeight = 0;
            this.lastMeasuredBlockHeights.clear();
            if (enabledChanged && this.initialized) {
                this.inViewportChildren = [];
                this.inViewportIndics = [];
                this.clearMountedBlockResizeObservation();
                this.setVirtualSpaceHeight(0, 0);
                if (this.listRender?.initialized && this.editor.children.length > 0) {
                    const { visibleChildren, visibleIndics } = this.getVisibleChildren();
                    this.listRender.update(visibleChildren, this.editor, this.context, visibleIndics);
                }
            } else {
                this.clearMountedBlockResizeObservation();
            }
        }
    }

    //#region input event handler
    @Input() beforeInput?: (event: Event) => void;
    @Input() blur?: (event: Event) => void;
    @Input() click?: (event: MouseEvent) => void;
    @Input() compositionEnd?: (event: CompositionEvent) => void;
    @Input() compositionUpdate?: (event: CompositionEvent) => void;
    @Input() compositionStart?: (event: CompositionEvent) => void;
    @Input() copy?: (event: ClipboardEvent) => void;
    @Input() cut?: (event: ClipboardEvent) => void;
    @Input() dragOver?: (event: DragEvent) => void;
    @Input() dragStart?: (event: DragEvent) => void;
    @Input() dragEnd?: (event: DragEvent) => void;
    @Input() drop?: (event: DragEvent) => void;
    @Input() focus?: (event: Event) => void;
    @Input() keydown?: (event: KeyboardEvent) => void;
    @Input() paste?: (event: ClipboardEvent) => void;
    //#endregion

    //#region DOM attr
    @Input() spellCheck = false;
    @Input() autoCorrect = false;
    @Input() autoCapitalize = false;

    @HostBinding('attr.data-slate-editor') dataSlateEditor = true;
    @HostBinding('attr.data-slate-node') dataSlateNode = 'value';
    @HostBinding('attr.data-gramm') dataGramm = false;

    get hasBeforeInputSupport() {
        return HAS_BEFORE_INPUT_SUPPORT;
    }
    //#endregion

    viewContainerRef = inject(ViewContainerRef);

    getOutletParent = () => {
        return this.elementRef.nativeElement;
    };

    getOutletElement = () => {
        if (this.virtualScrollInitialized) {
            if (!this.virtualCenterOutlet.parentElement && this.virtualBottomHeightElement?.parentElement) {
                this.virtualBottomHeightElement.parentElement.insertBefore(this.virtualCenterOutlet, this.virtualBottomHeightElement);
            }
            return this.virtualCenterOutlet;
        } else {
            return null;
        }
    };

    listRender!: ListRender;

    private virtualScrollConfig: SlateVirtualScrollConfig = {
        enabled: false,
        scrollTop: 0,
        scrollContainer: null
    };

    private inViewportChildren: Element[] = [];
    private inViewportIndics: number[] = [];
    private keyHeightMap = new Map<string, number>();
    private lastMeasuredBlockHeights = new Map<string, number>();
    private tryUpdateVirtualViewportAnimId = 0;
    private editorResizeObserver?: ResizeObserver;
    private editorScrollContainerResizeObserver?: ResizeObserver;
    private mountedBlockResizeObserver?: ResizeObserver;
    private observedBlockTargets = new Map<HTMLElement, Element>();
    private observedScrollContainer: HTMLElement | null = null;
    private observedAnchorStyleElement: HTMLElement | null = null;
    private hasEditableOverflowAnchorLock = false;
    private windowInteractionUnlisteners: (() => void)[] = [];
    private readonly scrollEchoGuard = createScrollEchoGuard();
    private isDraggingScrollbar = false;
    private isDraggingSelection = false;
    private useSyntheticConfigScrollTop = false;
    private baselineAnchor: VisualAnchorSnapshot | null = null;
    private baselineBlockRects: RenderedBlockRect[] = [];
    private baselineScrollTop = 0;
    private baselineCenterOutletHeight = 0;

    virtualScrollInitialized = false;

    virtualTopHeightElement!: HTMLElement;

    virtualBottomHeightElement!: HTMLElement;

    virtualCenterOutlet!: HTMLElement;

    elementRef = inject(ElementRef);
    renderer2 = inject(Renderer2);
    cdr = inject(ChangeDetectorRef);
    ngZone = inject(NgZone);
    injector = inject(Injector);

    constructor() {}

    ngOnInit() {
        this.editor.injector = this.injector;
        this.editor.children = [];
        let window = getDefaultView(this.elementRef.nativeElement)!;
        EDITOR_TO_WINDOW.set(this.editor, window);
        EDITOR_TO_ELEMENT.set(this.editor, this.elementRef.nativeElement);
        NODE_TO_ELEMENT.set(this.editor, this.elementRef.nativeElement);
        ELEMENT_TO_NODE.set(this.elementRef.nativeElement, this.editor);
        IS_READ_ONLY.set(this.editor, this.readonly);
        ELEMENT_KEY_TO_HEIGHTS.set(this.editor, this.keyHeightMap);
        EDITOR_TO_ON_CHANGE.set(this.editor, () => {
            this.ngZone.run(() => {
                this.onChange();
            });
        });
        this.ngZone.runOutsideAngular(() => {
            this.initialize();
        });
        this.initializeViewContext();
        this.initializeContext();
        // add browser class
        let browserClass = IS_FIREFOX ? 'firefox' : IS_SAFARI ? 'safari' : '';
        browserClass && this.elementRef.nativeElement.classList.add(browserClass);
        this.initializeVirtualScroll();
        this.listRender = new ListRender(this.viewContext, this.viewContainerRef, this.getOutletParent, this.getOutletElement);
    }

    ngOnChanges(simpleChanges: SimpleChanges) {
        if (!this.initialized) {
            return;
        }
        const decorateChange = simpleChanges['decorate'];
        if (decorateChange) {
            this.forceRender();
        }
        const placeholderChange = simpleChanges['placeholder'];
        if (placeholderChange) {
            this.render();
        }
        if (simpleChanges['readonly']) {
            IS_READ_ONLY.set(this.editor, this.readonly);
            if (this.readonly) {
                this.interruptComposition();
            }
            this.render();
            this.toSlateSelection();
        }
    }

    private interruptComposition() {
        this.isComposing = false;
        if (this.readonly) {
            // Blur may synchronously dispatch compositionend before the host becomes non-editable.
            AngularEditor.blur(this.editor);
        }
        this.syncCompositionDOM();
        // Read-only changes already render in ngOnChanges.
        if (!this.readonly) {
            this.render();
        }
    }

    private syncCompositionDOM() {
        const element = this.composition?.element;
        if (!element || !this.elementRef.nativeElement.contains(element)) {
            return;
        }
        const root = AngularEditor.findDocumentOrShadowRoot(this.editor);
        const selection = getSelection(root);
        const anchor = selection?.anchorNode;
        const offset = selection?.anchorOffset;
        const caretInText = !this.readonly && root.activeElement === this.elementRef.nativeElement && element.contains(anchor ?? null);
        syncDOM(element);
        if (caretInText && (selection?.anchorNode !== anchor || selection?.anchorOffset !== offset)) {
            this.toNativeSelection(false);
        }
    }

    registerOnChange(fn: any) {
        this.onChangeCallback = fn;
    }
    registerOnTouched(fn: any) {
        this.onTouchedCallback = fn;
    }

    writeValue(value: Element[]) {
        if (value && value.length) {
            this.editor.children = value;
            this.initializeContext();
            if (this.isEnabledVirtualScroll()) {
                if (!this.virtualScrollInitialized) {
                    this.initializeVirtualScroll();
                }
                this.syncVirtualViewport(!this.listRender.initialized ? 'init' : 'mutation');
            } else {
                const { visibleChildren, visibleIndics } = this.getVisibleChildren();
                if (!this.listRender.initialized) {
                    this.listRender.initialize(visibleChildren, this.editor, this.context, visibleIndics);
                } else {
                    this.listRender.update(visibleChildren, this.editor, this.context, visibleIndics);
                }
            }
            this.cdr.markForCheck();
        }
    }

    initialize() {
        this.initialized = true;
        const window = AngularEditor.getWindow(this.editor);
        this.addEventListener(
            'selectionchange',
            event => {
                this.toSlateSelection();
            },
            window.document
        );
        if (HAS_BEFORE_INPUT_SUPPORT) {
            this.addEventListener('beforeinput', this.onDOMBeforeInput.bind(this));
            this.addEventListener('input', this.onDOMInput.bind(this));
        }
        this.addEventListener('blur', this.onDOMBlur.bind(this));
        this.addEventListener('click', this.onDOMClick.bind(this));
        this.addEventListener('compositionend', this.onDOMCompositionEnd.bind(this));
        this.addEventListener('compositionupdate', this.onDOMCompositionUpdate.bind(this));
        this.addEventListener('compositionstart', this.onDOMCompositionStart.bind(this));
        this.addEventListener('copy', this.onDOMCopy.bind(this));
        this.addEventListener('cut', this.onDOMCut.bind(this));
        this.addEventListener('dragover', this.onDOMDragOver.bind(this));
        this.addEventListener('dragstart', this.onDOMDragStart.bind(this));
        this.addEventListener('dragend', this.onDOMDragEnd.bind(this));
        this.addEventListener('drop', this.onDOMDrop.bind(this));
        this.addEventListener('focus', this.onDOMFocus.bind(this));
        this.addEventListener('keydown', this.onDOMKeydown.bind(this));
        this.addEventListener('mousedown', this.onDOMMouseDown.bind(this));
        this.addEventListener('paste', this.onDOMPaste.bind(this));
        BEFORE_INPUT_EVENTS.forEach(event => {
            this.addEventListener(event.name, () => {});
        });
    }

    private isEnabledVirtualScroll() {
        return !!(this.virtualScrollConfig && this.virtualScrollConfig.enabled);
    }

    initializeVirtualScroll() {
        if (this.virtualScrollInitialized) {
            return;
        }
        if (this.isEnabledVirtualScroll()) {
            this.virtualScrollInitialized = true;
            this.virtualTopHeightElement = document.createElement('div');
            this.virtualTopHeightElement.classList.add(VIRTUAL_TOP_HEIGHT_CLASS_NAME);
            this.virtualTopHeightElement.contentEditable = 'false';
            this.virtualTopHeightElement.style.overflow = 'hidden';
            this.virtualBottomHeightElement = document.createElement('div');
            this.virtualBottomHeightElement.classList.add(VIRTUAL_BOTTOM_HEIGHT_CLASS_NAME);
            this.virtualBottomHeightElement.contentEditable = 'false';
            this.virtualBottomHeightElement.style.overflow = 'hidden';
            this.virtualCenterOutlet = document.createElement('div');
            this.virtualCenterOutlet.classList.add(VIRTUAL_CENTER_OUTLET_CLASS_NAME);
            this.elementRef.nativeElement.prepend(this.virtualTopHeightElement);
            if (!this.listRender?.initialized) {
                this.elementRef.nativeElement.appendChild(this.virtualCenterOutlet);
            }
            this.elementRef.nativeElement.appendChild(this.virtualBottomHeightElement);
            acquireOverflowAnchorNone(this.elementRef.nativeElement);
            this.hasEditableOverflowAnchorLock = true;
            let editorResizeObserverContentWidth: number | null = null;
            EDITOR_TO_ROOT_NODE_WIDTH.set(this.editor, this.virtualTopHeightElement.offsetWidth);
            const editorWin = getDefaultView(this.elementRef.nativeElement) ?? AngularEditor.getWindow(this.editor);
            const EditorResizeObserverCtor = (editorWin as (Window & typeof globalThis) | null)?.ResizeObserver ?? ResizeObserver;
            this.editorResizeObserver = new EditorResizeObserverCtor(entries => {
                if (entries.length === 0) {
                    return;
                }
                const nextContentWidth = entries[0].contentRect.width;
                if (editorResizeObserverContentWidth === null) {
                    editorResizeObserverContentWidth = nextContentWidth;
                    return;
                }
                if (Math.abs(nextContentWidth - editorResizeObserverContentWidth) > 0.5) {
                    editorResizeObserverContentWidth = nextContentWidth;
                    let target = this.virtualTopHeightElement;
                    if (this.inViewportChildren[0]) {
                        const firstDomElement = this.resolveElementDomNode(
                            this.inViewportChildren[0],
                            AngularEditor.findKey(this.editor, this.inViewportChildren[0]).id
                        );
                        if (firstDomElement) {
                            target = firstDomElement;
                        }
                    }
                    EDITOR_TO_ROOT_NODE_WIDTH.set(this.editor, target.offsetWidth);
                    if (isDebug) {
                        debugLog(
                            'log',
                            'editorResizeObserverContentWidth: ',
                            editorResizeObserverContentWidth,
                            'EDITOR_TO_ROOT_NODE_WIDTH: ',
                            EDITOR_TO_ROOT_NODE_WIDTH.get(this.editor)
                        );
                    }
                    this.syncVirtualViewport('resize');
                }
            });
            this.editorResizeObserver.observe(this.elementRef.nativeElement);
            const MountedBlockResizeObserverCtor =
                (editorWin as (Window & typeof globalThis) | null)?.ResizeObserver ??
                (typeof ResizeObserver !== 'undefined' ? ResizeObserver : undefined);
            if (MountedBlockResizeObserverCtor) {
                this.mountedBlockResizeObserver = new MountedBlockResizeObserverCtor(entries => {
                    this.handleMountedBlockResize(entries);
                });
            }
            this.syncScrollContainerResizeObserver();
        }
    }

    private clearWindowInteractionListeners() {
        this.windowInteractionUnlisteners.forEach(unlisten => unlisten());
        this.windowInteractionUnlisteners = [];
        this.isDraggingScrollbar = false;
        this.isDraggingSelection = false;
    }

    private syncScrollContainerResizeObserver() {
        if (!this.virtualScrollInitialized) {
            return;
        }
        const nextContainer = this.virtualScrollConfig?.scrollContainer ?? null;
        const nextHost = resolveVirtualScrollHost(this.editor, this.virtualScrollConfig);
        const nextAnchorStyleEl = nextHost.anchorStyleElement;
        if (this.observedAnchorStyleElement !== nextAnchorStyleEl) {
            releaseOverflowAnchorNone(this.observedAnchorStyleElement);
            this.observedAnchorStyleElement = nextAnchorStyleEl;
            acquireOverflowAnchorNone(nextAnchorStyleEl);
        }
        if (
            this.observedScrollContainer === nextContainer &&
            (this.editorScrollContainerResizeObserver || !nextContainer) &&
            this.windowInteractionUnlisteners.length > 0
        ) {
            return;
        }
        this.editorScrollContainerResizeObserver?.disconnect();
        this.editorScrollContainerResizeObserver = undefined;
        this.clearWindowInteractionListeners();
        this.observedScrollContainer = nextContainer;
        EDITOR_TO_VIEWPORT_HEIGHT.delete(this.editor);
        EDITOR_TO_BUSINESS_TOP.delete(this.editor);
        const targetWin =
            nextContainer?.ownerDocument?.defaultView ??
            getDefaultView(this.elementRef.nativeElement) ??
            AngularEditor.getWindow(this.editor);
        if (nextContainer) {
            const ResizeObserverCtor = (targetWin as (Window & typeof globalThis) | null)?.ResizeObserver ?? ResizeObserver;
            this.editorScrollContainerResizeObserver = new ResizeObserverCtor(() => {
                const prevHeight = EDITOR_TO_VIEWPORT_HEIGHT.get(this.editor);
                const height = resolveVirtualScrollHost(this.editor, this.virtualScrollConfig).getViewportHeight();
                EDITOR_TO_VIEWPORT_HEIGHT.set(this.editor, height);
                if (isDebug) {
                    debugLog('log', 'editorScrollContainerResizeObserver calc viewport height: ', height);
                    this.virtualTopHeightElement.setAttribute('viewport-height', height.toString());
                }
                if (typeof prevHeight === 'number' && Math.abs(height - prevHeight) > 0.5 && this.listRender?.initialized) {
                    this.tryUpdateVirtualViewport();
                }
            });
            this.editorScrollContainerResizeObserver.observe(nextContainer);
        }
        if (targetWin) {
            const addWinListener = <K extends keyof WindowEventMap>(
                type: K,
                handler: (event: WindowEventMap[K]) => void,
                options?: boolean | AddEventListenerOptions
            ) => {
                targetWin.addEventListener(type, handler as EventListener, options);
                this.windowInteractionUnlisteners.push(() => {
                    targetWin.removeEventListener(type, handler as EventListener, options);
                });
            };

            addWinListener('resize', () => {
                const host = resolveVirtualScrollHost(this.editor, this.virtualScrollConfig);
                if (host.isWindow) {
                    const prevHeight = EDITOR_TO_VIEWPORT_HEIGHT.get(this.editor);
                    const height = host.getViewportHeight();
                    EDITOR_TO_VIEWPORT_HEIGHT.set(this.editor, height);
                    if (typeof prevHeight === 'number' && Math.abs(height - prevHeight) > 0.5 && this.listRender?.initialized) {
                        this.tryUpdateVirtualViewport();
                    }
                }
            });

            addWinListener(
                'mousedown',
                (event: MouseEvent) => {
                    const host = resolveVirtualScrollHost(this.editor, this.virtualScrollConfig);
                    this.isDraggingScrollbar = host.isPointOnScrollbar(event);
                    if (this.isDraggingScrollbar) {
                        cancelScrollToElementConvergence(this.editor);
                    }
                    if (
                        !this.isDraggingScrollbar &&
                        event.button === 0 &&
                        !event.defaultPrevented &&
                        AngularEditor.hasEditableTarget(this.editor, event.target)
                    ) {
                        this.isDraggingSelection = true;
                    } else if (event.button === 0) {
                        this.isDraggingSelection = false;
                    }
                },
                true
            );

            const clearAllPointerDrags = () => {
                this.isDraggingScrollbar = false;
                this.isDraggingSelection = false;
            };
            addWinListener('mouseup', clearAllPointerDrags, true);
            addWinListener('pointerup', clearAllPointerDrags, true);
            addWinListener('pointercancel', clearAllPointerDrags, true);
            addWinListener('dragend', clearAllPointerDrags, true);
            addWinListener('blur', clearAllPointerDrags);

            addWinListener(
                'mousemove',
                (event: MouseEvent) => {
                    if (typeof event.buttons === 'number' && (event.buttons & 1) === 0) {
                        this.isDraggingScrollbar = false;
                        this.isDraggingSelection = false;
                    }
                },
                { capture: true, passive: true }
            );

            const clearScrollbarDragOnly = () => {
                this.isDraggingScrollbar = false;
            };
            addWinListener('wheel', clearScrollbarDragOnly, { capture: true, passive: true });
            addWinListener('touchstart', clearScrollbarDragOnly, { capture: true, passive: true });
            addWinListener(
                'keydown',
                event => {
                    clearScrollbarDragOnly();
                    if (VERTICAL_SCROLL_KEYS.includes(event.key)) {
                        cancelScrollToElementConvergence(this.editor);
                    }
                },
                true
            );
        }
    }

    setVirtualSpaceHeight(topHeight: number, bottomHeight?: number) {
        if (!this.virtualScrollInitialized) {
            return;
        }
        const nextTop = `${roundTo(Math.max(0, topHeight), 1)}px`;
        if (this.virtualTopHeightElement.style.height !== nextTop) {
            this.virtualTopHeightElement.style.height = nextTop;
        }
        if (bottomHeight !== undefined) {
            const nextBottom = `${roundTo(Math.max(0, bottomHeight), 1)}px`;
            if (this.virtualBottomHeightElement.style.height !== nextBottom) {
                this.virtualBottomHeightElement.style.height = nextBottom;
            }
        }
    }

    setTopHeightDebugInfo(accumulatedHeight: number, accumulatedEndIndex: number) {
        if (isDebug) {
            this.virtualTopHeightElement.setAttribute('accumulated-height', accumulatedHeight.toString());
            this.virtualTopHeightElement.setAttribute('accumulated-height-end-index', accumulatedEndIndex.toString());
        }
    }

    getActualVirtualTopHeight() {
        if (!this.virtualScrollInitialized) {
            return 0;
        }
        const rect = this.virtualTopHeightElement.getBoundingClientRect();
        return roundTo(rect.height, 1);
    }

    private resolveEffectiveScrollTop(host: VirtualScrollHost): number {
        const liveTop = host.getScrollTop();
        if (liveTop > 0) {
            this.useSyntheticConfigScrollTop = false;
            return liveTop;
        }
        if (this.useSyntheticConfigScrollTop) {
            return Math.max(0, this.virtualScrollConfig?.scrollTop ?? 0);
        }
        return liveTop;
    }

    private resolveElementDomNode(element: Element, keyId?: string): HTMLElement | null {
        const view = ELEMENT_TO_COMPONENT.get(element) as { nativeElement?: HTMLElement } | undefined;
        if (view?.nativeElement) {
            return view.nativeElement;
        }
        const domNode = NODE_TO_ELEMENT.get(element);
        if (domNode) {
            return domNode;
        }
        if (keyId && this.elementRef?.nativeElement) {
            return this.elementRef.nativeElement.querySelector(`[data-slate-key="${keyId}"]`);
        }
        return null;
    }

    private measureMountedBlockRects(host: VirtualScrollHost): RenderedBlockRect[] {
        const nonFloatingRects: RenderedBlockRect[] = [];
        const allRects: RenderedBlockRect[] = [];
        for (let i = 0; i < this.inViewportChildren.length; i++) {
            const child = this.inViewportChildren[i];
            const docIndex = this.inViewportIndics[i];
            const key = AngularEditor.findKey(this.editor, child).id;
            const domNode = this.resolveElementDomNode(child, key);
            const rect = host.measureBlockRectFromViewport(docIndex, key, domNode);
            if (rect) {
                allRects.push(rect);
                if (!this.editor.isFloating(child)) {
                    nonFloatingRects.push(rect);
                }
            }
        }
        return nonFloatingRects.length > 0 ? nonFloatingRects : allRects;
    }

    private measureBlockRectByKey(host: VirtualScrollHost, anchorKey: string): RenderedBlockRect | null {
        for (let i = 0; i < this.inViewportChildren.length; i++) {
            const child = this.inViewportChildren[i];
            const key = AngularEditor.findKey(this.editor, child).id;
            if (key === anchorKey) {
                const domNode = this.resolveElementDomNode(child, key);
                return host.measureBlockRectFromViewport(this.inViewportIndics[i], key, domNode);
            }
        }
        return null;
    }

    private measureAndCacheBlockHeight(element: Element, keyId?: string): number | undefined {
        const measuredHeight = calcHeightByElement(this.editor, element);
        if (typeof measuredHeight === 'number') {
            const key = keyId ?? AngularEditor.findKey(this.editor, element).id;
            this.lastMeasuredBlockHeights.set(key, measuredHeight);
        }
        return measuredHeight;
    }

    private measureMountedBlockHeights(
        expectedHeights?: readonly number[],
        previousMountedKeys?: ReadonlySet<string>,
        forceRemeasureAll = false
    ): boolean {
        let hasChanged = false;
        for (let i = 0; i < this.inViewportChildren.length; i++) {
            const element = this.inViewportChildren[i];
            if (this.editor.isFloating(element)) {
                continue;
            }
            const key = AngularEditor.findKey(this.editor, element).id;
            if (
                !forceRemeasureAll &&
                previousMountedKeys?.has(key) &&
                this.lastMeasuredBlockHeights.has(key) &&
                this.keyHeightMap.has(key)
            ) {
                continue;
            }
            const measuredHeight = this.measureAndCacheBlockHeight(element, key);
            if (expectedHeights && typeof measuredHeight === 'number' && measuredHeight !== expectedHeights[this.inViewportIndics[i]]) {
                hasChanged = true;
            }
        }
        return hasChanged;
    }

    private updateBaselineAnchor(host: VirtualScrollHost, viewportHeight: number) {
        if (this.useSyntheticConfigScrollTop || this.inViewportChildren.length === 0) {
            this.baselineAnchor = null;
            this.baselineBlockRects = [];
            this.baselineCenterOutletHeight = 0;
            return;
        }
        const rects = this.measureMountedBlockRects(host);
        this.baselineBlockRects = rects;
        this.baselineAnchor = selectVisualAnchor(rects, viewportHeight);
        this.baselineScrollTop = host.getScrollTop();
        this.baselineCenterOutletHeight = this.virtualCenterOutlet?.getBoundingClientRect().height ?? 0;
    }

    private resolveProjectedBaselineAnchor(liveScrollTop: number, viewportHeight: number): VisualAnchorSnapshot | null {
        if (!Number.isFinite(liveScrollTop) || !Number.isFinite(this.baselineScrollTop)) {
            return this.baselineAnchor;
        }
        if (this.baselineBlockRects.length > 0) {
            const userScrollDelta = liveScrollTop - this.baselineScrollTop;
            if (userScrollDelta === 0) {
                return this.baselineAnchor;
            }
            const projectedRects: RenderedBlockRect[] = this.baselineBlockRects.map(rect => ({
                ...rect,
                offsetTopFromViewport: rect.offsetTopFromViewport - userScrollDelta,
                offsetBottomFromViewport: rect.offsetBottomFromViewport - userScrollDelta
            }));
            return selectVisualAnchor(projectedRects, viewportHeight);
        }
        return projectAnchorOffsetForScroll(this.baselineAnchor, this.baselineScrollTop, liveScrollTop);
    }

    private clearMountedBlockResizeObservation() {
        if (this.mountedBlockResizeObserver) {
            for (const target of this.observedBlockTargets.keys()) {
                this.mountedBlockResizeObserver.unobserve(target);
            }
        }
        this.observedBlockTargets.clear();
    }

    private syncMountedBlockResizeObservation() {
        if (!this.mountedBlockResizeObserver) {
            return;
        }
        if (!this.isEnabledVirtualScroll() || !this.virtualScrollInitialized) {
            this.clearMountedBlockResizeObservation();
            return;
        }

        const desiredTargets = new Map<HTMLElement, Element>();
        for (let i = 0; i < this.inViewportChildren.length; i++) {
            const element = this.inViewportChildren[i];
            if (this.editor.isFloating(element)) {
                continue;
            }
            const key = AngularEditor.findKey(this.editor, element).id;
            const view = ELEMENT_TO_COMPONENT.get(element) as { nativeElement?: HTMLElement } | undefined;
            const target = resolveBlockMeasureTarget(view?.nativeElement ?? this.resolveElementDomNode(element, key));
            if (!target || !target.isConnected || desiredTargets.has(target)) {
                continue;
            }
            desiredTargets.set(target, element);
        }

        for (const target of [...this.observedBlockTargets.keys()]) {
            if (!desiredTargets.has(target)) {
                this.mountedBlockResizeObserver.unobserve(target);
                this.observedBlockTargets.delete(target);
            }
        }

        for (const [target, element] of desiredTargets) {
            if (!this.observedBlockTargets.has(target)) {
                this.mountedBlockResizeObserver.observe(target);
            }
            this.observedBlockTargets.set(target, element);
        }
    }

    private handleMountedBlockResize(entries: ResizeObserverEntry[]) {
        if (!this.isEnabledVirtualScroll() || !this.virtualScrollInitialized || !this.listRender?.initialized) {
            return;
        }

        let hasHeightChanged = false;
        for (const entry of entries) {
            const target = entry.target as HTMLElement;
            const element = this.observedBlockTargets.get(target);
            if (!element) {
                continue;
            }
            const key = AngularEditor.findKey(this.editor, element).id;
            const previousHeight = this.lastMeasuredBlockHeights.get(key) ?? null;
            const measuredHeight = this.measureAndCacheBlockHeight(element, key);
            if (typeof measuredHeight !== 'number') {
                continue;
            }
            if (previousHeight === null || Math.abs(measuredHeight - previousHeight) > 0.01) {
                hasHeightChanged = true;
            }
        }
        if (!hasHeightChanged) {
            return;
        }

        const host = resolveVirtualScrollHost(this.editor, this.virtualScrollConfig);
        const viewportHeight = getViewportHeight(this.editor);
        const isFromScrollTo = !!EDITOR_TO_IS_FROM_SCROLL_TO.get(this.editor);
        const liveScrollTop = host.getScrollTop();
        const projectedAnchor =
            !this.useSyntheticConfigScrollTop && !isFromScrollTo && !this.isDraggingScrollbar
                ? this.resolveProjectedBaselineAnchor(liveScrollTop, viewportHeight)
                : null;

        if (projectedAnchor) {
            const anchorRect = this.measureBlockRectByKey(host, projectedAnchor.key);
            const delta = computeAnchorScrollAdjustment({
                anchor: projectedAnchor,
                nextOffsetTopFromViewport: anchorRect?.offsetTopFromViewport,
                currentScrollTop: liveScrollTop,
                isFromScrollTo,
                isDraggingScrollbar: this.isDraggingScrollbar
            });
            if (delta !== 0) {
                const finalLiveScrollTop = host.setScrollTop(liveScrollTop + delta);
                if (Math.abs(finalLiveScrollTop - liveScrollTop) > 0.5) {
                    this.scrollEchoGuard.recordProgrammaticScroll(finalLiveScrollTop);
                }
            }
        }

        this.updateBaselineAnchor(host, viewportHeight);
        this.syncVirtualViewport('scroll');
    }

    private shouldAutoScrollSelection(): boolean {
        const selection = this.editor.selection;
        const operations = this.editor.operations;
        if (!selection || !operations || operations.length === 0) {
            return false;
        }
        const [start, end] = Range.edges(selection);
        const minBlockIndex = start.path[0];
        const maxBlockIndex = end.path[0];

        for (const op of operations) {
            if (op.type === 'set_selection') {
                return true;
            }
            if (!('path' in op) || !op.path || op.path.length === 0) {
                continue;
            }
            if (op.type === 'remove_node' && op.path.length === 1) {
                // Top-level removals strictly above the selected block slide the surviving block
                // into `op.path[0]` without modifying or moving the user's selection.
                continue;
            }
            const opBlockIndex = op.path[0];
            if (opBlockIndex >= minBlockIndex && opBlockIndex <= maxBlockIndex) {
                return true;
            }
            if (
                op.type === 'merge_node' &&
                op.path.length === 1 &&
                opBlockIndex - 1 >= minBlockIndex &&
                opBlockIndex - 1 <= maxBlockIndex
            ) {
                return true;
            }
        }
        return false;
    }

    private pickVisualAnchor(
        mode: 'init' | 'scroll' | 'mutation' | 'resize',
        beforeRects: readonly RenderedBlockRect[],
        viewportHeight: number,
        nextMountedKeys: ReadonlySet<string>,
        currentScrollTop: number,
        addedBlocksAbovePreviousFirst: boolean
    ): VisualAnchorSnapshot | null {
        if (mode === 'init' || beforeRects.length === 0 || nextMountedKeys.size === 0) {
            return null;
        }
        if (mode === 'mutation') {
            if (currentScrollTop <= 0 && !addedBlocksAbovePreviousFirst) {
                return null;
            }
            const primaryBefore = selectVisualAnchor(beforeRects, viewportHeight);
            if (!primaryBefore || !nextMountedKeys.has(primaryBefore.key)) {
                return null;
            }
            return primaryBefore;
        }
        return selectVisualAnchor(beforeRects, viewportHeight, nextMountedKeys);
    }

    private tryUpdateVirtualViewport() {
        if (isDebug) {
            debugLog('log', 'tryUpdateVirtualViewport');
        }
        if (this.tryUpdateVirtualViewportAnimId) {
            cancelAnimationFrame(this.tryUpdateVirtualViewportAnimId);
        }
        this.tryUpdateVirtualViewportAnimId = requestAnimationFrame(() => {
            this.tryUpdateVirtualViewportAnimId = 0;
            this.syncVirtualViewport('scroll');
        });
    }

    private syncVirtualViewport(mode: 'init' | 'scroll' | 'mutation' | 'resize') {
        if (!this.isEnabledVirtualScroll() || !this.virtualScrollInitialized) {
            return;
        }
        if (this.tryUpdateVirtualViewportAnimId) {
            cancelAnimationFrame(this.tryUpdateVirtualViewportAnimId);
            this.tryUpdateVirtualViewportAnimId = 0;
        }

        const children = (this.editor.children || []) as Element[];
        if (children.length === 0) {
            this.inViewportChildren = [];
            this.inViewportIndics = [];
            this.baselineAnchor = null;
            this.baselineBlockRects = [];
            this.baselineCenterOutletHeight = 0;
            this.lastMeasuredBlockHeights.clear();
            this.clearMountedBlockResizeObservation();
            this.setVirtualSpaceHeight(0, 0);
            if (this.listRender.initialized) {
                this.listRender.update([], this.editor, this.context, []);
            }
            return;
        }

        const host = resolveVirtualScrollHost(this.editor, this.virtualScrollConfig);
        const viewportHeight = getViewportHeight(this.editor);
        const overscanPx = this.virtualScrollConfig?.overscanPx;
        const isFloating = (index: number) => this.editor.isFloating(children[index]);
        const isFromScrollTo = !!EDITOR_TO_IS_FROM_SCROLL_TO.get(this.editor);
        const initialLiveScrollTop = host.getScrollTop();

        if (mode === 'scroll' && this.listRender.initialized && !this.useSyntheticConfigScrollTop) {
            const projectedBaseline =
                !isFromScrollTo && !this.isDraggingScrollbar
                    ? this.resolveProjectedBaselineAnchor(initialLiveScrollTop, viewportHeight)
                    : null;
            const anchorRect = projectedBaseline ? this.measureBlockRectByKey(host, projectedBaseline.key) : null;
            const currentOutletHeight = this.virtualCenterOutlet?.getBoundingClientRect().height ?? 0;
            const outletHeightChanged = Math.abs(currentOutletHeight - this.baselineCenterOutletHeight) > 0.5;
            const anchorDrifted =
                !!projectedBaseline &&
                !!anchorRect &&
                Math.abs(anchorRect.offsetTopFromViewport - projectedBaseline.offsetTopFromViewport) > 0.5;

            if (outletHeightChanged || anchorDrifted) {
                this.measureMountedBlockHeights(undefined, undefined, true);
                if (projectedBaseline && anchorRect) {
                    const delta = computeAnchorScrollAdjustment({
                        anchor: projectedBaseline,
                        nextOffsetTopFromViewport: anchorRect.offsetTopFromViewport,
                        currentScrollTop: initialLiveScrollTop,
                        isFromScrollTo,
                        isDraggingScrollbar: this.isDraggingScrollbar
                    });
                    if (delta !== 0) {
                        host.setScrollTop(initialLiveScrollTop + delta);
                    }
                }
            }
        }

        let indicesChangedAcrossPasses = false;
        const maxPasses = Math.max(2, Math.min(children.length, 64));

        for (let pass = 0; pass < maxPasses; pass++) {
            const effectiveMode = pass > 0 ? 'scroll' : mode;
            const currentScrollTop = this.resolveEffectiveScrollTop(host);
            let candidateAnchor: VisualAnchorSnapshot | null = null;

            if (effectiveMode === 'resize') {
                if (!isFromScrollTo && !this.isDraggingScrollbar) {
                    candidateAnchor = this.resolveProjectedBaselineAnchor(currentScrollTop, viewportHeight);
                }
                this.keyHeightMap.clear();
                this.lastMeasuredBlockHeights.clear();
                this.measureMountedBlockHeights();
            }

            let beforeRects: RenderedBlockRect[] = [];
            if (effectiveMode === 'mutation' && this.listRender.initialized) {
                beforeRects = this.measureMountedBlockRects(host);
                if (!isFromScrollTo && !this.isDraggingScrollbar && currentScrollTop > 0) {
                    candidateAnchor = selectVisualAnchor(beforeRects, viewportHeight);
                }
            }

            const visibleStates = this.editor.getAllVisibleStates();
            const businessTop = this.useSyntheticConfigScrollTop
                ? (EDITOR_TO_BUSINESS_TOP.get(this.editor) ?? 0)
                : calcBusinessTop(this.editor);

            const heightsSnapshot = buildHeightsAndAccumulatedHeights(this.editor, visibleStates, candidateAnchor?.key);
            const selectionPinRange = resolveSelectionPinRange({
                selection: this.editor.selection,
                previousRenderedIndices: this.inViewportIndics,
                totalCount: children.length,
                isDraggingSelection: this.isDraggingSelection,
                isComposing: this.isComposing
            });

            let sliceScrollTop = currentScrollTop;
            let preSlicedAnchor: VisualAnchorSnapshot | null = null;
            if (candidateAnchor && !this.useSyntheticConfigScrollTop && heightsSnapshot.targetIndex >= 0) {
                const anchorNewIndex = heightsSnapshot.targetIndex;
                const rawTargetScrollTop =
                    businessTop + (heightsSnapshot.accumulatedHeights[anchorNewIndex] ?? 0) - candidateAnchor.offsetTopFromViewport;
                const maxEstimatedScrollTop = Math.max(0, businessTop + heightsSnapshot.totalHeight - viewportHeight);
                sliceScrollTop = Math.max(0, Math.min(rawTargetScrollTop, maxEstimatedScrollTop));
                preSlicedAnchor = {
                    key: candidateAnchor.key,
                    index: anchorNewIndex,
                    offsetTopFromViewport: candidateAnchor.offsetTopFromViewport
                };
            }

            const windowResult = calculateViewportWindow({
                scrollTop: sliceScrollTop,
                businessTop,
                viewportHeight,
                overscanPx,
                heights: heightsSnapshot.heights,
                accumulatedHeights: heightsSnapshot.accumulatedHeights,
                visibleStates,
                isFloating,
                selectionPinRange
            });

            const sameIndices = areIndexArraysEqual(windowResult.indices, this.inViewportIndics);
            const currentTopSpacer = parseFloat(this.virtualTopHeightElement.style.height || '0') || 0;
            const currentBottomSpacer = parseFloat(this.virtualBottomHeightElement.style.height || '0') || 0;
            const spacersMatch =
                Math.abs(currentTopSpacer - windowResult.topHeight) <= 0.5 &&
                Math.abs(currentBottomSpacer - windowResult.bottomHeight) <= 0.5;

            let previousMountedKeys: Set<string> | undefined;
            if (effectiveMode === 'scroll' && this.listRender.initialized) {
                if (sameIndices && spacersMatch) {
                    break;
                }
                beforeRects = this.measureMountedBlockRects(host);
                previousMountedKeys = new Set(this.inViewportChildren.map(child => AngularEditor.findKey(this.editor, child).id));
            }

            if (!sameIndices) {
                indicesChangedAcrossPasses = true;
            }

            const nextChildren = windowResult.indices.map(index => children[index]);
            const nextMountedKeys = new Set<string>();
            for (let i = 0; i < nextChildren.length; i++) {
                nextMountedKeys.add(AngularEditor.findKey(this.editor, nextChildren[i]).id);
            }
            const previousFirstIndex = this.inViewportIndics[0] ?? -1;
            const addedBlocksAbovePreviousFirst =
                previousFirstIndex >= 0 && windowResult.indices.length > 0 && windowResult.indices[0] < previousFirstIndex;

            let anchor: VisualAnchorSnapshot | null = null;
            if (preSlicedAnchor) {
                anchor = nextMountedKeys.has(preSlicedAnchor.key) ? preSlicedAnchor : null;
            } else if (effectiveMode !== 'resize') {
                anchor = this.pickVisualAnchor(
                    effectiveMode,
                    beforeRects,
                    viewportHeight,
                    nextMountedKeys,
                    currentScrollTop,
                    addedBlocksAbovePreviousFirst
                );
            }

            this.inViewportIndics = windowResult.indices;
            this.inViewportChildren = nextChildren;
            // Spacers only cover blocks outside the window, so measuring mounted blocks won't change them.
            this.setVirtualSpaceHeight(windowResult.topHeight, windowResult.bottomHeight);
            this.setTopHeightDebugInfo(windowResult.topHeight, (windowResult.indices[0] ?? 0) - 1);

            if (!this.listRender.initialized) {
                this.listRender.initialize(nextChildren, this.editor, this.context, windowResult.indices);
            } else {
                if (isDebugUpdate) {
                    debugLog('log', 'syncVirtualViewport update list render, mode:', effectiveMode);
                }
                this.listRender.update(nextChildren, this.editor, this.context, windowResult.indices);
            }

            const heightsChanged = this.measureMountedBlockHeights(heightsSnapshot.heights, previousMountedKeys);
            this.syncMountedBlockResizeObservation();

            if (anchor && !this.useSyntheticConfigScrollTop) {
                const nextAnchorRect = this.measureBlockRectByKey(host, anchor.key);
                const liveScrollTop = host.getScrollTop();
                const delta = computeAnchorScrollAdjustment({
                    anchor,
                    nextOffsetTopFromViewport: nextAnchorRect?.offsetTopFromViewport,
                    currentScrollTop: liveScrollTop,
                    isFromScrollTo,
                    isDraggingScrollbar: this.isDraggingScrollbar
                });
                if (delta !== 0) {
                    host.setScrollTop(liveScrollTop + delta);
                }
            }

            if (this.useSyntheticConfigScrollTop) {
                break;
            }
            const postScrollTop = host.getScrollTop();

            if (windowResult.indices.length > 0) {
                const postBusinessTop = calcBusinessTop(this.editor);
                const scrollTopChanged = Math.abs(postScrollTop - sliceScrollTop) > 0.5;
                const businessTopChanged = Math.abs(postBusinessTop - businessTop) > 0.5;
                if (!heightsChanged && !scrollTopChanged && !businessTopChanged) {
                    break;
                }
                const reconciledSnapshot = heightsChanged ? buildHeightsAndAccumulatedHeights(this.editor, visibleStates) : heightsSnapshot;
                const visibleCoverageCheck = calculateViewportWindow({
                    scrollTop: postScrollTop,
                    businessTop: postBusinessTop,
                    viewportHeight,
                    overscanPx: 0,
                    heights: reconciledSnapshot.heights,
                    accumulatedHeights: reconciledSnapshot.accumulatedHeights,
                    visibleStates,
                    isFloating
                });
                const firstMounted = windowResult.indices[0];
                const lastMounted = windowResult.indices[windowResult.indices.length - 1];
                const uncoveredVisible =
                    visibleCoverageCheck.indices.length > 0 &&
                    (visibleCoverageCheck.indices[0] < firstMounted ||
                        visibleCoverageCheck.indices[visibleCoverageCheck.indices.length - 1] > lastMounted);
                if (uncoveredVisible) {
                    continue;
                }
            }
            break;
        }

        if (!this.useSyntheticConfigScrollTop) {
            const finalLiveScrollTop = host.getScrollTop();
            if (Math.abs(finalLiveScrollTop - initialLiveScrollTop) > 0.5) {
                this.scrollEchoGuard.recordProgrammaticScroll(finalLiveScrollTop);
            }
        }

        this.updateBaselineAnchor(host, viewportHeight);

        if (mode === 'scroll' && indicesChangedAcrossPasses && this.editor.selection) {
            this.toNativeSelection(false);
        }
    }

    //#region event proxy
    private addEventListener(
        eventName: string,
        listener: (event: any) => void,
        target: HTMLElement | Document = this.elementRef.nativeElement
    ) {
        this.manualListeners.push(
            this.renderer2.listen(target, eventName, (event: Event) => {
                const beforeInputEvent = extractBeforeInputEvent(event.type, null, event, event.target);
                if (beforeInputEvent) {
                    this.onFallbackBeforeInput(beforeInputEvent);
                }
                listener(event);
            })
        );
    }

    calculateVirtualScrollSelection(selection: Selection) {
        if (selection) {
            const isBlockCardCursor = AngularEditor.isBlockCardLeftCursor(this.editor) || AngularEditor.isBlockCardRightCursor(this.editor);
            const indics = this.inViewportIndics;
            if (indics.length > 0) {
                const currentVisibleRange: Range = {
                    anchor: Editor.start(this.editor, [indics[0]]),
                    focus: Editor.end(this.editor, [indics[indics.length - 1]])
                };
                const [start, end] = Range.edges(selection);
                let forwardSelection = { anchor: start, focus: end };
                if (!isBlockCardCursor) {
                    forwardSelection = { anchor: start, focus: end };
                } else {
                    forwardSelection = { anchor: { path: start.path, offset: 0 }, focus: { path: end.path, offset: 0 } };
                }
                const intersectedSelection = Range.intersection(forwardSelection, currentVisibleRange);
                if (intersectedSelection && isBlockCardCursor) {
                    return selection;
                }
                EDITOR_TO_VIRTUAL_SCROLL_SELECTION.set(this.editor, intersectedSelection);
                if (!intersectedSelection || !Range.equals(intersectedSelection, forwardSelection)) {
                    if (isDebug) {
                        debugLog(
                            'log',
                            `selection is not in visible range, selection: ${JSON.stringify(
                                selection
                            )}, currentVisibleRange: ${JSON.stringify(currentVisibleRange)}, intersectedSelection: ${JSON.stringify(intersectedSelection)}`
                        );
                    }
                    return intersectedSelection;
                }
                return selection;
            }
        }
        EDITOR_TO_VIRTUAL_SCROLL_SELECTION.set(this.editor, null);
        return selection;
    }

    private getVisibleChildren() {
        const visibleStates = this.editor.getAllVisibleStates();
        const visibleChildren: Descendant[] = [];
        const visibleIndics: number[] = [];
        this.editor.children.forEach((child, index) => {
            if (visibleStates[index] !== false) {
                visibleChildren.push(child);
                visibleIndics.push(index);
            }
        });
        return { visibleStates, visibleChildren, visibleIndics };
    }

    private resolveRenderedSelection(selection: Selection, visibleStates?: boolean[]): Selection {
        if (!selection) {
            return null;
        }
        let resolvedSelection: Selection = selection;
        if (this.isEnabledVirtualScroll()) {
            resolvedSelection = this.calculateVirtualScrollSelection(resolvedSelection);
        }
        if (resolvedSelection) {
            resolvedSelection = clampSelectionToVisibleRange(this.editor, resolvedSelection, visibleStates);
        }
        return resolvedSelection;
    }

    /**
     * Whether a text input (input, textarea or contenteditable) outside the editor has focus.
     * In this case Chrome moves the DOM selection out of the editor, but Firefox leaves it in the editor.
     */
    private isTextInputOutsideFocused(activeElement: DOMElement | null) {
        const editorElement = EDITOR_TO_ELEMENT.get(this.editor);
        return !!activeElement && !!editorElement && !editorElement.contains(activeElement) && isTextEditableElement(activeElement);
    }

    toNativeSelection(autoScroll = true, visibleStates?: boolean[], precomputedVisibleSelection?: Selection) {
        try {
            const modelSelection = this.editor.selection;
            let selection: Selection;
            if (precomputedVisibleSelection !== undefined && !this.isEnabledVirtualScroll()) {
                selection = precomputedVisibleSelection;
            } else {
                selection = this.resolveRenderedSelection(modelSelection, visibleStates);
            }

            if (modelSelection && selection && !Range.equals(modelSelection, selection)) {
                EDITOR_TO_CLAMPED_SELECTION.set(this.editor, {
                    selection: modelSelection,
                    domSelection: selection
                });
            } else {
                EDITOR_TO_CLAMPED_SELECTION.delete(this.editor);
            }

            const root = AngularEditor.findDocumentOrShadowRoot(this.editor);
            const { activeElement } = root;
            const domSelection = getSelection(root);

            if ((this.isComposing && !IS_ANDROID) || !domSelection) {
                return;
            }

            const hasDomSelection = domSelection.type !== 'None';

            // If the DOM selection is properly unset, we're done (unless virtual scroll must bring an offscreen active selection into view).
            if (!selection && !hasDomSelection && !(this.isEnabledVirtualScroll() && modelSelection && autoScroll)) {
                return;
            }

            // If the DOM selection is already correct, we're done.
            // verify that the dom selection is in the editor
            const editorElement = EDITOR_TO_ELEMENT.get(this.editor)!;
            let hasDomSelectionInEditor = false;
            if (editorElement.contains(domSelection.anchorNode) && editorElement.contains(domSelection.focusNode)) {
                hasDomSelectionInEditor = true;
            }

            if (!hasDomSelectionInEditor && !AngularEditor.isFocused(this.editor)) {
                return;
            }

            // COMPAT: In Firefox, setting a DOM selection inside the editor moves focus to it, which would steal
            // focus from an external text input while the user is typing in it (e.g. a search box that changes `decorate`).
            if (this.isTextInputOutsideFocused(activeElement)) {
                return;
            }

            if (AngularEditor.isReadOnly(this.editor) && (!selection || Range.isCollapsed(selection))) {
                return;
            }

            // If the DOM selection is in the editor and the editor selection is already correct, we're done.
            if (hasDomSelection && hasDomSelectionInEditor && selection && hasStringTarget(domSelection)) {
                const rangeFromDOMSelection = AngularEditor.toSlateRange(this.editor, domSelection, {
                    exactMatch: false,
                    suppressThrow: true
                });
                if (rangeFromDOMSelection && Range.equals(rangeFromDOMSelection, selection)) {
                    return;
                }
            }

            // prevent updating native selection when active element is void element
            if (isTargetInsideVoid(this.editor, activeElement)) {
                return;
            }

            // when <Editable/> is being controlled through external value
            // then its children might just change - DOM responds to it on its own
            // but Slate's value is not being updated through any operation
            // and thus it doesn't transform selection on its own
            if (selection && !AngularEditor.hasRange(this.editor, selection)) {
                this.editor.selection = AngularEditor.toSlateRange(this.editor, domSelection, { exactMatch: false, suppressThrow: false });
                return;
            }

            // Otherwise the DOM selection is out of sync, so update it.
            this.isUpdatingSelection = true;

            const newDomRange = selection && AngularEditor.toDOMRange(this.editor, selection);

            if (newDomRange) {
                // COMPAT: Since the DOM range has no concept of backwards/forwards
                // we need to check and do the right thing here.
                if (Range.isBackward(selection!)) {
                    domSelection.setBaseAndExtent(
                        newDomRange.endContainer,
                        newDomRange.endOffset,
                        newDomRange.startContainer,
                        newDomRange.startOffset
                    );
                } else {
                    domSelection.setBaseAndExtent(
                        newDomRange.startContainer,
                        newDomRange.startOffset,
                        newDomRange.endContainer,
                        newDomRange.endOffset
                    );
                }
            } else {
                domSelection.removeAllRanges();
            }

            setTimeout(() => {
                if (this.isEnabledVirtualScroll() && !selection && this.editor.selection && autoScroll) {
                    const targetIndex = this.editor.selection.focus.path[0];
                    const targetElement = this.editor.children[targetIndex] as Element | undefined;
                    if (targetElement) {
                        const host = resolveVirtualScrollHost(this.editor, this.virtualScrollConfig);
                        scrollToElement(this.editor, targetElement, top => {
                            host.setScrollTop(top);
                        });
                    }
                    this.isUpdatingSelection = false;
                    return;
                } else {
                    // handle scrolling in setTimeout because of
                    // dom should not have updated immediately after listRender's updating
                    newDomRange && autoScroll && this.scrollSelectionIntoView(this.editor, newDomRange);
                }
                this.isUpdatingSelection = false;
            });
        } catch (error) {
            this.editor.onError({
                code: SlateErrorCode.ToNativeSelectionError,
                nativeError: error
            });
            this.isUpdatingSelection = false;
        }
    }

    onChange() {
        this.forceRender();
        this.onChangeCallback(this.editor.children);
    }

    ngAfterViewChecked() {}

    ngDoCheck() {}

    forceRender() {
        this.updateContext();
        let visibleStates: boolean[] | undefined;
        if (this.isEnabledVirtualScroll()) {
            this.updateListRenderAndRemeasureHeights('forceRender');
        } else {
            const visibleResult = this.getVisibleChildren();
            visibleStates = visibleResult.visibleStates;
            this.listRender.update(visibleResult.visibleChildren, this.editor, this.context, visibleResult.visibleIndics);
        }
        // repair collaborative editing when Chinese input is interrupted by other users' cursors
        // when the DOMElement where the selection is located is removed
        // the compositionupdate and compositionend events will no longer be fired
        // so isComposing needs to be corrected
        // need exec after this.cdr.detectChanges() to render HTML
        // need exec before this.toNativeSelection() to correct native selection
        if (this.isComposing) {
            // Composition input text be not rendered when user composition input with selection is expanded
            // At this time, the following matching conditions are met, assign isComposing to false, and the status is wrong
            // this time condition is true and isComposing is assigned false
            // Therefore, need to wait for the composition input text to be rendered before performing condition matching
            const composition = this.composition;
            setTimeout(() => {
                if (!this.isComposing || composition !== this.composition) {
                    return;
                }
                const path = this.editor.selection?.anchor.path;
                const textNode = path && Node.getIf(this.editor, path);
                const textDOMNode = textNode && NODE_TO_ELEMENT.get(textNode);
                if (!SlateText.isText(textNode) || !textDOMNode) {
                    this.interruptComposition();
                    return;
                }
                let textContent = '';
                // skip decorate text
                textDOMNode.querySelectorAll('[editable-text]').forEach(stringDOMNode => {
                    let text = stringDOMNode.textContent || '';
                    const zeroChar = '\uFEFF';
                    // remove zero with char
                    if (text.startsWith(zeroChar)) {
                        text = text.slice(1);
                    }
                    if (text.endsWith(zeroChar)) {
                        text = text.slice(0, text.length - 1);
                    }
                    textContent += text;
                });
                if (textNode.text.endsWith(textContent)) {
                    this.interruptComposition();
                }
            }, 0);
        }
        if (this.editor.selection) {
            const visibleSelection = clampSelectionToVisibleRange(this.editor, this.editor.selection, visibleStates);
            if (!visibleSelection) {
                EDITOR_TO_CLAMPED_SELECTION.delete(this.editor);
                Transforms.deselect(this.editor);
                return;
            }
            const autoScroll = this.isEnabledVirtualScroll() ? this.shouldAutoScrollSelection() : true;
            this.toNativeSelection(autoScroll, visibleStates, this.isEnabledVirtualScroll() ? undefined : visibleSelection);
        } else {
            EDITOR_TO_CLAMPED_SELECTION.delete(this.editor);
            this.toNativeSelection();
        }
    }

    render() {
        const changed = this.updateContext();
        if (changed) {
            if (this.isEnabledVirtualScroll()) {
                this.updateListRenderAndRemeasureHeights('render');
            } else {
                const { visibleChildren, visibleIndics } = this.getVisibleChildren();
                this.listRender.update(visibleChildren, this.editor, this.context, visibleIndics);
            }
        }
    }

    updateListRenderAndRemeasureHeights(origin: 'render' | 'forceRender') {
        if (isDebugUpdate) {
            debugLog('log', 'updateListRenderAndRemeasureHeights', 'origin', origin);
        }
        this.syncVirtualViewport('mutation');
    }

    updateContext() {
        const decorations = this.generateDecorations();
        if (
            this.context.selection !== this.editor.selection ||
            this.context.decorate !== this.decorate ||
            this.context.readonly !== this.readonly ||
            !isDecoratorRangeListEqual(this.context.decorations, decorations)
        ) {
            this.context = {
                parent: this.editor,
                selection: this.editor.selection,
                decorations: decorations,
                decorate: this.decorate,
                readonly: this.readonly
            };
            return true;
        }
        return false;
    }

    initializeContext() {
        this.context = {
            parent: this.editor,
            selection: this.editor.selection,
            decorations: this.generateDecorations(),
            decorate: this.decorate,
            readonly: this.readonly
        };
    }

    initializeViewContext() {
        this.viewContext = {
            editor: this.editor,
            renderElement: this.renderElement,
            renderLeaf: this.renderLeaf,
            renderText: this.renderText,
            trackBy: this.trackBy,
            isStrictDecorate: this.isStrictDecorate
        };
    }

    composePlaceholderDecorate(editor: Editor) {
        if (this.placeholderDecorate) {
            return this.placeholderDecorate(editor) || [];
        }

        if (this.placeholder && editor.children.length === 1 && Array.from(Node.texts(editor)).length === 1 && Node.string(editor) === '') {
            const start = Editor.start(editor, []);
            return [
                {
                    placeholder: this.placeholder,
                    anchor: start,
                    focus: start
                }
            ];
        } else {
            return [];
        }
    }

    generateDecorations() {
        const decorations = this.decorate([this.editor, []]);
        const placeholderDecorations = this.isComposing ? [] : this.composePlaceholderDecorate(this.editor);
        decorations.push(...placeholderDecorations);
        return decorations;
    }

    private getLastRenderedEndPoint(editorElement: DOMElement): Point | null {
        const findLastRenderedPoint = (node: Descendant, path: Path): Point | null => {
            const domEl = NODE_TO_ELEMENT.get(node);
            if (!domEl || !editorElement.contains(domEl)) {
                return null;
            }
            if (SlateText.isText(node)) {
                return { path, offset: node.text.length };
            }
            if (Element.isElement(node)) {
                if (Editor.isVoid(this.editor, node)) {
                    return Editor.end(this.editor, path);
                }
                if (!this.editor.isExpanded(node)) {
                    return null;
                }
                for (let i = node.children.length - 1; i >= 0; i--) {
                    const point = findLastRenderedPoint(node.children[i], [...path, i]);
                    if (point) {
                        return point;
                    }
                }
            }
            return null;
        };

        const visibleStates = this.editor.getAllVisibleStates();
        for (let i = this.editor.children.length - 1; i >= 0; i--) {
            if (visibleStates[i] === false) {
                continue;
            }
            const point = findLastRenderedPoint(this.editor.children[i], [i]);
            if (point) {
                return point;
            }
        }
        return null;
    }

    private clampTrailingExternalSelection(editorElement: DOMElement | undefined, domSelection: globalThis.Selection): Range | null {
        if (!editorElement || domSelection.isCollapsed || domSelection.rangeCount === 0) {
            return null;
        }
        const domRange = domSelection.getRangeAt(0);
        if (!isTrailingExternalBoundaryRange(editorElement, domRange)) {
            return null;
        }
        try {
            const anchor = AngularEditor.toSlatePoint(this.editor, [domRange.startContainer, domRange.startOffset], {
                exactMatch: false,
                suppressThrow: true
            });
            if (!anchor) {
                return null;
            }
            const focus = this.getLastRenderedEndPoint(editorElement);
            if (!focus || Point.isBefore(focus, anchor)) {
                return null;
            }
            const range: Range = { anchor, focus };
            return Range.isCollapsed(range) ? null : range;
        } catch {
            return null;
        }
    }

    private toSlateSelection() {
        if ((!this.isComposing || IS_ANDROID) && !this.isUpdatingSelection && !this.isDraggingInternally) {
            try {
                const root = AngularEditor.findDocumentOrShadowRoot(this.editor);
                const { activeElement } = root;
                const el = AngularEditor.toDOMNode(this.editor, this.editor);
                const domSelection = getSelection(root);

                if (activeElement === el) {
                    this.latestElement = activeElement;
                    IS_FOCUSED.set(this.editor, true);
                } else {
                    IS_FOCUSED.delete(this.editor);
                }

                if (!domSelection) {
                    return Transforms.deselect(this.editor);
                }

                const editorElement = EDITOR_TO_ELEMENT.get(this.editor);
                const hasDomSelectionInEditor =
                    !!editorElement && editorElement.contains(domSelection.anchorNode) && editorElement.contains(domSelection.focusNode);
                if (!hasDomSelectionInEditor) {
                    if (
                        this.isEnabledVirtualScroll() &&
                        activeElement === el &&
                        domSelection.rangeCount === 0 &&
                        this.editor.selection &&
                        EDITOR_TO_VIRTUAL_SCROLL_SELECTION.get(this.editor) === null &&
                        this.inViewportIndics.length > 0
                    ) {
                        return;
                    }
                    const clampedRange = !this.isTextInputOutsideFocused(activeElement)
                        ? this.clampTrailingExternalSelection(editorElement, domSelection)
                        : null;
                    if (clampedRange) {
                        if (!this.editor.selection || !Range.equals(clampedRange, this.editor.selection)) {
                            Transforms.select(this.editor, clampedRange);
                        }
                        return;
                    }
                    Transforms.deselect(this.editor);
                    return;
                }

                // COMPAT: In Firefox, the DOM selection left in the editor is stale while an external text input is focused,
                // it can be moved by re-rendering (e.g. `decorate` changes), so don't sync it to the editor selection.
                if (this.isTextInputOutsideFocused(activeElement)) {
                    return;
                }

                // try to get the selection directly, because some terrible case can be normalize for normalizeDOMPoint
                // for example, double-click the last cell of the table to select a non-editable DOM
                const range = AngularEditor.toSlateRange(this.editor, domSelection, { exactMatch: false, suppressThrow: true });
                if (range) {
                    const clampedRecord = EDITOR_TO_CLAMPED_SELECTION.get(this.editor);
                    if (
                        clampedRecord &&
                        this.editor.selection &&
                        Range.equals(this.editor.selection, clampedRecord.selection) &&
                        Range.equals(range, clampedRecord.domSelection)
                    ) {
                        return;
                    }
                    if (this.editor.selection && Range.equals(range, this.editor.selection) && !hasStringTarget(domSelection)) {
                        if (!isTargetInsideVoid(this.editor, activeElement)) {
                            // force adjust DOMSelection
                            this.toNativeSelection(false);
                        }
                    } else {
                        Transforms.select(this.editor, range);
                    }
                }
            } catch (error) {
                this.editor.onError({
                    code: SlateErrorCode.ToSlateSelectionError,
                    nativeError: error
                });
            }
        }
    }

    private onDOMBeforeInput(
        event: Event & {
            inputType: string;
            isComposing: boolean;
            data: string | null;
            dataTransfer: DataTransfer | null;
            getTargetRanges(): DOMStaticRange[];
        }
    ) {
        const editor = this.editor;
        if (this.readonly) {
            return;
        }
        if (this.isStaleCompositionInput(event)) {
            if (AngularEditor.hasEditableTarget(editor, event.target) && !isTargetInsideVoid(editor, event.target)) {
                event.preventDefault();
            }
            return;
        }
        // Release the old DOM on a known new edit, even if compositionend never arrived.
        if (!this.isComposing && event.inputType) {
            this.composition = null;
        }
        const root = AngularEditor.findDocumentOrShadowRoot(this.editor);
        const { activeElement } = root;
        const { selection } = editor;
        const { inputType: type } = event;
        const data = event.dataTransfer || event.data || undefined;
        if (IS_ANDROID) {
            let targetRange: Range | null = null;
            let [nativeTargetRange] = event.getTargetRanges();
            if (nativeTargetRange) {
                targetRange = AngularEditor.toSlateRange(editor, nativeTargetRange, { exactMatch: false, suppressThrow: false });
            }
            // COMPAT: SelectionChange event is fired after the action is performed, so we
            // have to manually get the selection here to ensure it's up-to-date.
            const window = AngularEditor.getWindow(editor);
            const domSelection = window.getSelection();
            if (!targetRange && domSelection) {
                targetRange = AngularEditor.toSlateRange(editor, domSelection, { exactMatch: false, suppressThrow: false });
            }
            targetRange = targetRange ?? editor.selection;
            if (type === 'insertCompositionText') {
                if (data && data.toString().includes('\n')) {
                    restoreDom(editor, () => {
                        Editor.insertBreak(editor);
                    });
                } else {
                    if (targetRange) {
                        if (data) {
                            restoreDom(editor, () => {
                                Transforms.insertText(editor, data.toString(), { at: targetRange });
                            });
                        } else {
                            restoreDom(editor, () => {
                                Transforms.delete(editor, { at: targetRange });
                            });
                        }
                    }
                }
                return;
            }
            if (type === 'deleteContentBackward') {
                // gboard can not prevent default action, so must use restoreDom,
                // sougou Keyboard can prevent default action（only in Chinese input mode）.
                // In order to avoid weird action in Sougou Keyboard, use resotreDom only range's isCollapsed is false (recognize gboard)
                if (!Range.isCollapsed(targetRange!)) {
                    restoreDom(editor, () => {
                        Transforms.delete(editor, { at: targetRange! });
                    });
                    return;
                }
            }
            if (type === 'insertText') {
                restoreDom(editor, () => {
                    if (typeof data === 'string') {
                        Editor.insertText(editor, data);
                    }
                });
                return;
            }
        }
        if (
            AngularEditor.hasEditableTarget(editor, event.target) &&
            !isTargetInsideVoid(editor, activeElement) &&
            !this.isDOMEventHandled(event, this.beforeInput)
        ) {
            try {
                event.preventDefault();

                // COMPAT: If the selection is expanded, even if the command seems like
                // a delete forward/backward command it should delete the selection.
                if (selection && Range.isExpanded(selection) && type.startsWith('delete')) {
                    const direction = type.endsWith('Backward') ? 'backward' : 'forward';
                    Editor.deleteFragment(editor, { direction });
                    return;
                }

                switch (type) {
                    case 'deleteByComposition':
                    case 'deleteByCut':
                    case 'deleteByDrag': {
                        Editor.deleteFragment(editor);
                        break;
                    }

                    case 'deleteContent':
                    case 'deleteContentForward': {
                        Editor.deleteForward(editor);
                        break;
                    }

                    case 'deleteContentBackward': {
                        Editor.deleteBackward(editor);
                        break;
                    }

                    case 'deleteEntireSoftLine': {
                        Editor.deleteBackward(editor, { unit: 'line' });
                        Editor.deleteForward(editor, { unit: 'line' });
                        break;
                    }

                    case 'deleteHardLineBackward': {
                        Editor.deleteBackward(editor, { unit: 'block' });
                        break;
                    }

                    case 'deleteSoftLineBackward': {
                        Editor.deleteBackward(editor, { unit: 'line' });
                        break;
                    }

                    case 'deleteHardLineForward': {
                        Editor.deleteForward(editor, { unit: 'block' });
                        break;
                    }

                    case 'deleteSoftLineForward': {
                        Editor.deleteForward(editor, { unit: 'line' });
                        break;
                    }

                    case 'deleteWordBackward': {
                        Editor.deleteBackward(editor, { unit: 'word' });
                        break;
                    }

                    case 'deleteWordForward': {
                        Editor.deleteForward(editor, { unit: 'word' });
                        break;
                    }

                    case 'insertLineBreak':
                    case 'insertParagraph': {
                        Editor.insertBreak(editor);
                        break;
                    }

                    case 'insertFromComposition': {
                        // COMPAT: in safari, `compositionend` event is dispatched after
                        // the beforeinput event with the inputType "insertFromComposition" has been dispatched.
                        // https://www.w3.org/TR/input-events-2/
                        // so the following code is the right logic
                        // because DOM selection in sync will be exec before `compositionend` event
                        // isComposing is true will prevent DOM selection being update correctly.
                        this.isComposing = false;
                        this.composition = null;
                        preventInsertFromComposition(event, this.editor);
                    }
                    case 'insertFromDrop':
                    case 'insertFromPaste':
                    case 'insertFromYank':
                    case 'insertReplacementText':
                    case 'insertText': {
                        // use a weak comparison instead of 'instanceof' to allow
                        // programmatic access of paste events coming from external windows
                        // like cypress where cy.window does not work realibly
                        if (data?.constructor.name === 'DataTransfer') {
                            AngularEditor.insertData(editor, data as DataTransfer);
                        } else if (typeof data === 'string') {
                            Editor.insertText(editor, data);
                        }
                        break;
                    }
                }
            } catch (error) {
                this.editor.onError({
                    code: SlateErrorCode.OnDOMBeforeInputError,
                    nativeError: error
                });
            }
        }
    }

    private isStaleCompositionInput({ inputType }: { inputType: string }) {
        // Android keyboards can send insertCompositionText without compositionstart.
        if (IS_ANDROID || this.isComposing) {
            return false;
        }
        return (
            inputType === 'insertFromComposition' ||
            inputType === 'deleteByComposition' ||
            inputType === 'insertCompositionText' ||
            inputType === 'deleteCompositionText'
        );
    }

    private onDOMInput(event: InputEvent) {
        // Safari can still change the DOM for a non-cancelable composition event.
        if (
            this.composition &&
            this.isStaleCompositionInput(event) &&
            AngularEditor.hasTarget(this.editor, event.target) &&
            !isTargetInsideVoid(this.editor, event.target)
        ) {
            this.syncCompositionDOM();
        }
    }

    private onDOMBlur(event: FocusEvent) {
        if (
            this.readonly ||
            this.isUpdatingSelection ||
            !AngularEditor.hasEditableTarget(this.editor, event.target) ||
            this.isDOMEventHandled(event, this.blur)
        ) {
            return;
        }

        const window = AngularEditor.getWindow(this.editor);

        // COMPAT: If the current `activeElement` is still the previous
        // one, this is due to the window being blurred when the tab
        // itself becomes unfocused, so we want to abort early to allow to
        // editor to stay focused when the tab becomes focused again.
        const root = AngularEditor.findDocumentOrShadowRoot(this.editor);
        if (this.latestElement === root.activeElement) {
            return;
        }

        const { relatedTarget } = event;
        const el = AngularEditor.toDOMNode(this.editor, this.editor);

        // COMPAT: The event should be ignored if the focus is returning
        // to the editor from an embedded editable element (eg. an <input>
        // element inside a void node).
        if (relatedTarget === el) {
            return;
        }

        // COMPAT: The event should be ignored if the focus is moving from
        // the editor to inside a void node's spacer element.
        if (isDOMElement(relatedTarget) && relatedTarget.hasAttribute('data-slate-spacer')) {
            return;
        }

        // COMPAT: The event should be ignored if the focus is moving to a
        // non- editable section of an element that isn't a void node (eg.
        // a list item of the check list example).
        if (relatedTarget != null && isDOMNode(relatedTarget) && AngularEditor.hasDOMNode(this.editor, relatedTarget)) {
            const node = AngularEditor.toSlateNode(this.editor, relatedTarget);

            if (Element.isElement(node) && !this.editor.isVoid(node)) {
                return;
            }
        }

        IS_FOCUSED.delete(this.editor);
    }

    private onDOMMouseDown(event: MouseEvent) {
        if (event.defaultPrevented || event.button !== 0 || event.shiftKey || !AngularEditor.hasEditableTarget(this.editor, event.target)) {
            return;
        }
        const clampedRecord = EDITOR_TO_CLAMPED_SELECTION.get(this.editor);
        if (
            clampedRecord &&
            Range.isCollapsed(clampedRecord.domSelection) &&
            this.editor.selection &&
            Range.equals(this.editor.selection, clampedRecord.selection)
        ) {
            EDITOR_TO_CLAMPED_SELECTION.delete(this.editor);
            Transforms.select(this.editor, clampedRecord.domSelection);
        }
    }

    private onDOMClick(event: MouseEvent) {
        if (
            !this.readonly &&
            AngularEditor.hasTarget(this.editor, event.target) &&
            !this.isDOMEventHandled(event, this.click) &&
            isDOMNode(event.target)
        ) {
            const node = AngularEditor.toSlateNode(this.editor, event.target);
            const path = AngularEditor.findPath(this.editor, node);
            const start = Editor.start(this.editor, path);
            const end = Editor.end(this.editor, path);

            const startVoid = Editor.void(this.editor, { at: start });
            const endVoid = Editor.void(this.editor, { at: end });

            if (event.detail === TRIPLE_CLICK && path.length >= 1) {
                let blockPath = path;
                if (!(Element.isElement(node) && Editor.isBlock(this.editor, node))) {
                    const block = Editor.above(this.editor, {
                        match: n => Element.isElement(n) && Editor.isBlock(this.editor, n),
                        at: path
                    });

                    blockPath = block?.[1] ?? path.slice(0, 1);
                }

                const range = Editor.range(this.editor, blockPath);
                Transforms.select(this.editor, range);
                return;
            }

            if (
                startVoid &&
                endVoid &&
                Path.equals(startVoid[1], endVoid[1]) &&
                !(AngularEditor.isBlockCardLeftCursor(this.editor) || AngularEditor.isBlockCardRightCursor(this.editor))
            ) {
                const range = Editor.range(this.editor, start);
                Transforms.select(this.editor, range);
            }
        }
    }

    private onDOMCompositionStart(event: CompositionEvent) {
        if (this.readonly || !AngularEditor.hasEditableTarget(this.editor, event.target) || isTargetInsideVoid(this.editor, event.target)) {
            return;
        }
        this.composition = null;
        const { selection } = this.editor;
        if (selection) {
            // solve the problem of cross node Chinese input
            if (Range.isExpanded(selection)) {
                Editor.deleteFragment(this.editor);
                this.forceRender();
            }
        }
        if (!isSelectionInsideVoid(this.editor) && !this.isDOMEventHandled(event, this.compositionStart)) {
            // Track the DOM the IME can change, even if a remote edit clears the Slate selection.
            const path = this.editor.selection?.focus.path;
            const text = path && Node.getIf(this.editor, path);
            this.composition = { element: SlateText.isText(text) ? NODE_TO_ELEMENT.get(text) : undefined };
            this.isComposing = true;
        }
        this.render();
    }

    private onDOMCompositionUpdate(event: CompositionEvent) {
        this.isDOMEventHandled(event, this.compositionUpdate);
    }

    private onDOMCompositionEnd(event: CompositionEvent) {
        if (!AngularEditor.hasTarget(this.editor, event.target) || isTargetInsideVoid(this.editor, event.target)) {
            return;
        }
        if (!this.isComposing && this.composition) {
            // Notify listeners even when the interrupted text must not be committed.
            this.syncCompositionDOM();
            this.composition = null;
            this.compositionEnd?.(event);
            return;
        }
        if (this.readonly) {
            return;
        }
        this.composition = null;
        if (this.isComposing && !event.data && this.editor.selection && !Range.isCollapsed(this.editor.selection)) {
            Transforms.delete(this.editor);
        }
        if (
            AngularEditor.hasEditableTarget(this.editor, event.target) &&
            !isSelectionInsideVoid(this.editor) &&
            !this.isDOMEventHandled(event, this.compositionEnd)
        ) {
            // COMPAT: In Chrome/Firefox, `beforeinput` events for compositions
            // aren't correct and never fire the "insertFromComposition"
            // type that we need. So instead, insert whenever a composition
            // ends since it will already have been committed to the DOM.
            if (this.isComposing === true && !IS_SAFARI && !IS_ANDROID && event.data) {
                preventInsertFromComposition(event, this.editor);
                Editor.insertText(this.editor, event.data);
            }

            // COMPAT: In Firefox 87.0 CompositionEnd fire twice
            // so we need avoid repeat insertText by isComposing === true,
            this.isComposing = false;
        }
        this.render();
    }

    private onDOMCopy(event: ClipboardEvent) {
        const window = AngularEditor.getWindow(this.editor);
        const domSelection = window.getSelection();
        const isOutsideSlate = !hasStringTarget(domSelection) && isTargetInsideVoid(this.editor, event.target);
        if (isOutsideSlate || !AngularEditor.hasTarget(this.editor, event.target)) {
            return;
        }

        // Sync the latest DOM selection before copy in case selectionchange has not fired yet.
        if (domSelection && domSelection.rangeCount > 0) {
            this.toSlateSelection();
        }

        if (this.isDOMEventHandled(event, this.copy)) {
            return;
        }

        // When Slate has no valid selection (e.g. a real cross-container selection or unmappable DOM),
        // do not preventDefault so the browser can complete native rich-text copying.
        if (!this.editor.selection) {
            return;
        }

        event.preventDefault();
        AngularEditor.setFragmentData(this.editor, event.clipboardData!, 'copy');
    }

    private onDOMCut(event: ClipboardEvent) {
        if (!this.readonly && AngularEditor.hasEditableTarget(this.editor, event.target) && !this.isDOMEventHandled(event, this.cut)) {
            event.preventDefault();
            AngularEditor.setFragmentData(this.editor, event.clipboardData!, 'cut');
            const { selection } = this.editor;

            if (selection) {
                AngularEditor.deleteCutData(this.editor);
            }
        }
    }

    private onDOMDragOver(event: DragEvent) {
        if (AngularEditor.hasTarget(this.editor, event.target) && !this.isDOMEventHandled(event, this.dragOver)) {
            // Only when the target is void, call `preventDefault` to signal
            // that drops are allowed. Editable content is droppable by
            // default, and calling `preventDefault` hides the cursor.
            const node = AngularEditor.toSlateNode(this.editor, event.target);

            if (Element.isElement(node) && Editor.isVoid(this.editor, node)) {
                event.preventDefault();
            }
        }
    }

    private onDOMDragStart(event: DragEvent) {
        if (!this.readonly && AngularEditor.hasTarget(this.editor, event.target) && !this.isDOMEventHandled(event, this.dragStart)) {
            const node = AngularEditor.toSlateNode(this.editor, event.target);
            const path = AngularEditor.findPath(this.editor, node);
            const voidMatch =
                Element.isElement(node) && (Editor.isVoid(this.editor, node) || Editor.void(this.editor, { at: path, voids: true }));

            // If starting a drag on a void node, make sure it is selected
            // so that it shows up in the selection's fragment.
            if (voidMatch) {
                const range = Editor.range(this.editor, path);
                Transforms.select(this.editor, range);
            }

            this.isDraggingInternally = true;

            AngularEditor.setFragmentData(this.editor, event.dataTransfer!, 'drag');
        }
    }

    private onDOMDrop(event: DragEvent) {
        const editor = this.editor;
        if (!this.readonly && AngularEditor.hasTarget(this.editor, event.target) && !this.isDOMEventHandled(event, this.drop)) {
            event.preventDefault();
            // Keep a reference to the dragged range before updating selection
            const draggedRange = editor.selection;

            // Find the range where the drop happened
            const range = AngularEditor.findEventRange(editor, event);
            const data = event.dataTransfer;

            Transforms.select(editor, range);

            if (this.isDraggingInternally) {
                if (draggedRange) {
                    Transforms.delete(editor, {
                        at: draggedRange
                    });
                }

                this.isDraggingInternally = false;
            }

            AngularEditor.insertData(editor, data!);

            // When dragging from another source into the editor, it's possible
            // that the current editor does not have focus.
            if (!AngularEditor.isFocused(editor)) {
                AngularEditor.focus(editor);
            }
        }
    }

    private onDOMDragEnd(event: DragEvent) {
        if (
            !this.readonly &&
            this.isDraggingInternally &&
            AngularEditor.hasTarget(this.editor, event.target) &&
            !this.isDOMEventHandled(event, this.dragEnd)
        ) {
            this.isDraggingInternally = false;
        }
    }

    private onDOMFocus(event: Event) {
        if (
            !this.readonly &&
            !this.isUpdatingSelection &&
            AngularEditor.hasEditableTarget(this.editor, event.target) &&
            !this.isDOMEventHandled(event, this.focus)
        ) {
            const el = AngularEditor.toDOMNode(this.editor, this.editor);
            const root = AngularEditor.findDocumentOrShadowRoot(this.editor);
            this.latestElement = root.activeElement;

            // COMPAT: If the editor has nested editable elements, the focus
            // can go to them. In Firefox, this must be prevented because it
            // results in issues with keyboard navigation. (2017/03/30)
            if (IS_FIREFOX && event.target !== el) {
                el.focus();
                return;
            }

            IS_FOCUSED.set(this.editor, true);
        }
    }

    private onDOMKeydown(event: KeyboardEvent) {
        const editor = this.editor;
        const root = AngularEditor.findDocumentOrShadowRoot(this.editor);
        const { activeElement } = root;
        if (
            !this.readonly &&
            AngularEditor.hasEditableTarget(editor, event.target) &&
            !isTargetInsideVoid(editor, activeElement) && // stop fire keydown handle when focus void node
            !this.isComposing &&
            !this.isDOMEventHandled(event, this.keydown)
        ) {
            const nativeEvent = event;
            const { selection } = editor;

            const element = editor.children[selection !== null ? selection.focus.path[0] : 0];
            const isRTL = direction(Node.string(element)) === 'rtl';

            try {
                // COMPAT: Since we prevent the default behavior on
                // `beforeinput` events, the browser doesn't think there's ever
                // any history stack to undo or redo, so we have to manage these
                // hotkeys ourselves. (2019/11/06)
                if (Hotkeys.isRedo(nativeEvent)) {
                    event.preventDefault();

                    if (HistoryEditor.isHistoryEditor(editor)) {
                        editor.redo();
                    }

                    return;
                }

                if (Hotkeys.isUndo(nativeEvent)) {
                    event.preventDefault();

                    if (HistoryEditor.isHistoryEditor(editor)) {
                        editor.undo();
                    }

                    return;
                }

                // COMPAT: Certain browsers don't handle the selection updates
                // properly. In Chrome, the selection isn't properly extended.
                // And in Firefox, the selection isn't properly collapsed.
                // (2017/10/17)
                if (Hotkeys.isMoveLineBackward(nativeEvent)) {
                    event.preventDefault();
                    Transforms.move(editor, { unit: 'line', reverse: true });
                    return;
                }

                if (Hotkeys.isMoveLineForward(nativeEvent)) {
                    event.preventDefault();
                    Transforms.move(editor, { unit: 'line' });
                    return;
                }

                if (Hotkeys.isExtendLineBackward(nativeEvent)) {
                    event.preventDefault();
                    Transforms.move(editor, {
                        unit: 'line',
                        edge: 'focus',
                        reverse: true
                    });
                    return;
                }

                if (Hotkeys.isExtendLineForward(nativeEvent)) {
                    event.preventDefault();
                    Transforms.move(editor, { unit: 'line', edge: 'focus' });
                    return;
                }

                // COMPAT: If a void node is selected, or a zero-width text node
                // adjacent to an inline is selected, we need to handle these
                // hotkeys manually because browsers won't be able to skip over
                // the void node with the zero-width space not being an empty
                // string.
                if (Hotkeys.isMoveBackward(nativeEvent)) {
                    event.preventDefault();

                    if (selection && Range.isCollapsed(selection)) {
                        Transforms.move(editor, { reverse: !isRTL });
                    } else if (selection) {
                        const visibleSelection = clampSelectionToVisibleRange(editor, selection);
                        if (visibleSelection && !Range.equals(visibleSelection, selection)) {
                            const [start] = Range.edges(visibleSelection);
                            Transforms.select(editor, start);
                        } else {
                            Transforms.collapse(editor, { edge: 'start' });
                        }
                    } else {
                        Transforms.collapse(editor, { edge: 'start' });
                    }

                    return;
                }

                if (Hotkeys.isMoveForward(nativeEvent)) {
                    event.preventDefault();
                    if (selection && Range.isCollapsed(selection)) {
                        Transforms.move(editor, { reverse: isRTL });
                    } else if (selection) {
                        const visibleSelection = clampSelectionToVisibleRange(editor, selection);
                        if (visibleSelection && !Range.equals(visibleSelection, selection)) {
                            const [, end] = Range.edges(visibleSelection);
                            Transforms.select(editor, end);
                        } else {
                            Transforms.collapse(editor, { edge: 'end' });
                        }
                    } else {
                        Transforms.collapse(editor, { edge: 'end' });
                    }

                    return;
                }

                if (Hotkeys.isMoveWordBackward(nativeEvent)) {
                    event.preventDefault();

                    if (selection && Range.isExpanded(selection)) {
                        Transforms.collapse(editor, { edge: 'focus' });
                    }

                    Transforms.move(editor, { unit: 'word', reverse: !isRTL });
                    return;
                }

                if (Hotkeys.isMoveWordForward(nativeEvent)) {
                    event.preventDefault();

                    if (selection && Range.isExpanded(selection)) {
                        Transforms.collapse(editor, { edge: 'focus' });
                    }

                    Transforms.move(editor, { unit: 'word', reverse: isRTL });
                    return;
                }

                if (isKeyHotkey('mod+a', event)) {
                    this.editor.selectAll();
                    event.preventDefault();
                    return;
                }

                // COMPAT: Certain browsers don't support the `beforeinput` event, so we
                // fall back to guessing at the input intention for hotkeys.
                // COMPAT: In iOS, some of these hotkeys are handled in the
                if (!HAS_BEFORE_INPUT_SUPPORT) {
                    // We don't have a core behavior for these, but they change the
                    // DOM if we don't prevent them, so we have to.
                    if (Hotkeys.isBold(nativeEvent) || Hotkeys.isItalic(nativeEvent) || Hotkeys.isTransposeCharacter(nativeEvent)) {
                        event.preventDefault();
                        return;
                    }

                    if (Hotkeys.isSplitBlock(nativeEvent)) {
                        event.preventDefault();
                        Editor.insertBreak(editor);
                        return;
                    }

                    if (Hotkeys.isDeleteBackward(nativeEvent)) {
                        event.preventDefault();

                        if (selection && Range.isExpanded(selection)) {
                            Editor.deleteFragment(editor, {
                                direction: 'backward'
                            });
                        } else {
                            Editor.deleteBackward(editor);
                        }

                        return;
                    }

                    if (Hotkeys.isDeleteForward(nativeEvent)) {
                        event.preventDefault();

                        if (selection && Range.isExpanded(selection)) {
                            Editor.deleteFragment(editor, {
                                direction: 'forward'
                            });
                        } else {
                            Editor.deleteForward(editor);
                        }

                        return;
                    }

                    if (Hotkeys.isDeleteLineBackward(nativeEvent)) {
                        event.preventDefault();

                        if (selection && Range.isExpanded(selection)) {
                            Editor.deleteFragment(editor, {
                                direction: 'backward'
                            });
                        } else {
                            Editor.deleteBackward(editor, { unit: 'line' });
                        }

                        return;
                    }

                    if (Hotkeys.isDeleteLineForward(nativeEvent)) {
                        event.preventDefault();

                        if (selection && Range.isExpanded(selection)) {
                            Editor.deleteFragment(editor, {
                                direction: 'forward'
                            });
                        } else {
                            Editor.deleteForward(editor, { unit: 'line' });
                        }

                        return;
                    }

                    if (Hotkeys.isDeleteWordBackward(nativeEvent)) {
                        event.preventDefault();

                        if (selection && Range.isExpanded(selection)) {
                            Editor.deleteFragment(editor, {
                                direction: 'backward'
                            });
                        } else {
                            Editor.deleteBackward(editor, { unit: 'word' });
                        }

                        return;
                    }

                    if (Hotkeys.isDeleteWordForward(nativeEvent)) {
                        event.preventDefault();

                        if (selection && Range.isExpanded(selection)) {
                            Editor.deleteFragment(editor, {
                                direction: 'forward'
                            });
                        } else {
                            Editor.deleteForward(editor, { unit: 'word' });
                        }

                        return;
                    }
                } else {
                    if (IS_CHROME || IS_SAFARI) {
                        // COMPAT: Chrome and Safari support `beforeinput` event but do not fire
                        // an event when deleting backwards in a selected void inline node
                        if (
                            selection &&
                            (Hotkeys.isDeleteBackward(nativeEvent) || Hotkeys.isDeleteForward(nativeEvent)) &&
                            Range.isCollapsed(selection)
                        ) {
                            const currentNode = Node.parent(editor, selection.anchor.path);
                            if (
                                Element.isElement(currentNode) &&
                                Editor.isVoid(editor, currentNode) &&
                                (Editor.isInline(editor, currentNode) || Editor.isBlock(editor, currentNode))
                            ) {
                                event.preventDefault();
                                Editor.deleteBackward(editor, {
                                    unit: 'block'
                                });
                                return;
                            }
                        }
                    }
                }
            } catch (error) {
                this.editor.onError({
                    code: SlateErrorCode.OnDOMKeydownError,
                    nativeError: error
                });
            }
        }
    }

    private onDOMPaste(event: ClipboardEvent) {
        // COMPAT: Certain browsers don't support the `beforeinput` event, so we
        // fall back to React's `onPaste` here instead.
        // COMPAT: Firefox, Chrome and Safari are not emitting `beforeinput` events
        // when "paste without formatting" option is used.
        // This unfortunately needs to be handled with paste events instead.
        if (
            !this.isDOMEventHandled(event, this.paste) &&
            (!HAS_BEFORE_INPUT_SUPPORT || isPlainTextOnlyPaste(event) || forceOnDOMPaste) &&
            !this.readonly &&
            AngularEditor.hasEditableTarget(this.editor, event.target)
        ) {
            event.preventDefault();
            AngularEditor.insertData(this.editor, event.clipboardData!);
        }
    }

    private onFallbackBeforeInput(event: BeforeInputEvent) {
        // COMPAT: Certain browsers don't support the `beforeinput` event, so we
        // fall back to React's leaky polyfill instead just for it. It
        // only works for the `insertText` input type.
        if (
            !HAS_BEFORE_INPUT_SUPPORT &&
            !this.readonly &&
            !this.isDOMEventHandled(event.nativeEvent, this.beforeInput) &&
            AngularEditor.hasEditableTarget(this.editor, event.nativeEvent.target)
        ) {
            event.nativeEvent.preventDefault();
            try {
                const text = event.data;
                if (this.editor.selection && !Range.isCollapsed(this.editor.selection)) {
                    Editor.deleteFragment(this.editor);
                }
                // just handle Non-IME input
                if (!this.isComposing) {
                    Editor.insertText(this.editor, text);
                }
            } catch (error) {
                this.editor.onError({
                    code: SlateErrorCode.ToNativeSelectionError,
                    nativeError: error
                });
            }
        }
    }

    private isDOMEventHandled(event: Event, handler?: (event: any) => void) {
        if (!handler) {
            return false;
        }
        handler(event);
        return event.defaultPrevented;
    }
    //#endregion

    ngOnDestroy() {
        this.isComposing = false;
        this.composition = null;
        if (this.tryUpdateVirtualViewportAnimId) {
            cancelAnimationFrame(this.tryUpdateVirtualViewportAnimId);
            this.tryUpdateVirtualViewportAnimId = 0;
        }
        cancelScrollToElementConvergence(this.editor);
        this.scrollEchoGuard.clear();
        this.baselineAnchor = null;
        this.baselineBlockRects = [];
        this.baselineCenterOutletHeight = 0;
        this.lastMeasuredBlockHeights.clear();
        this.editorResizeObserver?.disconnect();
        this.editorScrollContainerResizeObserver?.disconnect();
        this.mountedBlockResizeObserver?.disconnect();
        this.mountedBlockResizeObserver = undefined;
        this.observedBlockTargets.clear();
        this.clearWindowInteractionListeners();
        if (this.hasEditableOverflowAnchorLock) {
            releaseOverflowAnchorNone(this.elementRef.nativeElement);
            this.hasEditableOverflowAnchorLock = false;
        }
        releaseOverflowAnchorNone(this.observedAnchorStyleElement);
        this.observedAnchorStyleElement = null;
        NODE_TO_ELEMENT.delete(this.editor);
        this.manualListeners.forEach(manualListener => {
            manualListener();
        });
        this.destroy$.complete();
        EDITOR_TO_ON_CHANGE.delete(this.editor);
    }
}

export const defaultScrollSelectionIntoView = (editor: AngularEditor, domRange: DOMRange) => {
    // This was affecting the selection of multiple blocks and dragging behavior,
    // so enabled only if the selection has been collapsed.
    if (domRange.getBoundingClientRect && (!editor.selection || (editor.selection && Range.isCollapsed(editor.selection)))) {
        const leafEl = domRange.startContainer.parentElement!;

        // COMPAT: In Chrome, domRange.getBoundingClientRect() can return zero dimensions for valid ranges (e.g. line breaks).
        // When this happens, do not scroll like most editors do.
        const domRect = domRange.getBoundingClientRect();
        const isZeroDimensionRect = domRect.width === 0 && domRect.height === 0 && domRect.x === 0 && domRect.y === 0;

        if (isZeroDimensionRect) {
            const leafRect = leafEl.getBoundingClientRect();
            const leafHasDimensions = leafRect.width > 0 || leafRect.height > 0;

            if (leafHasDimensions) {
                return;
            }
        }

        leafEl.getBoundingClientRect = domRange.getBoundingClientRect.bind(domRange);
        scrollIntoView(leafEl, {
            scrollMode: 'if-needed'
        });
        delete (leafEl as any).getBoundingClientRect;
    }
};

/**
 * Check if the target is inside void and in the editor.
 */

const isTargetInsideVoid = (editor: AngularEditor, target: EventTarget | null): boolean => {
    let slateNode: Node | null = null;
    try {
        slateNode = AngularEditor.hasTarget(editor, target) ? AngularEditor.toSlateNode(editor, target) : null;
    } catch (error) {}
    return !!(slateNode && Element.isElement(slateNode) && Editor.isVoid(editor, slateNode));
};

export const isSelectionInsideVoid = (editor: AngularEditor) => {
    const selection = editor.selection;
    if (selection && Range.isCollapsed(selection)) {
        const currentNode = Node.parent(editor, selection.anchor.path);
        return Element.isElement(currentNode) && Editor.isVoid(editor, currentNode);
    }
    return false;
};

const hasStringTarget = (domSelection: DOMSelection | null) => {
    return (
        !!domSelection &&
        !!domSelection.anchorNode?.parentElement &&
        !!domSelection.focusNode?.parentElement &&
        (domSelection.anchorNode.parentElement.hasAttribute('data-slate-string') ||
            domSelection.anchorNode.parentElement.hasAttribute('data-slate-zero-width')) &&
        (domSelection.focusNode.parentElement.hasAttribute('data-slate-string') ||
            domSelection.focusNode.parentElement.hasAttribute('data-slate-zero-width'))
    );
};

/**
 * remove default insert from composition
 * @param text
 */
const preventInsertFromComposition = (event: Event, editor: AngularEditor) => {
    const types = ['compositionend', 'insertFromComposition'];
    if (!types.includes(event.type)) {
        return;
    }
    const insertText = (event as CompositionEvent).data;
    const window = AngularEditor.getWindow(editor);
    const domSelection = window.getSelection();
    // ensure text node insert composition input text
    if (
        insertText &&
        domSelection &&
        domSelection.anchorNode instanceof Text &&
        domSelection.anchorNode.textContent?.endsWith(insertText)
    ) {
        const textNode = domSelection.anchorNode;
        textNode.splitText(textNode.length - insertText.length).remove();
    }
};
