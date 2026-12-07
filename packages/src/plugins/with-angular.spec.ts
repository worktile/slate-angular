import { ComponentFixture, fakeAsync, flush, TestBed, tick } from '@angular/core/testing';
import { createEditor, Transforms, Node, Element, Editor } from 'slate';
import { withAngular } from './with-angular';
import { AngularEditor } from './angular-editor';
import { BasicEditableComponent } from '../testing/basic-editable.component';
import * as Types from 'custom-types';
import { configureBasicEditableTestingModule } from '../testing/module';
import { EDITOR_TO_ON_CHANGE, NODE_TO_KEY } from 'slate-dom';

describe('with-angular', () => {
    let angularEditor: AngularEditor;
    function configEditor() {
        angularEditor = withAngular(createEditor());
        angularEditor.children = [
            {
                type: 'paragraph',
                children: [
                    { text: 'This is editable ' },
                    { text: 'rich' },
                    { text: ' text, ' },
                    { text: 'much' },
                    { text: ' better than a ' },
                    { text: '<textarea>' },
                    { text: '!' }
                ]
            }
        ];
    }

    beforeEach(() => {
        configEditor();
    });

    describe('getAllVisibleStates', () => {
        it('should delegate to isVisible by default', () => {
            angularEditor.children = [
                { type: 'paragraph', children: [{ text: 'visible-1' }] },
                { type: 'paragraph', hidden: true, children: [{ text: 'hidden-2' }] } as any,
                { type: 'paragraph', children: [{ text: 'visible-3' }] }
            ];
            angularEditor.isVisible = element => !(element as any).hidden;

            expect(angularEditor.getAllVisibleStates()).toEqual([true, false, true]);
        });
    });

    describe('onChange', () => {
        it('default onChange was called', fakeAsync(() => {
            spyOn(angularEditor, 'onChange').and.callThrough();
            Transforms.select(angularEditor, {
                anchor: {
                    path: [0, 0],
                    offset: 0
                },
                focus: {
                    path: [0, 0],
                    offset: 3
                }
            });
            flush();
            expect(angularEditor.onChange).toHaveBeenCalled();
        }));
        it('custom onChange was called', fakeAsync(() => {
            let isOnChanged = false;
            EDITOR_TO_ON_CHANGE.set(angularEditor, () => {
                isOnChanged = true;
            });
            Transforms.select(angularEditor, {
                anchor: {
                    path: [0, 0],
                    offset: 0
                },
                focus: {
                    path: [0, 0],
                    offset: 3
                }
            });
            flush();
            expect(isOnChanged).toBeTruthy();
        }));
    });

    describe('apply', () => {
        let component: BasicEditableComponent;
        let fixture: ComponentFixture<BasicEditableComponent>;

        it('preserves the original node key when splitting a paragraph', () => {
            const editor = withAngular(createEditor());
            editor.children = [{ type: 'paragraph', children: [{ text: 'before' }, { text: 'after' }] }];

            const originalParagraph = Node.get(editor, [0]);
            const originalKey = AngularEditor.findKey(editor, originalParagraph);

            editor.apply({ type: 'split_node', path: [0], position: 1, properties: { type: 'paragraph' } });

            const leftParagraph = Node.get(editor, [0]);
            const rightParagraph = Node.get(editor, [1]);
            expect(leftParagraph).not.toBe(originalParagraph);
            expect(AngularEditor.findKey(editor, leftParagraph)).toBe(originalKey);
            expect(AngularEditor.findKey(editor, rightParagraph)).not.toBe(originalKey);
        });

        it('preserves the target node key when merging paragraphs', () => {
            const editor = withAngular(createEditor());
            editor.children = [
                { type: 'paragraph', children: [{ text: 'before' }] },
                { type: 'paragraph', children: [{ text: 'after' }] }
            ];

            const targetParagraph = Node.get(editor, [0]);
            const targetKey = AngularEditor.findKey(editor, targetParagraph);

            editor.apply({ type: 'merge_node', path: [1], position: 1, properties: { type: 'paragraph' } });

            const mergedParagraph = Node.get(editor, [0]);
            expect(mergedParagraph).not.toBe(targetParagraph);
            expect(AngularEditor.findKey(editor, mergedParagraph)).toBe(targetKey);
        });

        beforeEach(fakeAsync(() => {
            configureBasicEditableTestingModule([BasicEditableComponent]);
            fixture = TestBed.createComponent(BasicEditableComponent);
            component = fixture.componentInstance;
            component.value = [
                { type: 'paragraph', children: [{ text: 'first text!' }] },
                {
                    type: 'table',
                    children: [
                        {
                            type: 'table-row',
                            children: [
                                {
                                    type: 'table-cell',
                                    children: [
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '1!' }]
                                        },
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '2!' }]
                                        }
                                    ]
                                },
                                {
                                    type: 'table-cell',
                                    children: [
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '3!' }]
                                        },
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '4!' }]
                                        }
                                    ]
                                }
                            ]
                        },
                        {
                            type: 'table-row',
                            children: [
                                {
                                    type: 'table-cell',
                                    children: [
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '5!' }]
                                        },
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '6!' }]
                                        }
                                    ]
                                },
                                {
                                    type: 'table-cell',
                                    children: [
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '7!' }]
                                        },
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '8!' }]
                                        }
                                    ]
                                }
                            ]
                        }
                    ]
                },
                {
                    type: 'table',
                    children: [
                        {
                            type: 'table-row',
                            children: [
                                {
                                    type: 'table-cell',
                                    children: [
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '1!' }]
                                        },
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '2!' }]
                                        }
                                    ]
                                },
                                {
                                    type: 'table-cell',
                                    children: [
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '3!' }]
                                        },
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '4!' }]
                                        }
                                    ]
                                }
                            ]
                        },
                        {
                            type: 'table-row',
                            children: [
                                {
                                    type: 'table-cell',
                                    children: [
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '5!' }]
                                        },
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '6!' }]
                                        }
                                    ]
                                },
                                {
                                    type: 'table-cell',
                                    children: [
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '7!' }]
                                        },
                                        {
                                            type: 'paragraph',
                                            children: [{ text: '8!' }]
                                        }
                                    ]
                                }
                            ]
                        }
                    ]
                },
                { type: 'paragraph', children: [{ text: 'last text!' }] }
            ];
            fixture.detectChanges();
            flush();
            fixture.detectChanges();
        }));

        afterEach(() => {
            fixture.destroy();
        });

        it('move node to sibling when there have a common parent', fakeAsync(() => {
            const oldPath = [1, 0, 0, 0];
            const newPath = [1, 0, 0, 1];
            const tablePath = [1];
            const tableRowPath = [1, 0];
            const tableCellPath = [1, 0, 0];
            const tableNode = Node.get(component.editor, tablePath);
            const tableRowNode = Node.get(component.editor, tableRowPath);
            const tableCellNode = Node.get(component.editor, tableCellPath);
            Transforms.moveNodes(component.editor, {
                at: oldPath,
                to: newPath
            });
            tick(100);
            const newTableNode = Node.get(component.editor, tablePath);
            const newTableRowNode = Node.get(component.editor, tableRowPath);
            const newTableCellNode = Node.get(component.editor, tableCellPath);
            expect(tableNode).not.toEqual(newTableNode);
            validKey(tableNode, newTableNode);
            expect(tableRowNode).not.toEqual(newTableRowNode);
            validKey(tableRowNode, newTableRowNode);
            expect(tableCellNode).not.toEqual(newTableCellNode);
            validKey(tableCellNode, newTableCellNode);
        }));

        it('move node to sibling when there is no common parent', fakeAsync(() => {
            const oldPath = [1, 0, 0, 0];
            const newPath = [2, 0, 0, 1];

            const tablePath = [1];
            const tableRowPath = [1, 0];
            const tableCellPath = [1, 0, 0];
            const tableNode = Node.get(component.editor, tablePath);
            const tableRowNode = Node.get(component.editor, tableRowPath);
            const tableCellNode = Node.get(component.editor, tableCellPath);

            const tablePath2 = [2];
            const tableRowPath2 = [2, 0];
            const tableCellPath2 = [2, 0, 0];
            const tableNode2 = Node.get(component.editor, tablePath2);
            const tableRowNode2 = Node.get(component.editor, tableRowPath2);
            const tableCellNode2 = Node.get(component.editor, tableCellPath2);

            Transforms.moveNodes(component.editor, {
                at: oldPath,
                to: newPath
            });
            tick(100);

            // valid move origin
            const newTableNode = Node.get(component.editor, tablePath);
            const newTableRowNode = Node.get(component.editor, tableRowPath);
            const newTableCellNode = Node.get(component.editor, tableCellPath);
            expect(tableNode).not.toEqual(newTableNode);
            validKey(tableNode, newTableNode);
            expect(tableRowNode).not.toEqual(newTableRowNode);
            validKey(tableRowNode, newTableRowNode);
            expect(tableCellNode).not.toEqual(newTableCellNode);
            validKey(tableCellNode, newTableCellNode);

            // valid move target
            const newTableNode2 = Node.get(component.editor, tablePath2);
            const newTableRowNode2 = Node.get(component.editor, tableRowPath2);
            const newTableCellNode2 = Node.get(component.editor, tableCellPath2);
            expect(tableNode2).not.toEqual(newTableNode2);
            validKey(tableNode2, newTableNode2);
            expect(tableRowNode2).not.toEqual(newTableRowNode2);
            validKey(tableRowNode2, newTableRowNode2);
            expect(tableCellNode2).not.toEqual(newTableCellNode2);
            validKey(tableCellNode2, newTableCellNode2);
        }));

        it('can correctly insert the list in the last row', fakeAsync(() => {
            Transforms.select(component.editor, Editor.end(component.editor, [3]));
            component.editor.insertBreak();
            Transforms.wrapNodes(
                component.editor,
                { type: 'list-item', children: [] },
                {
                    at: [4],
                    split: true
                }
            );
            Transforms.wrapNodes(component.editor, { type: 'numbered-list', children: [] } as any, {
                at: [4, 0, 0],
                match: node => Element.isElement(node) && node.type === 'list-item'
            });

            expect(component.editor.children.length).toBe(5);
            expect((component.editor.children[4] as any).type).toBe('numbered-list');
        }));
    });
});

const validKey = (oldNode: Node, newNode: Node) => {
    expect(NODE_TO_KEY.get(oldNode)).toEqual(NODE_TO_KEY.get(newNode));
};
