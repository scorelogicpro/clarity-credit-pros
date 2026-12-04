# Logo load fix — optimized header variant

**Date:** 2026-11-20 ~04:35 CST · **Repo:** `~/workspace/muse-ai-credit-enforcement-os/`

## Problem

`public/brand-logo.png` is 499,132 bytes at 1012×483, displayed at 180×86 in the
sticky header (`next/image` with `priority` already set) and 506×242 on the audit
page. Warm it takes ~0.95s to download; on a cold free-plan start it is the
biggest asset on first paint and visibly lags ~5 seconds. The header downloads
~6x more pixels than it displays.

## What was built

### Optimized variant (same logo, not a redesign)

`public/brand-logo-header.webp` — the original resized to **360×172** (2x the
180×86 display size, retina-sharp) and re-encoded as **lossless WebP**.

| File | Dimensions | Bytes | vs original |
|---|---|---|---|
| `public/brand-logo.png` (original) | 1012×483 | 499,132 | — |
| `public/brand-logo-header.webp` (new) | 360×172 | 53,196 | **9.4x smaller** |

Candidates measured (all resized from the same original with LANCZOS):

| Candidate | Bytes | Pixel diff vs original at 360×172 |
|---|---|---|
| PNG, optimized | 69,509 | RMSE 0.000 — identical |
| WebP lossless | **53,196** | **RMSE 0.000 — identical** |
| WebP q95 | 27,888 | RMSE 4.523, 7.87% of pixels differ >10 |
| WebP q90 | 24,382 | RMSE 4.719, 8.84% of pixels differ >10 |
| WebP q80 | 19,864 | RMSE 5.407, 12.63% of pixels differ >10 |

The lossless WebP was picked: smallest file at **zero** pixel difference
(RMSE 0.000, max channel difference 0 — mathematically identical pixels after
the same resize). No visual compromise was needed to hit the size target.

### Visual verification

Both files were rendered at the 180px display width and compared side by side
(top: original, bottom: WebP q90 — the lossy variant, shown because it is the
worst case; the shipped lossless variant is pixel-identical by construction).
The crystal shield, pink neon arrow, chrome "CREDIT ENFORCEMENT" letters and
"by SCORE LOGIC PRO LLC" line render identically. The earlier alarming
180px-resize RMSE (~35–45) was a resampling-path artifact (1012→180 vs
360→180 in one step), not a compression difference — comparing both at the
same 360×172 resolution isolates compression, and there the lossless variant
is exact.

### Code change

`lib/marketing/components.tsx` — header (`MarketingHeader`, keeps `priority`)
and footer (`MarketingFooter`, no priority, below the fold) now use
`/brand-logo-header.webp`. The full-resolution original is untouched and the
audit page (`app/audit/page.tsx:227`, 506×242 display) still uses
`/brand-logo.png`: the 360px variant upscaled to 506px would soften, so it was
not switched there.

### Tests

`tests/marketing.test.ts` — new `describe("Marketing header — optimized logo")`
(3 tests): header/footer reference the optimized file and never the original;
the WebP file is valid (RIFF/WEBP), under 100KB, and 360×172 (dimensions parsed
from the VP8L chunk); the original still exists and the audit page still uses
it.

- Full suite: **1012/1012 pass** (48 files; baseline 1009 + 3 new)
- `npx tsc --noEmit`: clean
- `npm run build`: clean
- Secret scan of the diff: clean

## Binary delivery — NOT delivered to GitHub (no working path exists)

The snapshot push tool (`/opt/hatch/bin/github push-files`) is text-only and
always excludes `public/brand-logo.png`; it cannot carry the new binary either.
I investigated the only other write paths and **proved by canary test that
none of them preserves binary**:

- `create_or_update_file` (MCP, via `github call-tool`), Method A — content
  passed as a base64 string: the server stored the base64 **text verbatim**
  (344 bytes stored for 256 bytes of input). Read-back returned the base64
  string, not the binary.
- `create_or_update_file`, Method B — content passed as the raw bytes
  (latin-1 string): the server UTF-8-encoded the string, so bytes 0x00–0x7F
  survived and bytes 0x80–0xFF were expanded to two-byte sequences. 256 bytes
  in → **384 bytes stored**; read-back blob confirmed the expansion
  (0x80 stored as 0xC2 0x80, etc.).
- `push_files` (MCP) takes the same string `content` per file — the identical
  limitation applies; no `create_blob` / git-data tool exists in the MCP set
  (49 tools checked). No git remote exists in the local repo, so no direct
  `git push` is possible from here.

The canary file (`.logo-delivery-canary.bin`) was created, read back, and
**deleted again** — it does not remain in the repo. Its commits are on `main`:

- `cd6b73b2` canary A (create), `073fd766` canary B (update),
  `3443eff7` canary delete. Net effect on the tree: none.

**⚠️ The remote `main` head has moved: it is now `3443eff7782a747c99f4ddf1e2a7a80def0d981e`,
not the last snapshot `7dac82ec`. The next snapshot push must check remote head
against `3443eff7` first.**

### The binary is local only

`public/brand-logo-header.webp` (53,196 bytes) exists in the local working
tree and is deliberately **left uncommitted** — the snapshot push builds its
paths file from tracked files, and a tracked binary would be a trap for the
text-only push. The text changes in this commit reference it, so:

**DO NOT push the text changes live until the binary is on GitHub** — the
header would 404 on `/brand-logo-header.webp` until then.

### Exact steps to put the binary in place (manual, ~2 minutes)

1. Open https://github.com/scorelogicpro/muse-ai-credit-enforcement-os/tree/main/public
   in a browser (signed in as scorelogicpro).
2. **Add file → Upload files**, select the local file
   `~/workspace/muse-ai-credit-enforcement-os/public/brand-logo-header.webp`.
3. Commit directly to `main` with message
   `Add optimized header logo (public/brand-logo-header.webp)`.
4. Verify: open
   `https://github.com/scorelogicpro/muse-ai-credit-enforcement-os/blob/main/public/brand-logo-header.webp`
   — it must show a 360×172 WebP image (~53 KB), not text.
   (Alternative: `git clone` the repo elsewhere with a GitHub token and
   `git add public/brand-logo-header.webp && git commit && git push` —
   same file, same path, same branch.)
5. Only then push the snapshot containing this commit; the header will serve
   the 53KB file on the next Render deploy.

## Residuals

- The audit page still serves the 499KB original at 506×242. A 506-wide
  optimized variant (e.g. 1012×483 lossless WebP, or a ~600px variant) would
  cut that too, but the audit page is not on first paint and the task scoped
  the change to the header — left for a follow-up if wanted.
- The original logo reached GitHub as commit `4903cb9c` ("Add brand logo
  (public/brand-logo.png)"); the mechanism used then is not recorded in the
  repo, and the two MCP write paths tested here both corrupt binary, so the
  web-UI upload above is the verified route.
