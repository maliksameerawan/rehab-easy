# Rehab Easy — Media, Phase 1 contract

Status: **contract only — media upload does NOT work end-to-end yet.**
Written 2026-12-07 (agent 6A, media Phase 1). Read-only reference for the
frontend rebuild. Do not treat anything in this file as a working upload
path until the gap in §2 is closed and proven with a real upload.

Sources (all verified 2026-12-07 in this pack, nothing invented):

- `src/index.js` — `addmedia` (line ~837), `requestmediaupload` (line ~874),
  `deletemedia` (line ~890), `fullPatientRecord` (line ~582), `setmyphoto`
  (line ~546). No `getmedia` / `listmedia` / upload action exists.
- `migrations/0001_init.sql` — `media` table (line ~123).
- `DESIGN.md` §3 (media decision) and §5 (API contract).
- `wrangler.toml` — Phase-2 vars (`S3_BUCKET`, `S3_REGION`, empty).

---

## 0. The one-paragraph summary

Photos and videos **cannot live in D1** (2 MB max row size; one photo alone
can exceed it). R2 is **out** — it needs a card on file even for $0 use,
and Zack's rule is no card, no purchases. Phase 1 decision (DESIGN.md §3):
**media bytes stay in the existing blob storage; D1 holds metadata +
URL only; the Worker never receives media bytes.** The `media` table stores
`file_name, mime_type, size_bytes, storage_url, storage_key, sha256` plus
the target (`target_kind`, `section_kind`, `week_id`) and `media_type`.

Upload limits were **removed 2026-12-07**: no count limit, no 5 MB / 15 MB
size limit, no limit text in the UI. The server enforces none of them
(`src/index.js`, `addmedia` comment: "No count or file-size limits are
enforced (removed 2026-12-07): any number of pictures/videos per
section/week, any size."; same in `migrations/0001_init.sql` lines 120–122
and the file header, lines 22–25).

---

## 1. Upload sequence (as documented — read §2 first)

The intended Phase 1 sequence, as the pack describes it (DESIGN.md §5;
`src/index.js` `addmedia` comment, lines 860–861):

```
1. Doctor picks a file in the frontend (camera or gallery).
2. Client uploads the BYTES to the blob store FIRST.
3. Blob store returns a URL (and, if available, a storage key).
4. Client computes sha256 of the file bytes (client-side) and notes
   sizeBytes, fileName, mimeType.
5. Client calls POST /api/addmedia with the metadata + storageUrl.
6. Worker inserts one row in the `media` table. It never sees the bytes.
7. Media is listed later through getpatientrecord / getmyrecord (§4),
   which return the stored rows; the frontend renders storage_url.
```

**Step 2 is the gap.** There is no browser-uploadable blob endpoint in
this pack. See §2 — do not build step 2 against an endpoint that does
not exist.

---

## 2. THE GAP — there is no upload endpoint in this pack (honest)

What exists:

- `addmedia` — accepts **metadata + a URL only**. It requires
  `storageUrl` (or `url`) to be non-empty and fails otherwise
  ("The file could not be uploaded. Please try again."). It never
  accepts, reads, or forwards file bytes.
- `requestmediaupload` — a stub. It checks `env.S3_ENDPOINT`,
  `env.S3_ACCESS_KEY`, `env.S3_SECRET_KEY`, `env.S3_BUCKET`; with
  none configured (the current state — `wrangler.toml` leaves the
  Phase-2 vars empty) it fails honestly with HTTP 400 and
  `errorCode: "media_store_not_configured"`, message "Direct file
  upload is not set up yet. Photos and videos still use the current
  storage." Even if those vars were set, the next line fails with
  HTTP 501: "Direct upload is configured but the presigned-URL signer
  is not enabled in this build." There is **no presigned-URL code**
  in this pack at all.
- `setmyphoto` (line ~546) and the patient-photo update (line ~696)
  follow the same pattern: the client passes a `photoUrl`/`url` it
  already has; the Worker only stores the string.

What does NOT exist anywhere in this pack:

- No endpoint that accepts file bytes (multipart, base64, or raw).
- No endpoint the browser can call to upload to existing blob storage.
  In the live existing app, the upload to blob storage was done by
  the artifact runtime itself (file picker → blob), not by an API
  action the Worker can call. That mechanism is **not exposed** as
  a callable endpoint in this pack, and no URL, key, or credential
  for it exists here. Do not invent one.
