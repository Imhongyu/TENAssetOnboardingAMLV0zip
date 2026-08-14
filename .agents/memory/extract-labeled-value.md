---
name: extractLabeledValue — line-bounded label helper for document field extraction
description: Old regex patterns using [A-Za-z\s] cross line boundaries; all document type branches must use extractLabeledValue instead.
---

# extractLabeledValue — line-bounded label helper

## The cross-line bug

Character classes like `[A-Za-z\s\-\.]{2,59}` include `\s`, which matches `\n` in JavaScript. Greedy quantifiers then capture across line boundaries:

- `Full Name: Alex Demo` → captures `"Alex Demo\nAddress"` → cleaned to `"Alex Demo Address"` (wrong)
- `Address: ...` → matches earlier heading `"Residential Address Confirmation"` instead of the actual address line (no line anchor)

This bug exists in ALL document type branches in `lib/documents/fields.ts` that use the old `tryLabeledMatch` pattern with character classes containing `\s`.

## The fix — extractLabeledValue

Added to `lib/documents/fields.ts`. Already applied to `extractAddressProofFields`. Still needed in `extractIdentityDocumentFields`, `extractBankStatementFields`, etc.

```ts
function extractLabeledValue(text: string, labels: string[]): { value: string; snippetText: string } | null
```

Guarantees:
- Normalises CRLF → LF, NBSP → space before matching
- `(?:^|\n)` anchors to line start — prevents matching mid-line text like "Residential Address"
- `([^\n]+)` captures only to end of line — never crosses into the next field
- Case-insensitive; tolerates optional whitespace around `:`
- Labels tried in order (most specific first); returns first match
- Snippet is the matched line only, trimmed, capped at 150 chars

## Label ordering principle

Put the most specific label first. Generic labels like `"Name"` or `"Date"` go last to avoid false matches on lines like `"Issuer Name:"` or `"Document Date:"`.

## Smoke test

`scripts/smoke-test-fields.ts` — run with `npx tsx scripts/smoke-test-fields.ts`. Covers Address Proof only; Identity Document and Bank Statement still need coverage (proposed follow-up tasks #11, #12).
