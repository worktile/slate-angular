import { Text } from 'slate';
import { ComponentRef, EmbeddedViewRef, IterableDiffer, IterableDiffers, ViewContainerRef } from '@angular/core';
import { ViewType } from '../../types/view';
import { SlateLeafContext, SlateTextContext, SlateViewContext } from '../context';
import { createEmbeddedViewOrComponentOrFlavour, getRootNodes, mount, mountOnItemChange, updateContext } from './utils';
import { FlavourRef } from '../flavour/ref';
import { DefaultLeafFlavour } from '../../components/leaf/leaf.flavour';

export const TEXT_TO_LEAVES_RENDER = new WeakMap<Text, LeavesRender>();

export class LeavesRender {
    private text: Text | null = null;
    private views: (EmbeddedViewRef<any> | ComponentRef<any> | FlavourRef)[] = [];
    private contexts: SlateLeafContext[] = [];
    private viewTypes: ViewType[] = [];
    private differ!: IterableDiffer<any>;

    constructor(
        private viewContext: SlateViewContext,
        private viewContainerRef: ViewContainerRef,
        private getOutletParent: () => HTMLElement,
        private getOutletElement: () => HTMLElement | null
    ) {}

    public initialize(context: SlateTextContext) {
        this.registerText(context.text);
        const { decoratedLeaves, contexts } = this.getLeaves(context);
        this.contexts = contexts;
        contexts.forEach(context => {
            const viewType = getViewType(context, this.viewContext);
            const view = createEmbeddedViewOrComponentOrFlavour(viewType, context, this.viewContext, this.viewContainerRef);
            this.views.push(view);
            this.viewTypes.push(viewType);
        });
        mount(this.views, null, this.getOutletParent(), this.getOutletElement());
        const newDiffers = this.viewContext.editor.injector.get(IterableDiffers);
        this.differ = newDiffers.find(decoratedLeaves).create(trackBy(this.viewContext));
        this.differ.diff(decoratedLeaves);
    }

    public update(context: SlateTextContext) {
        this.registerText(context.text);
        const { decoratedLeaves, contexts } = this.getLeaves(context);
        const outletParent = this.getOutletParent();
        const diffResult = this.differ.diff(decoratedLeaves);
        if (diffResult) {
            let firstRootNode = getRootNodes(this.views[0])[0];
            const newViewTypes: ViewType[] = [];
            const newViews: (EmbeddedViewRef<any> | ComponentRef<any> | FlavourRef)[] = [];
            diffResult.forEachItem(record => {
                let context = getContext(record.currentIndex!, contexts);
                const viewType = getViewType(context, this.viewContext);
                newViewTypes.push(viewType);
                let view: EmbeddedViewRef<any> | ComponentRef<any> | FlavourRef;
                if (record.previousIndex === null) {
                    view = createEmbeddedViewOrComponentOrFlavour(viewType, context, this.viewContext, this.viewContainerRef);
                    newViews.push(view);
                    mountOnItemChange(record.currentIndex!, record.item, newViews, null, outletParent, firstRootNode, this.viewContext);
                } else {
                    const previousView = this.views[record.previousIndex];
                    const previousViewType = this.viewTypes[record.previousIndex];
                    if (previousViewType !== viewType) {
                        view = createEmbeddedViewOrComponentOrFlavour(viewType, context, this.viewContext, this.viewContainerRef);
                        const firstRootNode = getRootNodes(previousView, null)[0];
                        const newRootNodes = getRootNodes(view, null);
                        firstRootNode.replaceWith(...newRootNodes);
                        previousView.destroy();
                    } else {
                        view = previousView;
                        updateContext(previousView, context, this.viewContext);
                    }
                    newViews.push(view);
                }
            });
            diffResult.forEachRemovedItem(record => {
                const view = this.views[record.previousIndex!];
                view.destroy();
            });
            diffResult.forEachMovedItem(record => {
                mountOnItemChange(record.currentIndex!, record.item, newViews, null, outletParent, firstRootNode, this.viewContext);
            });
            this.viewTypes = newViewTypes;
            this.views = newViews;
        }
        this.contexts = contexts;
    }

    public syncDOM() {
        this.views.forEach((view, index) => {
            const context = { ...this.contexts[index], syncDOM: true };
            try {
                updateContext(view, context, this.viewContext);
            } finally {
                context.syncDOM = false;
            }
        });
    }

    private registerText(text: Text) {
        if (this.text !== text) {
            this.unregisterText();
            this.text = text;
        }
        TEXT_TO_LEAVES_RENDER.set(text, this);
    }

    private unregisterText() {
        if (this.text && TEXT_TO_LEAVES_RENDER.get(this.text) === this) {
            TEXT_TO_LEAVES_RENDER.delete(this.text);
        }
    }

    private getLeaves(context: SlateTextContext) {
        const decoratedLeaves = Text.decorations(context.text, context.decorations);
        const contexts: SlateLeafContext[] = decoratedLeaves.map((decoratedLeaf, index) => {
            return {
                leaf: decoratedLeaf.leaf,
                leafPosition: decoratedLeaf.position,
                text: context.text,
                parent: context.parent,
                index,
                isLast: context.isLast && index === decoratedLeaves.length - 1
            };
        });
        return { decoratedLeaves, contexts };
    }

    public destroy() {
        this.unregisterText();
        this.views.forEach(view => view.destroy());
    }
}

export function getContext(index: number, leafContexts: SlateLeafContext[]): SlateLeafContext {
    return leafContexts[index];
}

export function getViewType(leafContext: SlateLeafContext, viewContext: SlateViewContext) {
    return (viewContext.renderLeaf && viewContext.renderLeaf(leafContext.leaf)) || DefaultLeafFlavour;
}

export function trackBy(viewContext: SlateViewContext) {
    return (index: number, node: any) => {
        return index;
    };
}