- No `getmedia` / `listmedia` action (listing is inside the record
  actions, §4).

### Consequence

**A frontend built on this pack today cannot upload a new photo or
video.** `addmedia` works only if the client already has a blob URL
from somewhere — and in the Cloudflare frontend there is nowhere to
get one. Existing media rows (currently 0) would display fine via
their stored `storage_url`; new uploads are blocked at step 2 of §1.
Do not claim media upload works end-to-end until a real file has
been uploaded through the real frontend and then listed back.

### The two options (neither is built yet)

**(a) Worker accepts base64 media inside the `addmedia` call and
forwards it — NOT viable in Phase 1.** The Worker would receive the
bytes but has nowhere to forward them to: D1 cannot hold them
(2 MB row cap), R2 is out (card), and no Phase-2 store is
configured. Base64 also inflates the payload ~33% and burns the
Workers Free 10 ms CPU / request budget on hashing/encoding. Option
(a) only becomes real once a destination store exists — at which
point option (b) is strictly better, because the bytes then never
pass through the Worker at all. **Do not implement (a) in Phase 1.**

**(b) Direct browser-to-blob upload via a presigned URL — the real
Phase 2 path, does not exist yet.** This is what `requestmediaupload`
is reserved for: the client calls it, the Worker returns a
presigned PUT URL (+ the final public URL + storage key), the
browser PUTs the bytes straight to the store, then the client calls
`addmedia` with the resulting `storageUrl`. Today the stub fails
honestly (`media_store_not_configured`); the signer, the store, and
the credentials are all missing. Building (b) is Phase 2 work (§6).

**Until one of these lands, the frontend must show media upload as
unavailable** (e.g. disable the add-photo/video control with an
honest note), not pretend it works. The metadata path (`addmedia`,
§3) is ready and tested; the byte path is not.

---

## 3. `addmedia` — exact contract

`POST /api/addmedia`, auth required (body `token` or
`Authorization: Bearer <token>`). Doctor role only.

### Request fields (exact names, from `src/index.js` lines 837–872)

| Field | Type | Required | Notes |
|---|---|---|---|
| `patientId` | number | yes | Must belong to the calling doctor, else 404 "Patient not found." |
| `targetKind` | string | yes | `"section"` or `"week"` only, else "Unknown media target." |
| `sectionKind` | string | if `targetKind` = `"section"` | `"documentation"`, `"history"`, or `"assessment"`, else "Unknown section." Ignored/null for weeks. |
| `weekId` | number | if `targetKind` = `"week"` | Must be a week of this patient, else 404 "Week not found." |
| `mediaType` | string | yes | `"image"` or `"video"` only, else "Media must be a picture or a video." |
| `storageUrl` | string | yes | The blob URL from step 2 of §1. Alias `url` also accepted (`b.storageUrl \|\| b.url`). Empty → "The file could not be uploaded. Please try again." |
| `fileName` | string | no | Stored as-is; defaults to `""`. |
| `mimeType` | string | no | Stored as-is; defaults to `""`. No server-side mime check in `addmedia`. |
| `sizeBytes` | number | no | `Number(b.sizeBytes \|\| 0)`. Recorded only, never enforced. |
| `storageKey` | string | no | Stored as-is; defaults to `""`. |
| `sha256` | string | no | Stored as-is; defaults to `""`. The server does **not** verify it against any bytes (it never sees the bytes). |

### Response

- Success: `{ ok: true, mediaId: <new row id>, storageUrl: "<echoed URL>" }`
- Failure: `{ ok: false, error: "<specific English message>" }` with the
  messages quoted above; 403 "Only doctors can add media." for
  non-doctor roles.

### Per-target media

- **Section media:** `targetKind: "section"`, `sectionKind` one of
  `documentation` / `history` / `assessment` — the three record
  sections, in that order (Documentation, History, Assessment Plan).
  `weekId` must be null/absent.
- **Week media:** `targetKind: "week"`, `weekId` = the treatment-week
  row id. `sectionKind` must be null/absent.
- The `media` table enforces this shape with CHECK constraints
  (`target_kind IN ('section','week')`,
  `section_kind IN ('documentation','history','assessment')`,
  `media_type IN ('image','video')`).

