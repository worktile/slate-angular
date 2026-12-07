---
'slate-angular': patch
---

clamp trailing external boundary DOM selections (e.g. triple-click in a readonly editor) back to the editor end so copying preserves rich text and Slate fragments, and skip `preventDefault()` in `onDOMCopy` when Slate has no valid selection so real cross-container selections fall back to native browser copy
