---
name: PDF parser configuration for Next.js / Turbopack
description: pdf-parse v2 + @napi-rs/canvas require serverExternalPackages; use PDFParse class API with destroy() in finally.
---

# PDF parser configuration

## serverExternalPackages (next.config.js)

Both `pdf-parse` and `@napi-rs/canvas` must be listed in `serverExternalPackages`:

```js
serverExternalPackages: ['pdf-parse', '@napi-rs/canvas'],
```

Without this, Turbopack bundles them and the native `@napi-rs/canvas` binding fails to load (`Cannot load "@napi-rs/canvas"` / `DOMMatrix is not defined`).

**Why:** pdfjs-dist (used internally by pdf-parse) depends on `@napi-rs/canvas` for DOMMatrix. Turbopack cannot inline native Node bindings.

## PDFParse class API (v2)

pdf-parse 2.x exports a class, not a callable function:

```ts
const { PDFParse } = require('pdf-parse') as {
  PDFParse: new (options: { data: Buffer }) => {
    getText(): Promise<{ text: string; total: number }>;
    destroy(): Promise<void>;
  };
};

const parser = new PDFParse({ data: nodeBuffer });
try {
  const result = await parser.getText();
  // result.text — raw string; result.total — page count (or 0/undefined if unknown)
} finally {
  await parser.destroy(); // always call, even on throw
}
```

**Page count:** use `result.total` only if `Number.isFinite(result.total) && result.total > 0`; otherwise return `null`. Do not invent a page count.

**Privacy:** never log `result.text` or any extracted content.
