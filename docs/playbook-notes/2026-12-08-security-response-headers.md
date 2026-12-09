# 2026-12-08 - Security response headers (proposed MAZER-SEC-001)

- WHAT changed: `vercel.json` gains one `headers` rule on `/(.*)`: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN`, a minimal `Permissions-Policy` (camera, microphone, geolocation, payment, usb off), and `Content-Security-Policy-Report-Only` only. `public/robots.txt` (allow all; ignored by the workbox precache). `tests/config/vercel-security-headers.test.ts` pins the set.
- WHY: a 2026-12-08 `curl -I` showed only Strict-Transport-Security on mazer.fawxzzy.com.
- Rule: CSP stays Report-Only until a deployed headless run shows zero violations; flip to enforcing in its own PR.
- Rule: no `Cache-Control` rule is added, so index.html and release.json keep Vercel defaults.
- Not verified: headers only exist on Vercel; nothing deployed, nothing on a phone.
