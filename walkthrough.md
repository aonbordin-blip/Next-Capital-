# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 11

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Vulnerable PDF Viewer Dependency & Remote Worker | `package.json`, `src/components/PdfCanvasViewer.tsx` | 20 | Used `pdfjs-dist@3.11.174` with a known script execution risk and loaded the PDF worker from an external CDN without cleaning up document/worker tasks on unmount. | High | Fixed | Upgraded `pdfjs-dist` to `6.5.438`, bundled the local worker asset via Vite, and added worker/render-task cleanup (`cleanup()` & `loadingTask.destroy()`) on unmount or file switch. |
| Unvalidated PDF Data URLs & Unsafe Download Fallbacks | `src/utils/approvalDocsStorage.ts`, `src/components/PdfCanvasViewer.tsx` | 20, 439 | Uploaded or imported PDF Data URLs were stored and linked directly in `href` / `window.open` fallbacks without checking MIME headers or PDF file signatures (`%PDF-`). | High | Fixed | Added `sanitizePdfDataUrl` and `sanitizePdfFilename` checks on upload, import, read, preview, external open, and download; replaced raw `<a href={dataUrl}>` fallback with a validated Blob download button. |
| Host Header Spoofing & Public Document Cache Exposure | `server/lineOa.ts` | 274, 2517 | `resolvePublicHttpsOrigin` trusted unvalidated forwarded host headers (including IP literals and arbitrary domains), and served temporary customer document images with a 14-day public cache header. | Medium | Fixed | Added `PUBLIC_BASE_URL` / `ALLOWED_PUBLIC_HOSTS` support, rejected private/loopback/IP-literal hosts, lowered temporary image TTL to 24 hours, switched headers to `private, no-store, max-age=0`, and immediately deleted uploaded files if LINE push fails. |
| Missing Image Content Verification & Rate Limits | `server.ts` | 63, 124, 635 | Vision scanning endpoints forwarded base64 payloads without verifying actual image file signatures or limiting burst request rates. | Medium | Fixed | Added `parseValidatedScanImage` to validate base64 syntax and binary magic bytes (JPEG, PNG, WEBP, HEIC/HEIF), added per-IP sliding-window rate limiters across scan and LINE routes, and added HTTP security headers (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`). |
| Unverified Redirects in Map Links | `src/utils/savedCasesStorage.ts` | 817, 838 | `getGoogleMapsNavigationUrl` extracted any pasted `http://` or `https://` URL directly instead of checking whether the link points to a recognized maps domain. | Medium | Fixed | Added `isAllowedMapsHost` using strict `URL` parsing; unrecognized external links are converted into a safe Google Maps search query rather than opened directly. |
| Unsanitized Phone URI & Spreadsheet Formula Cells | `src/components/SavedCasesModal.tsx`, `src/utils/excelExport.ts` | 3478, 85 | `tel:` links interpolated raw phone strings and Excel cell exports wrote untrusted text starting with `=`, `+`, `-`, or `@` verbatim. | Low | Fixed | Sanitized `tel:` link values to allowed dial characters only and added `sanitizeSpreadsheetCell` to prefix formula-trigger characters safely during workbook generation. |
| Installment Payment Import Truncation (Bug) | `src/utils/savedCasesStorage.ts` | 1045 | JSON backup import stopped reading `installmentPayments` after 12 entries, silently dropping installment records 13–120. | Medium | Fixed | Raised the import limit to 120 installments with valid term index bounds (`1..120`) to match contract terms and Cloud Sync rules. |
| Leftover PDFs & Missing UI Refresh on Clear All (Bug) | `src/utils/savedCasesStorage.ts`, `src/utils/approvalDocsStorage.ts` | 872, 272 | Clearing all saved cases removed `localStorage` records without clearing locally stored IndexedDB PDFs or notifying listeners. | Low | Fixed | Added `clearAllApprovalDocs` to wipe IndexedDB and memory caches and emitted `ncap-cases-synced` after clearing. |
| Destructive Recovery Reload Button (Bug) | `src/main.tsx` | 26 | The fatal boot fallback button ran `localStorage.clear()` and `sessionStorage.clear()`, risking permanent loss of unsynced local customer cases. | Medium | Fixed | Replaced `localStorage.clear()` with non-destructive CacheStorage cleanup and page reload so saved customer cases remain intact. |
| Realtime Database Validation Bounds & Error Log Hygiene | `database.rules.json`, `src/firebase.ts` | 10, 83 | Realtime Database rules lacked upper bounds on `vehiclePrice`, `term`, `proposalKey`, and optional PII lengths, and Firebase error logs included full email addresses and internal database hostnames. | Medium | Fixed | Added strict type/range/pattern checks in `database.rules.json` matching Firestore rules and omitted raw user emails and internal hostnames from error logs and user-facing messages. |
| Internal Error Hint Leakage | `server.ts`, `server/lineOa.ts` | 730, 2143 | Server error responses referenced internal environment variable names and raw upstream API details. | Low | Fixed | Logged technical upstream diagnostics on the server only and returned clean, generic Thai error messages to clients. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server.ts`, `server/lineOa.ts` | `GEMINI_API_KEY`, `LINE_CHANNEL_ACCESS_TOKEN`, and `LINE_CHANNEL_SECRET` are read strictly from server `process.env` and never bundled or returned to the browser. |
| LINE Webhook & Admin Access | `server/lineOa.ts` | Webhook events verify raw request bodies with HMAC-SHA256 (`crypto.timingSafeEqual`), and LINE admin API routes verify Google Firebase ID tokens (`RS256`, `email_verified == true`) restricted to `aon.bordin@gmail.com` or `LINE_ALLOWED_ADMIN_EMAILS`. |
| Cloud Data Isolation | `firestore.rules`, `database.rules.json` | Customer cases are scoped strictly under verified owner UID / email-mapped user paths; unauthenticated and cross-user reads or writes are denied by default. |
| Document Storage Confinement | `server/lineOa.ts` | Disk operations use `path.resolve` confined inside `.data/` and `.data/line-docs/` with strict hex filename patterns and `path.sep` boundary checks. |
| Sensitive PII Separation | `src/utils/cloudSync.ts`, `server/lineOa.ts` | National ID numbers, addresses, birthdates, and cropped ID photos stay in customer case records and are excluded from quotation cards and LINE OA notification payloads. |
| Preview Compatibility | `server.ts` | Avoids `X-Frame-Options` restrictions so embedded preview environments continue loading normally while still enforcing `nosniff`, `Referrer-Policy`, and `Permissions-Policy`. |

---

## PoC Verification

### 1. Forged Non-PDF Data URL Blocked Before Preview or Storage
#### Summary
| Field | Value |
|---|---|
| Issue Type | Malicious Data URI / File Spoofing |
| Impact | High |
| Affected File | `src/utils/approvalDocsStorage.ts:20`, `src/components/PdfCanvasViewer.tsx:23` |
| Test Scenario | Importing or opening a backup JSON containing `approvalDoc.dataUrl = "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=="` |

#### How It Was Fixed
Added `sanitizePdfDataUrl` requiring `data:application/pdf;base64,...`, valid base64 characters, and decoded magic bytes beginning with `%PDF-`, and removed raw `<a href={dataUrl}>` and `window.open(dataUrl)` fallbacks.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Backup import reaches `normalizeImportedRecord` (`src/utils/savedCasesStorage.ts:1022`) or viewer mounts (`src/components/PdfCanvasViewer.tsx:86`) | Calls `sanitizePdfDataUrl(raw)` |
| 2 | `sanitizePdfDataUrl` (`src/utils/approvalDocsStorage.ts:20-45`) checks MIME prefix and decodes header bytes | Fails regex/magic-byte check (`%PDF-` missing) and returns `undefined` |
| 3 | Import drops invalid `dataUrl`; viewer throws `'ไฟล์เอกสารไม่ใช่ PDF ที่ถูกต้อง'` and hides download button (`src/components/PdfCanvasViewer.tsx:439`) | **Handled Safely** |

#### Conclusion
**Fix Verified** - Non-PDF Data URLs cannot be saved into IndexedDB, rendered, opened externally, or downloaded via fallback links.

---

### 2. Spoofed Host Header / Private IP Rejected on LINE Document Asset Delivery
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unvalidated Host Header / Origin Forgery |
| Impact | Medium |
| Affected File | `server/lineOa.ts:274` |
| Test Scenario | `POST /api/line/send-document` with forged `X-Forwarded-Host: 169.254.169.254` or `evil.local` |

#### How It Was Fixed
`resolvePublicHttpsOrigin` prioritizes configured `PUBLIC_BASE_URL`, checks optional `ALLOWED_PUBLIC_HOSTS`, strips comma-separated lists, and blocks loopback, `.local`, `.internal`, and bare IP literals via `isBlockedHostOrIp`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Authenticated admin hits `POST /api/line/send-document` (`server/lineOa.ts:2530`) with forged `X-Forwarded-Host: 169.254.169.254` | Reaches `resolvePublicHttpsOrigin(req)` (`server/lineOa.ts:2620`) |
| 2 | `isBlockedHostOrIp('169.254.169.254')` (`server/lineOa.ts:253-271`) matches IPv4 literal pattern | Returns `true` -> `resolvePublicHttpsOrigin` returns `null` |
| 3 | Handler aborts before writing files to disk and returns HTTP 400 (`server/lineOa.ts:2621`) | **Handled Safely** |

#### Conclusion
**Fix Verified** - Spoofed internal IPs and non-FQDN host headers cannot be used to construct LINE image URLs.

---

### 3. Non-Image Payload Rejected Before Reaching AI Vision API
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unvalidated File Upload / Resource Exhaustion |
| Impact | Medium |
| Affected File | `server.ts:63`, `server.ts:124` |
| Test Scenario | `POST /api/scan-id-card` with `{ "imageBase64": "data:image/jpeg;base64,PGh0bWw+dGVzdDwvaHRtbD4..." }` (>100 bytes of HTML) or >40 requests in 10 minutes |

#### How It Was Fixed
Added sliding-window rate limiting (`scanRateLimiter`) and `parseValidatedScanImage`, which validates base64 characters, decodes binary bytes, and matches real JPEG/PNG/WEBP/HEIC signatures.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `POST /api/scan-id-card` (`server.ts:641`) | `scanRateLimiter` checks sliding 10-minute window (`server.ts:124`) |
| 2 | Payload passes to `parseValidatedScanImage` (`server.ts:657`) | `detectImageMimeFromBytes(buf)` (`server.ts:19-61`) inspects leading binary bytes |
| 3 | Bytes start with `<html` rather than JPEG/PNG/WEBP/HEIC header | Returns HTTP 400 before invoking Gemini API |

#### Conclusion
**Fix Verified** - Forged MIME headers and non-image payloads are rejected on the server before reaching upstream AI services, and burst requests are throttled cleanly.

---

### 4. Untrusted Map URL Converted Into Safe Search Link
#### Summary
| Field | Value |
|---|---|
| Issue Type | Open Redirect / Unverified External URL |
| Impact | Medium |
| Affected File | `src/utils/savedCasesStorage.ts:817` |
| Test Scenario | Imported case contains `googleMapsLocation: "https://phishing.example.com/login"` |

#### How It Was Fixed
Updated `getGoogleMapsNavigationUrl` to parse URLs and allow direct links only for recognized Google Maps / Apple Maps hostnames (`isAllowedMapsHost`); any other text or link is encoded into a Google Maps search query.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Case details / Excel export calls `getGoogleMapsNavigationUrl("https://phishing.example.com/login")` | Regex extracts URL candidate (`src/utils/savedCasesStorage.ts:845`) |
| 2 | `isAllowedMapsHost(parsed)` (`src/utils/savedCasesStorage.ts:817`) evaluates hostname `phishing.example.com` | Returns `false` |
| 3 | Falls through to line 869 returning `https://www.google.com/maps/search/?api=1&query=https%3A%2F%2F...` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Pasted third-party non-maps URLs cannot redirect users away to untrusted external sites.

---

### 5. Installment History Preserved Beyond 12 Months on JSON Import
#### Summary
| Field | Value |
|---|---|
| Issue Type | Data Truncation Bug |
| Impact | Medium |
| Affected File | `src/utils/savedCasesStorage.ts:1045` |
| Test Scenario | Importing a `.json` backup containing a 36-month contract with `installmentPayments` entries `1..24` marked `'paid'` |

#### How It Was Fixed
Updated `normalizeImportedRecord` to allow up to 120 validated installment entries (`idx >= 1 && idx <= 120`) instead of breaking at `count >= 12`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | JSON backup enters `normalizeImportedRecord` (`src/utils/savedCasesStorage.ts:1042`) | Loops over `Object.entries(raw.installmentPayments)` |
| 2 | Entries `1..24` pass integer bounds check `idx >= 1 && idx <= 120` with `count < 120` (`src/utils/savedCasesStorage.ts:1045-1047`) | All 24 entries retained |
| 3 | Restored case preserves complete payment tracking schedule | **Handled Safely** |

#### Conclusion
**Fix Verified** - Long-term installment payment histories (up to 120 terms) import completely without silent data loss.
