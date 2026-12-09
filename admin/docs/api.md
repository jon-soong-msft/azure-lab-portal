# Lab backoffice API

All endpoints return JSON unless stated. Types are defined in `server/src/domain/types.ts`.

**Authentication.** When `authMode` is `entra` (see `/config.json`), every `/api/*` call except `/api/version`
needs `Authorization: Bearer <token>` for the scope in `apiScope`. The token must carry the
`Lab.Instructor` app role. In `dev` mode no token is required.

**Errors** use the HTTP status code and the body `{ "error": "message", "details"?: any }`.
`400` invalid input, `401` not signed in, `403` missing the Instructor role, `404` not found,
`409` action not allowed in the current state, `502` Azure or Microsoft Graph failure.

## Public

| Method | Path | Response |
|---|---|---|
| GET | `/config.json` | `PublicConfig` |
| GET | `/api/version` | `{ version }` |
| GET | `/healthz` | `{ ok: true }` |

## Instructor

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/me` | | `Me` |
| GET | `/api/platform` | | `PlatformInfo` (region, portal URL, Entra automation status and lab account pool) |

### Lab templates

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/templates` | | `TemplateVersion[]`, latest version of every non-archived template |
| POST | `/api/templates` | `{ templateId, content: TemplateContent }` | `201 TemplateVersion` (version 1). `templateId` is a slug: `^[a-z0-9][a-z0-9-]{2,40}$`. `409` if it exists |
| GET | `/api/templates/:templateId` | | `{ latest: TemplateVersion, versions: { version, createdAt, createdBy }[] }` |
| GET | `/api/templates/:templateId/versions/:version` | | `TemplateVersion` |
| POST | `/api/templates/:templateId/versions` | `{ content: TemplateContent }` | `201 TemplateVersion` (next version; becomes latest) |
| POST | `/api/templates/:templateId/archive` | | `204` |

Validation rules for `TemplateContent`: title 3–120 chars; `durationMinutes` 30–2880;
`tapLifetimeMinutes` 60–480; `environment.os` `linux|win11|server`; `vmSize` like `Standard_D2as_v7`;
up to 10 model deployments with `deploymentName` matching `^[a-zA-Z0-9._-]{2,64}$`, `capacity` 1–1000 and
`kind` `chat|embedding`; check IDs match `^[a-z0-9][a-z0-9-]{1,40}$`.

### Planning

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/api/preflight` | `{ templateId, templateVersion?, seatCount, vmSize? }` | `PreflightResult` (VM size availability with fallback, vCPU quota, model TPM quota, Foundry resource limit, subnet space, lab account pool) |
| POST | `/api/estimate` | `{ templateId, templateVersion?, seatCount, hours, vmSize? }` | `CostEstimate` (retail prices; excludes negotiated discounts and taxes) |

### Labs

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/labs` | | `(Lab & { seatsReady: number })[]`, newest first, without deleted labs unless `?includeDeleted=true` |
| POST | `/api/labs` | `CreateLabRequest` | `201 LabDetail`. Seats and activation codes are created immediately; provisioning runs as a job |
| GET | `/api/labs/:id` | | `LabDetail` (seats with activity, recent jobs and events, allowed actions, portal URL) |
| PATCH | `/api/labs/:id` | `{ name?, schedule? }` | `Lab` |
| POST | `/api/labs/:id/actions/:action` | `{ count? }` for `addSeats` | `202 Job`. `action` is a `LabAction`; `409` if not allowed in the current state |
| GET | `/api/labs/:id/roster.csv` | | `text/csv`: seat, label, activation code, invite link, lab account |
| GET | `/api/labs/:id/costs` | `?refresh=true` re-queries Cost Management | `LabCostSummary` |

Lab actions and the states that allow them:

| Action | Allowed from | Effect |
|---|---|---|
| `provision` | `draft`, `failed` | Creates the lab resources; ends in `ready` (VMs deallocated) or `warm` |
| `warmup` | `ready`, `closed` | Starts VMs, waits for RDP, issues TAPs → `warm` |
| `open` | `ready`, `closed`, `warm` | Warms up if needed → `open` (activation codes accepted) |
| `close` | `warm`, `open` | Rejects codes, ends sessions, revokes Entra sessions, deletes TAPs, deallocates VMs → `closed` |
| `reset` | `ready`, `warm`, `open`, `closed` | Resets every seat (new VM, new code, new TAP) |
| `addSeats` | `ready`, `warm`, `open`, `closed` | Adds `count` seats |
| `delete` | any state except `deleting`, `deleted` | Removes Azure resources and lab accounts → `deleted` |

### Seats

| Method | Path | Body | Response |
|---|---|---|---|
| PATCH | `/api/labs/:id/seats/:seatId` | `{ label }` | `Seat` |
| POST | `/api/labs/:id/seats/:seatId/actions/:action` | | `rotateCode`, `reissueTap`, `restartVm`, `startVm`, `stopVm` → `200 Seat`; `reset` → `202 Job` |
| GET | `/api/labs/:id/seats/:seatId/tap` | | `{ tap, expiresAt }` (audited reveal) |

### Costs

| Method | Path | Response |
|---|---|---|
| GET | `/api/costs` | `{ currency, labs: { labId, name, state, estimateToDate, actualTotal?, asOf? }[], platform: { estimatePerDay, actualMonthToDate?, asOf? } }` |

## Invite links

The attendee invite link is `<portalUrl>/#code=<activationCode>`. The code is in the URL fragment, so
it is never sent to a server or logged; the portal fills it in and signs the attendee in.
