---
'slate-angular': patch
---

clamp readonly trailing external selections to the last rendered visible and expanded point instead of `Editor.end(editor, [])`, preventing copy errors when trailing collapsed blocks or unexpanded containers exist
