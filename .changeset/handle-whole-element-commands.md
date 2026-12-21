---
'slate-angular': patch
---

Handle whole-element selections in Slate editing commands. Ignore text insertion and line breaks, delete only the selected element, and extend text selections from the start of its body.
