# Vendored: tree-sitter (WebAssembly)

Used by bin/provsym.mjs to find the function, method or class a changed hunk sits in (code history, `team why`).

- `tree-sitter.js`, `tree-sitter.wasm`: web-tree-sitter 0.25.10 (MIT, see LICENSE). 0.27 cannot load these grammars (the dylink section changed), 0.25 can.
- `tree-sitter-javascript.wasm`, `tree-sitter-typescript.wasm`: grammars from tree-sitter-wasms 0.1.13 (prebuilt from the tree-sitter-javascript and tree-sitter-typescript 0.20 grammars, MIT).

To update: `npm i web-tree-sitter@0.25.10 tree-sitter-wasms@0.1.13` in a scratch folder and copy the files; run scripts/test-provsym.mjs.
Other languages get no symbol (their hunks are still recorded).
