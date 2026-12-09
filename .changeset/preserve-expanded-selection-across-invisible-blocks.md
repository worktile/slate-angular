---
'slate-angular': patch
---

preserve expanded model selections whose endpoints land on invisible or unexpanded nodes while clamping only the rendered DOM selection and clipboard DOM range, preventing select-all deselection and ensuring full copy/cut/delete coverage across collapsed trailing blocks
