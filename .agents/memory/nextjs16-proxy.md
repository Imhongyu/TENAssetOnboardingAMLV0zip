---
name: Next.js 16 proxy convention
description: middleware.ts is deprecated in Next.js 16; the file must be named proxy.ts and export a function named proxy (not middleware).
---

In Next.js 16, `middleware.ts` is replaced by `proxy.ts`. Key differences:

1. **File name**: must be `proxy.ts` (not `middleware.ts`)
2. **Export name**: must export `async function proxy(request: NextRequest)` OR a default export — NOT named `middleware`
3. **Config export**: `export const config = { matcher: [...] }` still works as-is
4. **API surface**: `NextRequest`, `NextResponse`, `createServerClient` from `@supabase/ssr` all work identically
5. The codemod `npx @next/codemod@canary middleware-to-proxy .` can do this automatically

**Why:** Next.js 16 renamed middleware to proxy to better reflect its role as a request proxy layer.

**How to apply:** Any time you create or edit request interception logic in a Next.js 16 project, use `proxy.ts` and export the function as `proxy`.