### No-limits behaviour — what the server must NOT reject

The server **must not** reject on any of these (removed 2026-12-07;
verified in `addmedia` — there is no count query and no size check
in the function):

- Any number of pictures/videos per section or per week (the old
  5 pics / 3 videos per target caps are gone).
- Any file size (the old 5 MB picture / 15 MB video caps are gone).
- `sizeBytes` of any value, including 0 / absent.
- The UI must show **no limit text** (no "max 5 photos", no "5 MB"
  label) anywhere on the media screens.

What the server still validates (unchanged): role = doctor, patient
belongs to the doctor, target kind/section/week exist, `mediaType`
is image/video, `storageUrl` non-empty.

---

## 4. Listing and deleting media

There is **no standalone list/get media action**. Media is returned
inside the patient-record actions:

- `getpatientrecord` (doctor view) and `getmyrecord` (patient view)
  call `fullPatientRecord` (`src/index.js` line ~582), which runs
  `SELECT * FROM media WHERE patient_id = ? ORDER BY created_at`
  and splits the rows:
  - `weeks[].media` — rows with `target_kind = "week"` and matching
    `week_id`, attached to each week object (which also carries a
    computed `status`: `current` / `upcoming` / `completed` /
    `not_added`).
  - `sectionMedia: { documentation: [...], history: [...],
    assessment: [...] }` — rows with `target_kind = "section"`,
    grouped by `section_kind`.
- Each media row returned is the full D1 row: `id, patient_id,
  target_kind, section_kind, week_id, media_type, file_name,
  mime_type, size_bytes, storage_url, storage_key, sha256,
  created_at`.
- Patient view: same rows, but only for current/upcoming/not-added
  weeks (past/completed weeks are hidden from patients, with their
  media). Doctor name only is shown to patients; media rows carry
  no doctor data.
- Deleting a week also deletes its media
  (`DELETE FROM media WHERE week_id = ?`); deleting a patient deletes
  all their media (`DELETE FROM media WHERE patient_id = ?`).

### `deletemedia` — exact contract

`POST /api/deletemedia`, auth required, doctor role only.

| Field | Type | Required |
|---|---|---|
| `mediaId` | number | yes |

- Success: `{ ok: true }`.
- Failures: 403 "Only doctors can delete media."; 404 "Media not
  found." (also returned when the row exists but belongs to another
  doctor's patient — ownership is checked via
  `loadPatientForDoctor`, so no cross-doctor delete is possible).
- **Important:** `deletemedia` deletes the D1 metadata row only. It
  does **not** delete the bytes from blob storage — there is no
  blob-delete call in the Worker, and the blob URL may remain
  reachable afterwards. Orphaned bytes are a storage-growth item
  (§5), not a data leak (URLs are unguessable; no listing exists).
  A Phase-2 store should add a real delete (see §6).

---

## 5. Storage-growth consequence of removing the limits (honest)

Removing the count/size limits has a real, one-sided consequence:
**there is now no ceiling on how much media a doctor can add.**

- **D1 stays small.** Backups are snapshots of text + media
  *metadata only* (`snapshot.media` carries the `media` rows, never
  bytes — `src/index.js` lines ~1074–1078, ~1178–1182). A metadata
  row is ~200–400 bytes; even 1,000 media items add only a few
  hundred KB to D1 and to each backup snapshot. Snapshots stay
  chunked at ~1 MB per `backup_chunks` row and the last-10 rule is
  unchanged. D1's 500 MB database / 5 GB account limits are not
  threatened by media metadata.
- **Blob storage grows without bound.** Every photo/video uploaded
  adds its full byte size to existing blob storage, forever, with no
  per-doctor quota, no size cap, and no automatic cleanup. Deleted
  media (§4) leaves orphaned bytes behind. A doctor uploading
  phone-camera videos (often 50–200 MB each, now uncapped) can grow
  storage far faster than the old 15 MB / 3-videos-per-week caps
  ever allowed.
- **Who pays / who watches:** the bytes live in **existing blob
  storage** — no card is involved and nothing is bought for Phase 1,
  so there is no per-GB bill to Zack. But the storage is not
  infinite and nobody in this pack monitors it: there is no usage
  meter, no quota, no alert, and no cleanup job in the Worker.
  Whoever operates the existing-app side owns watching total blob usage;
  if it ever becomes a problem, the fix is a Phase-2 store with
  quotas, or re-introducing a soft cap — a product decision for
  Zack, not something this pack can enforce.
