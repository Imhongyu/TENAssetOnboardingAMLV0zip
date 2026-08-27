---
name: Phase 3E-2 Task 65 — first real R2 live-transport contact
description: Lessons from the first genuinely live (non-faked) I/O run against the disposable R2 Supabase project — a TLS quirk for real pg.Client connections, and how the secret-key-as-bearer PostgREST pattern actually behaves live.
---

Task 65 was the first task authorized to perform real network/DB I/O against R2
(mponcjvkshoohlilgjcz). All 7 required proofs (construction inertness, single
and dual real PG connections, evidence-transport read through the full
composition, authenticated HTTP/PostgREST read, Auth-admin not-found read,
password sign-in denial) passed with zero mutations. Classification A.

**TLS quirk with real `pg.Client` against this Supabase project.** Passing
`{ connectionString, ssl: { rejectUnauthorized: false } }` to `pg.Client` is
*not* enough — it still throws "self-signed certificate in certificate chain".
The project's `DATABASE_URL` carries its own `sslmode=require` query param,
and `pg-connection-string` parses that into a `verify-full` TLS config that
overrides the explicit `ssl` object passed alongside it.

**Why:** newer `pg`/`pg-connection-string` versions treat `sslmode=require`
(and `prefer`, `verify-ca`) as aliases for `verify-full`, and the
connection-string-derived SSL settings win over the sibling `ssl:` option
when both are present.

**How to apply:** before constructing a real `pg.Client` against this R2
project (or likely any Supabase Postgres URL with `sslmode=require` baked
in), strip the `sslmode` query param from the connection string with `new
URL(...)`/`searchParams.delete("sslmode")`, then pass the sanitized string
alongside an explicit `ssl: { rejectUnauthorized: false }`. This only changes
TLS verification behavior for the smoke/test connection — it does not touch
host, credentials, or any project-identity guard.

**Secret-key-as-bearer PostgREST reads return 4xx on this project.** A GET to
`/rest/v1/cases?select=id&limit=1` with `Authorization: Bearer <secret key>`
(no real JWT/session) came back as a real `4xx`, not `2xx` — expected and
safe (R2 has no fixtures/sessions yet), but worth knowing going in: don't
treat a live 4xx from that pattern alone as a transport defect. It still
proves host/routing/key-attachment/response-parsing all work.