- **Integrity note:** `sha256` is recorded but never verified
  server-side (the Worker never sees the bytes). It is useful for
  audit/spot-checks only; a wrong or empty hash is accepted
  silently. Do not present it to users as a guarantee the file is
  intact.

---

## 6. Phase 2 option — what would change

Research (DESIGN.md §3, `migrations/0001_init.sql` lines 23–26)
reported **Neon Object Storage at 5 GB free per project** as the
no-card S3-compatible candidate. **Verify that in Neon's dashboard
before relying on it** — free tiers change, and this pack has not
verified it. No Neon account, bucket, or credential exists yet.

What changes if Phase 2 goes ahead:

1. Create the store + bucket; set the Worker vars
   (`S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`,
   `S3_REGION` — the names `requestmediaupload` already checks).
2. Implement the presigned-URL signer inside `requestmediaupload`
   (today it returns 501 even with vars set). New flow:
   `requestmediaupload` → `{ uploadUrl, storageUrl, storageKey }`
   → browser PUTs bytes direct to the store → client calls
   `addmedia` exactly as in §3 (same fields; `storageUrl` becomes
   the S3 URL, `storageKey` the object key). `addmedia` itself
   needs **no change** — it already stores both.
3. `deletemedia` should then also delete the object from the store
   (today it only deletes the D1 row).
4. Existing Phase-1 rows keep working: their `storage_url` still
   points at existing blob storage; nothing is re-uploaded or migrated
   unless Zack decides to move bytes (a separate migration job).
5. Backups are unaffected — they still carry metadata only.

R2 remains out unless Zack changes the no-card rule.

---

## 7. Discrepancies found while writing this (for the owning agents — do NOT fix by editing here)

1. **DESIGN.md §5 still says limits are enforced server-side**
   ("Limits are enforced server-side (5 pics / 3 videos per target;
   5 MB / 15 MB).") — **stale.** `src/index.js` `addmedia` and
   `migrations/0001_init.sql` both say limits were removed
   2026-12-07 and enforce none. DESIGN.md §5 needs a correction by
   whoever owns DESIGN.md.
2. **`scripts/export-plan.md` §6 still enforces the old limits at
   import** ("`size_bytes` within limits (picture ≤ 5 MB, video ≤
   15 MB)" and "the per-target caps still hold (≤ 5 pictures + ≤ 3
   videos per section/week)", with failing rows skipped). That
   contradicts the no-limits rule and would silently drop valid
   post-2026-12-07 media rows on import. Needs a correction by
   whoever owns the export plan.
3. **`requestmediaupload`'s 501 message assumes a signer can be
   "enabled in this build"** — there is no signer code in the pack
   at all, so the 501 is really "not implemented", not "not
   enabled". Cosmetic; fix when Phase 2 is built.
4. `wrangler.toml` defines `S3_BUCKET` and `S3_REGION` (empty) but
   the code also checks `S3_ENDPOINT`, `S3_ACCESS_KEY`,
   `S3_SECRET_KEY` — those three have no entry in `wrangler.toml`
   yet. Add them (empty) when Phase 2 starts, so the config surface
   is complete.

---

## 8. Checklist for the frontend builder (when the gap closes)

- [ ] Upload step 2 (§1) has a real, proven endpoint — do not wire
      the picker to `addmedia` alone.
- [ ] `addmedia` called with the exact field names in §3
      (`patientId`, `targetKind`, `sectionKind` / `weekId`,
      `mediaType`, `storageUrl`, `fileName`, `mimeType`,
      `sizeBytes`, `storageKey`, `sha256`).
- [ ] `sha256` computed client-side over the exact bytes uploaded.
- [ ] No limit text in the UI; no client-side count/size rejection.
- [ ] Media rendered from `weeks[].media` and `sectionMedia.*`
      returned by the record actions (§4); no separate list call.
- [ ] Delete uses `deletemedia` with `mediaId`; UI notes the file
      itself may remain in storage (Phase 1).
- [ ] Upload control disabled/honest until §2's gap is closed and
      a real upload has been proven end-to-end.
