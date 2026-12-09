# Architecture

This document describes how the Azure Lab Portal works: the shared platform, the per-lab environments, identity and access, data, the lab lifecycle and its job engine, the attendee flows, networking, security, cost and scaling. For setup and day-to-day use, see the [README](../README.md); for the backoffice REST API, see [admin/docs/api.md](../admin/docs/api.md).

![Architecture overview](media/architecture.png)

## Contents

- [Goals](#goals)
- [System context](#system-context)
- [Shared platform](#shared-platform)
- [Per-lab environment](#per-lab-environment)
- [Identity and access](#identity-and-access)
- [Data model](#data-model)
- [Lab lifecycle](#lab-lifecycle)
- [Job engine, scheduler and reconciler](#job-engine-scheduler-and-reconciler)
- [Attendee flows](#attendee-flows)
- [Network](#network)
- [Security model](#security-model)
- [Cost model](#cost-model)
- [Scale and limits](#scale-and-limits)
- [Deployment and operations](#deployment-and-operations)
- [Single-lab mode](#single-lab-mode)
- [Design decisions](#design-decisions)
- [Code map](#code-map)

## Goals

- **Nothing to install for attendees.** A browser and an activation code are enough: the lab desktop is streamed into the page next to the instructions.
- **Isolation per attendee.** Every seat has its own VM, Entra lab account and Foundry project, with least-privilege RBAC and no network path between VMs.
- **Instructor self-service.** Instructors create, schedule, open, close, reset and delete labs from a web backoffice without touching the Azure portal, and see costs as they go.
- **Secrets never reach the browser.** VM passwords and Temporary Access Passes live in Key Vault; the portal hands the browser a short-lived, single-use, encrypted console token instead.
- **Cheap when idle.** VMs run only while a lab is warm or open; deleting a lab removes everything it created.
- **Safe automation.** Every lifecycle operation is a resumable job of idempotent steps, so a restart or redeploy of the backoffice never leaves a lab half-built.

## System context

```mermaid
flowchart LR
    instructor(["Instructor<br/>(Lab.Instructor role)"])
    attendee(["Attendee<br/>(activation code)"])

    subgraph platform["Shared platform · rg-&lt;prefix&gt;-platform"]
        backoffice["Lab Backoffice<br/>Container App<br/>React SPA · API · job worker"]
        portal["Student portal<br/>Container App<br/>portal + guacd sidecar"]
        cosmos[("Cosmos DB<br/>templates · labs · seats<br/>jobs · events · activity")]
        kv[("Key Vault<br/>VM passwords · TAPs<br/>private endpoint only")]
    end

    subgraph lab["Per lab · rg-lab-&lt;id&gt;"]
        vms["Desktop VMs<br/>one per seat<br/>no public IP"]
        foundry["Foundry resource<br/>shared model deployments<br/>one project per seat"]
    end

    entra["Microsoft Entra ID<br/>Microsoft Graph"]
    arm["Azure Resource Manager"]
    billing["Retail Prices API<br/>Azure Monitor<br/>Cost Management"]

    instructor -- "HTTPS + Entra sign-in" --> backoffice
    attendee -- "HTTPS + WebSocket" --> portal
    backoffice --> cosmos
    backoffice --> kv
    backoffice -- "deploy, start, stop, delete" --> arm
    backoffice -- "lab accounts, TAPs, session revocation" --> entra
    backoffice --> billing
    arm --> lab
    portal --> cosmos
    portal --> kv
    portal -- "RDP 3389 via guacd" --> vms
    portal -- "Check my work (Agents API)" --> foundry
    portal -- "restart / start own VM" --> arm
    vms -. "attendee signs in with lab account + TAP" .-> entra
    vms -. "builds agents in own project" .-> foundry
```

There are two web applications and one environment per lab:

| Component | Who uses it | What it does |
|---|---|---|
| **Lab Backoffice** (`admin/`) | Instructors | Lab templates, lab creation with pre-flight checks and cost estimates, lifecycle (provision, warm up, open, close, reset, add seats, delete), seats (activation codes, invite links, TAPs, VM actions), schedules, activity and costs. Runs the job worker, scheduler and reconciler in-process. |
| **Student portal** (`app/`) | Attendees | Activation-code sign-in, the lab desktop in the browser (Apache Guacamole), Markdown instructions with **Type** and **Check my work** buttons, self-service VM restart/start, and attendee activity for the instructor. |
| **Lab environment** (`infra/lab/`) | Both | One resource group per lab: a desktop VM per seat, a Foundry resource with shared model deployments and a project per seat, and the RBAC that ties them to the seat's lab account. Its subnet lives in the platform VNet. |

## Shared platform

Deployed once per subscription by `scripts/deploy-platform.sh` from `infra/platform/` (subscription scope).

```mermaid
flowchart TB
    internet(("Internet"))

    subgraph rg["rg-&lt;prefix&gt;-platform"]
        subgraph vnet["vnet-&lt;prefix&gt; · 10.20.0.0/16"]
            subgraph apps["snet-apps · 10.20.0.0/23 · delegated to Container Apps"]
                subgraph cae["Container Apps environment (workload profiles, external ingress)"]
                    portalApp["ca-&lt;prefix&gt;-portal<br/>portal 0.5 vCPU / 1 GiB<br/>guacd 1.5 vCPU / 3 GiB<br/>1–3 replicas · sticky sessions"]
                    adminApp["ca-&lt;prefix&gt;-admin<br/>0.5 vCPU / 1 GiB<br/>1 replica (in-process worker)"]
                end
            end
            subgraph pe["snet-pe · 10.20.2.0/24"]
                kvpe["Key Vault private endpoint"]
            end
            subgraph pool["Lab subnet pool · 10.20.16.0/20"]
                labsn["snet-lab-&lt;id&gt; · one /24 per lab<br/>NSG: RDP only from snet-apps"]
            end
        end
        nat["NAT gateway + static public IP<br/>outbound for lab VMs"]
        acr["Container Registry (Basic)<br/>lab-portal · lab-admin images"]
        cosmos[("Cosmos DB (serverless)<br/>Entra auth only")]
        kv[("Key Vault (RBAC)<br/>public access disabled")]
        dns["privatelink.vaultcore.azure.net"]
        logs["Log Analytics"]
        idp["id-&lt;prefix&gt;-portal<br/>managed identity"]
        ida["id-&lt;prefix&gt;-admin<br/>managed identity"]
    end

    internet --> portalApp
    internet --> adminApp
    labsn --> nat
    kvpe --- kv
    dns --- kvpe
    cae --> logs
    portalApp -. uses .-> idp
    adminApp -. uses .-> ida
    acr -. AcrPull .-> idp
    acr -. AcrPull .-> ida
```

| Resource | Purpose |
|---|---|
| Virtual network | `snet-apps` hosts the Container Apps environment; `snet-pe` holds the Key Vault private endpoint; each lab adds a `/24` from the lab subnet pool. The VNet is created only on the first deployment, so redeploys never remove lab subnets. |
| NAT gateway | Outbound internet for lab VMs (package mirrors, Foundry portal, sign-in). Lab subnets set `defaultOutboundAccess: false`. |
| Container Apps environment | Consumption workload profile, VNet-integrated, logs to Log Analytics. |
| Student portal app | Two containers sharing `localhost`: the Node.js portal (port 8080) and the `guacamole/guacd` sidecar (port 4822) that speaks RDP to the VMs. Scales 1–3 replicas on concurrent requests. Ingress affinity is sticky because console tokens are tracked per replica. |
| Backoffice app | The React SPA, the REST API and the job worker in one container. One replica, because the worker, scheduler and reconciler run in-process (they also hold a lease, so a second replica would stay idle). Optional IP allow-list (`ADMIN_IP_RANGES`). |
| Container Registry | Images built with `az acr build` by the deploy script; pulled by the apps' managed identities. |
| Cosmos DB | Serverless SQL API, local (key) auth disabled. Database `labs` with the containers listed in [Data model](#data-model). |
| Key Vault | RBAC authorization, public network access disabled; reachable only through the private endpoint (resolved by the private DNS zone linked to the VNet). Holds per-seat VM passwords and TAPs. |
| Managed identities | One for each app; see [Identity and access](#identity-and-access). |
| Lab VM Operator role | Custom role with only `virtualMachines/read`, `instanceView/read`, `start/action` and `restart/action`. Each lab assigns it to the portal identity on its resource group. |

## Per-lab environment

Each lab is one ARM deployment of `infra/lab/lab.bicep` (compiled into `admin/server/assets/lab.json`) into `rg-lab-<labId>`, started by the backoffice.

```mermaid
flowchart TB
    subgraph platformRg["rg-&lt;prefix&gt;-platform"]
        subnet["snet-lab-&lt;id&gt; · /24<br/>NSG nsg-lab-&lt;id&gt;<br/>NAT gateway · no default outbound"]
    end
    subgraph labRg["rg-lab-&lt;id&gt; (tags: labId, labName, platform)"]
        vm1["vm-&lt;id&gt;-s01<br/>Ubuntu 24.04 · XFCE · Chrome · xrdp<br/>static IP .11 · Trusted Launch"]
        vm2["vm-&lt;id&gt;-s02 · .12"]
        vmn["vm-&lt;id&gt;-sNN · .10+N"]
        shut["Daily auto-shutdown<br/>(backstop)"]
        subgraph aif["Foundry resource aif-&lt;id&gt;-&lt;hash&gt; (AIServices, Entra auth only)"]
            dep1["deployment gpt-5.1<br/>GlobalStandard · 50K TPM"]
            dep2["deployment text-embedding-3-large"]
            p1["project proj-s01"]
            p2["project proj-s02"]
            pn["project proj-sNN"]
        end
    end
    subnet --- vm1 & vm2 & vmn
    shut -.- vm1
    p1 & p2 & pn -. "use shared deployments" .-> dep1
```

| Piece | Details |
|---|---|
| Subnet and NSG | Created in the platform resource group (the subnet belongs to the shared VNet). Inbound: allow TCP 3389 from `snet-apps`, deny all other VNet traffic, so VMs can't reach each other. |
| Desktop VMs | One per seat, `vm-<labId>-sNN` with a static private IP (`.10 + seat number`), Trusted Launch, Standard SSD OS disk, boot diagnostics, no public IP. Linux VMs get XFCE, xrdp, Google Chrome and a *Microsoft Foundry* desktop shortcut from a Custom Script extension (`infra/modules/linux-desktop.sh`, with mirror retries). Windows 11 and Windows Server images are also supported. A DevTest Labs schedule shuts each VM down daily as a backstop. |
| Foundry resource | `kind: AIServices`, `allowProjectManagement: true`, `disableLocalAuth: true`, system-assigned identity. Its name is deterministic (`aif-<labId>-<hash of subscription and lab>`) and it is purged after the lab is deleted, so soft-deleted accounts don't count against the regional limit. |
| Model deployments | From the template (default `gpt-5.1` and `text-embedding-3-large`, GlobalStandard). Deployments belong to the resource and are shared by every project, including their TPM capacity. |
| Projects | `proj-sNN`, one per seat, each with a system-assigned identity. |
| RBAC | See the table in [Identity and access](#identity-and-access). |
| Outputs | VM names, IDs and IPs per seat, and the Foundry resource ID, name and endpoint; the backoffice stores them on the seats and the lab. |

## Identity and access

### Who signs in, and how

| Principal | Signs in to | Mechanism |
|---|---|---|
| Instructor | Backoffice | Entra ID through MSAL (redirect flow, session storage) in the SPA. The SPA requests `api://<apiClientId>/access_as_user`; the API validates the token (issuer, audience, signature via the tenant JWKS) and requires the **Lab.Instructor** app role. The enterprise application requires assignment. |
| Attendee | Student portal | An **activation code** (or an invite link `<portal>/#code=<code>`, where the fragment never reaches a server). The portal sets a signed, `HttpOnly`, `SameSite=Strict` cookie holding `labId|seatId|issuedAt|sessionGeneration`. Every API call re-reads the seat and lab (10-second cache) and rejects the session if the lab isn't open or the generation changed. Login attempts are rate-limited per IP. |
| Attendee, inside the VM | Microsoft Foundry and other Entra apps | A pooled **lab account** (`labuser-NNN@<domain>`) with a multi-use **Temporary Access Pass** shown in the instructions (with a Type button). |
| Attendee, inside the VM | The VM desktop | Nothing: the portal connects RDP with the VM's local account, whose password stays in Key Vault. |

### Lab accounts

The one-time Entra bootstrap (`admin/scripts/bootstrap-entra.mjs`) creates a **Lab users** administrative unit and a pool of disabled accounts in it. The backoffice identity holds User Administrator and Authentication Administrator **scoped to that administrative unit** (plus read-only Directory Readers to list its members), so it can manage lab accounts but no other users.

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Available: bootstrap creates disabled account in the AU
    Available --> Assigned: provision / add seats (display name set, still disabled)
    Assigned --> Active: warm up / open (enabled, TAP issued, stored in Key Vault)
    Active --> Assigned: close (TAPs deleted, disabled, sessions revoked)
    Active --> Active: reset seat / re-issue TAP
    Assigned --> Available: lab deleted (disabled, renamed "available")
    Active --> Available: lab deleted
```

A just-enabled account needs a few minutes before Entra accepts its sign-ins, so opening a lab that wasn't warmed up waits `ACCOUNT_ACTIVATION_SECONDS` (default 300) before activation codes work. `ACCOUNT_MODE=create` creates one account per seat instead of using the pool; `ACCOUNT_MODE=none` runs VM-only labs without lab accounts.

### Role assignments

```mermaid
flowchart LR
    ida["Backoffice identity"]
    idp["Portal identity"]
    acct["Seat lab account"]
    projmi["Project identity"]

    sub["Subscription"]
    labrg["rg-lab-&lt;id&gt;"]
    aifr["Foundry resource"]
    proj["Seat's project"]
    cos[("Cosmos DB")]
    vault[("Key Vault")]
    au["Lab users AU"]

    ida -- "Contributor · Cost Management Reader" --> sub
    ida -- "RBAC Administrator, conditioned to Foundry User, Reader, Lab VM Operator" --> sub
    ida -- "Data Contributor" --> cos
    ida -- "Secrets Officer" --> vault
    ida -- "User Admin + Authentication Admin" --> au

    idp -- "Data Contributor" --> cos
    idp -- "Secrets User" --> vault
    idp -- "Lab VM Operator" --> labrg
    idp -- "Foundry User (read agents for checks)" --> aifr

    acct -- "Foundry User" --> proj
    acct -- "Reader (see shared deployments)" --> aifr
    projmi -- "Foundry User (call the models)" --> aifr
```

| Principal | Role | Scope | Why |
|---|---|---|---|
| Backoffice identity | Contributor | Subscription | Create and delete lab resource groups, VMs, Foundry resources and lab subnets. |
| | Role Based Access Control Administrator, with an ABAC condition | Subscription | Assign and remove only **Foundry User**, **Reader** and **Lab VM Operator** (the roles the lab template grants). Any new role in `infra/lab/*.bicep` must be added to `assignableRoles` in `infra/platform/main.bicep`. |
| | Cost Management Reader | Subscription | Actual costs per lab and seat. |
| | Cosmos DB Built-in Data Contributor, Key Vault Secrets Officer, AcrPull | Platform resources | State, secrets, image pulls. |
| | User Administrator, Authentication Administrator | Lab users administrative unit | Enable/disable lab accounts, issue and delete TAPs, revoke sessions. |
| | Directory Readers | Tenant (read-only) | List the administrative unit's members. |
| Portal identity | Cosmos DB Built-in Data Contributor, Key Vault Secrets User, AcrPull | Platform resources | Read seats and labs, write activity and events, read VM passwords and TAPs. |
| | Lab VM Operator | Each lab resource group | Attendee self-service restart/start of their own VM. |
| | Foundry User | Each lab's Foundry resource | Read agents for **Check my work**. |
| Seat lab account | Foundry User | That seat's project only | Build and run agents in their own project. |
| | Reader | The lab's Foundry resource | See the shared model deployments. Grants no data access to other projects. |
| Project identity | Foundry User | The lab's Foundry resource | Agents call the shared models as the project. |

## Data model

The backoffice owns all state in Cosmos DB (database `labs`); the portal reads labs and seats and writes attendee activity and events.

| Container | Partition key | TTL | Contents | Written by |
|---|---|---|---|---|
| `templates` | `/templateId` | none | Immutable template versions (`v1`, `v2`, …) with an `isLatest` flag; archived templates are hidden. | Backoffice |
| `labs` | `/id` | none | Lab settings, state, schedule, subnet, Foundry endpoint, a **snapshot of the template version** (later template edits don't change a running lab), cost summary. | Backoffice |
| `seats` | `/labId` | none | Activation code, session generation, lab account and TAP metadata (not the secret), VM details and power history, project, status. | Backoffice |
| `jobs` | `/labId` | none | Lifecycle jobs with per-step status, detail and errors. | Backoffice |
| `events` | `/labId` | 90 days | Audit trail: who did what (job start/finish, TAP reveals, roster downloads, attendee VM actions). | Both |
| `activity` | `/labId` | none | Per seat: last seen, console connected, check results, recent VM actions. | Portal |
| `settings` | `/id` | none | The job worker lease. | Backoffice |

```mermaid
erDiagram
    TEMPLATE_VERSION ||--o{ LAB : "snapshot copied into"
    LAB ||--|{ SEAT : has
    LAB ||--o{ JOB : runs
    LAB ||--o{ EVENT : logs
    SEAT ||--o| ACTIVITY : "reported by portal"
    SEAT }o--o| LAB_ACCOUNT : "pooled Entra user"
    SEAT ||--o| KV_SECRETS : "vm-<lab>-<seat>, tap-<lab>-<seat>"

    LAB {
        string id "5 chars, e.g. tcr8i"
        string state
        object template "TemplateContent snapshot"
        object schedule "windows + automation flags"
        string subnetPrefix
        object foundry "id, name, endpoint"
    }
    SEAT {
        string id "labId-s01"
        string accessCode "e.g. c88d-371f-5531"
        int sessionGeneration
        object entra "upn, objectId, tapExpiresAt"
        object vm "resourceId, privateIp, powerState"
        string status
    }
    JOB {
        string type
        string status
        array steps
        int attempts
    }
```

Updates use optimistic concurrency (ETags with retries). Secrets are never stored in Cosmos DB: VM passwords (`vm-<labId>-<seat>`) and TAPs (`tap-<labId>-<seat>`) live in Key Vault, and the portal caches them for 60 seconds.

## Lab lifecycle

```mermaid
stateDiagram-v2
    [*] --> draft: create (provision off)
    [*] --> provisioning: create
    draft --> provisioning: provision
    failed --> provisioning: provision (retry)
    provisioning --> ready: VMs deallocated
    provisioning --> warm: keep VMs running
    provisioning --> failed
    ready --> warming: warm up / open
    closed --> warming: warm up / open
    warm --> warming: open
    warming --> warm: warm-up done
    warming --> open: open done
    warm --> closing: close
    open --> closing: close
    closing --> closed
    ready --> deleting: delete
    warm --> deleting: delete
    open --> deleting: delete
    closed --> deleting: delete
    failed --> deleting: delete
    draft --> deleting: delete
    deleting --> deleted
    deleting --> failed
    deleted --> [*]
```

Attendees can sign in only while the lab is **open**. **Reset** and **Add seats** are available in `ready`, `warm`, `open` and `closed` and leave the lab in the same state. Only one job runs per lab at a time, and no new action is accepted while one is queued or running. If a warm-up or open fails, the lab returns to its previous state; a failed close still ends in `closed`; a failed provision or delete ends in `failed`, from which provisioning can be retried or the lab deleted.

| Job | Steps (in order) |
|---|---|
| `provision` | Check capacity and quotas (VM size with fallbacks, vCPU and model quota, Foundry limit, subnet space, free lab accounts) → allocate a lab subnet → assign lab accounts → deploy VMs and Foundry (ARM deployment, polled every 15 s, up to 2 h) → match the lab state (deallocate VMs, or keep them warm with TAPs) |
| `warmup` | Issue Temporary Access Passes (enables accounts first so Entra propagates them) → start VMs → wait for desktops (TCP 3389 probe, up to 10 min) |
| `open` | Same as warm-up (existing TAPs valid for another hour are kept) → wait for lab accounts to activate |
| `close` | End sessions and revoke access (bump session generation, delete TAPs, disable accounts, revoke Entra sessions) → deallocate VMs |
| `reset` / `resetSeat` | Revoke access → new activation codes → delete VMs → activate accounts (if running) → redeploy → match the lab state |
| `addSeats` | Create seats → assign lab accounts → activate accounts (if running) → redeploy → match the lab state |
| `delete` | Revoke access → release lab accounts to the pool → delete the resource group → purge the Foundry resource → delete the lab subnet → clean up secrets and seats |

Steps that tear down access (`revoke-access`, `deallocate-vms`, `release-accounts`, `purge-foundry`, `delete-network`) continue on error, so a partial failure still removes as much access as possible; the job then finishes "with warnings".

## Job engine, scheduler and reconciler

All three run inside the backoffice process (`admin/server/src/jobs/`).

- **Job engine.** Every 3 s the worker takes a lease document in Cosmos DB (30 s TTL), so at most one backoffice process runs jobs. It runs queued jobs, at most two at a time and one per lab. Each step's status is persisted before and after it runs, and steps are idempotent (for example, the ARM deployment name is stored on the job, so a resumed deploy step polls the same deployment instead of starting a new one). On `SIGTERM` during a rollout, the old revision stops taking work; the new revision acquires the lease when it expires and resumes interrupted jobs from the last completed step.
- **Scheduler** (every 60 s). For labs with running windows: warm up `warmupMinutes` before a window, open at its start, close at its end. Each transition fires once per window (`warmedAt`, `openedAt`, `closedAt`), so manual actions in between are respected. TAP lifetimes cover the window plus 30 minutes, capped by the tenant policy.
- **Reconciler** (every 2 min). Refreshes each VM's power state and RDP readiness, which keeps the seat view and runtime-based cost estimates accurate even when something changes outside the backoffice (auto-shutdown, attendee restarts).
- **Cost refresh** (every 10 min). Recomputes live estimates; Cost Management actuals are cached for an hour.

```mermaid
sequenceDiagram
    autonumber
    actor I as Instructor
    participant SPA as Backoffice SPA
    participant API as Backoffice API
    participant DB as Cosmos DB
    participant W as Job worker
    participant G as Microsoft Graph
    participant ARM as Azure Resource Manager
    participant KV as Key Vault

    I->>SPA: New lab (template, name, seats)
    SPA->>API: POST /api/preflight, /api/estimate
    API->>ARM: SKUs, vCPU and model quota, Foundry count
    API-->>SPA: checks + estimate
    SPA->>API: POST /api/labs
    API->>DB: lab (template snapshot) + seats with activation codes
    API->>DB: provision job (queued)
    API-->>SPA: 201 lab detail
    loop every 3 s while holding the lease
        W->>DB: next queued job
    end
    W->>DB: allocate /24 subnet
    W->>G: assign pooled lab accounts (disabled)
    W->>KV: per-seat VM passwords
    W->>ARM: PUT deployment lab-<id>-<n> (lab.json)
    loop every 15 s
        W->>ARM: deployment status
        W->>DB: step progress
    end
    W->>DB: VM IPs, projects, Foundry endpoint
    W->>ARM: deallocate VMs
    W->>DB: lab state ready
    SPA->>API: GET /api/labs/:id (polls every 5 s while a job runs)
```

## Attendee flows

### Sign in and console

```mermaid
sequenceDiagram
    autonumber
    actor A as Attendee browser
    participant P as Portal (Node.js)
    participant DB as Cosmos DB
    participant KV as Key Vault
    participant GD as guacd sidecar
    participant VM as Lab VM

    A->>A: open <portal>/#code=<code> (fragment stays in the browser)
    A->>P: POST /api/login {accessCode}
    P->>DB: seat by activation code, lab state
    P-->>A: signed HttpOnly cookie (lab, seat, issued, generation)
    A->>P: GET /api/me
    P->>DB: seat + lab (cached 10 s), activity "last seen"
    P->>KV: TAP (cached 60 s)
    P-->>A: rendered instructions (placeholders filled in)
    A->>P: POST /api/console-token
    P->>KV: VM password
    P-->>A: AES-256-CBC token (nonce, 60 s, single use)
    A->>P: WebSocket /guaclite?token=…
    P->>P: decrypt, check and burn the nonce
    P->>GD: Guacamole protocol (localhost:4822)
    GD->>VM: RDP 3389 (private IP)
    VM-->>A: desktop drawn on a canvas in the page
```

- The console fills the left pane at its exact pixel size and follows resizes (`display-update`), so the remote desktop is never scaled or blurry.
- **Type** buttons send each character as an X11 keysym through the open Guacamole connection, so they work with any keyboard layout in the VM and never touch the clipboard.
- Every 15 s the portal re-checks the seat behind each live console and closes consoles whose lab closed or whose seat was reset or had its code rotated (logged as `console.closed`). `Guacamole.Client` only follows protocol instructions, so the page watches the WebSocket tunnel itself: when it closes, the page shows that the console ended and offers **Reconnect**.

### Check my work

```mermaid
sequenceDiagram
    autonumber
    actor A as Attendee
    participant P as Portal
    participant F as Foundry Agents API
    participant DB as Cosmos DB
    A->>P: POST /api/checks/agent-exists
    P->>F: GET {endpoint}/api/projects/proj-s01/agents (portal identity, Foundry User)
    F-->>P: agents in the seat's project
    P->>P: prompt agent named contoso-travel-agent? instructions contain "Contoso"?
    P->>DB: activity.checks[agent-exists] = passed/failed
    P-->>A: ✔ / ✖ with a message
```

Check definitions come from the lab's template snapshot. The `foundry-prompt-agent` type matches on `agentName` and `instructionsContain`; new check types go in `app/src/checks.js`.

### Restart or start the VM

The portal resolves the VM only from the signed-in seat (the browser never names a VM) and calls ARM with its **Lab VM Operator** role. A per-seat cooldown (restart 180 s, start 60 s) stops repeated clicks. Because ARM reports an in-guest reboot as "running", the browser polls `/api/vm/status`, which combines the power state with a TCP probe of the VM's RDP port, and reconnects the console once the desktop answers again.

### Session end

Closing a lab, resetting a seat or rotating its code bumps the seat's `sessionGeneration`. Portal requests with an older generation are rejected (within the 10-second cache), live consoles are closed by the 15-second sweep, and the close job also deletes TAPs, disables the lab account and revokes its Entra sessions, which signs the attendee out of Foundry inside the VM. In practice the attendee's console ends within about 30 seconds of the instructor's action (the job worker polls every 3 seconds); **Reconnect** then returns to the sign-in page, where the activation code is refused until the lab opens again (or, after a reset or rotation, the old code is no longer valid).

## Network

| Range | Use |
|---|---|
| `10.20.0.0/16` | Platform VNet |
| `10.20.0.0/23` | `snet-apps`, delegated to Container Apps (portal and backoffice) |
| `10.20.2.0/24` | `snet-pe`, Key Vault private endpoint |
| `10.20.16.0/20` | Lab subnet pool: 16 × `/24`, one per lab |
| `.11`–`.250` in a lab `/24` | Seat VMs (`.10 + seat number`; Azure reserves `.0`–`.3` and `.255`) |

- VMs have **no public IP**. The only inbound rule allows TCP 3389 from `snet-apps`; all other VNet traffic is denied, including VM to VM.
- Outbound traffic from lab subnets goes through the **NAT gateway**; `defaultOutboundAccess` is off.
- The portal and backoffice ingresses are public HTTPS endpoints of the Container Apps environment (backoffice optionally IP-restricted). The portal's WebSocket carries the Guacamole protocol over TLS; RDP itself never leaves the VNet.
- Key Vault is reachable only through its private endpoint; Cosmos DB accepts Entra-authenticated traffic only (add a private endpoint for production).

## Security model

| Asset or boundary | Threat | Mitigation |
|---|---|---|
| VM credentials | Leak to the browser or logs | Stored only in Key Vault; console tokens are encrypted, single-use and expire in 60 s; RDP settings are built server-side. |
| Attendee seat | Someone uses another attendee's seat | Codes are random 48-bit values, unique across labs, valid only while the lab is open, rate-limited at login, and can be rotated per seat (ending its sessions). Invite links keep codes in the URL fragment. |
| Lab accounts | Access outside lab hours, lateral use | Disabled and without a TAP except while warm/open; closing revokes TAPs and sessions; the backoffice can only manage accounts inside the administrative unit. |
| Attendee in Azure | Seeing or changing other attendees' work | Foundry User on their own project only, Reader on the Foundry resource (no data access to other projects); no Azure RBAC on VMs or resource groups. |
| Lab network | VM-to-VM attacks, inbound exposure | No public IPs, NSG denies VNet inbound except RDP from the apps subnet. |
| Backoffice | Misuse of a highly privileged identity | Entra sign-in with an app role and assignment required; RBAC Administrator constrained by an ABAC condition to three roles; Entra roles scoped to the administrative unit; optional IP allow-list; audited TAP reveals and roster downloads. Use a dedicated subscription. |
| Secrets at rest | Exfiltration from outside the VNet | Key Vault public network access disabled; Cosmos DB and Foundry with local auth disabled. |
| Web apps | XSS, clickjacking, CSRF | Strict Content-Security-Policy with `frame-ancestors 'none'`, `SameSite=Strict` cookies, no inline scripts. |

See [Security notes and limitations](../README.md#security-notes-and-limitations) for known gaps (public portal endpoint, Cosmos DB public access, bearer-style activation codes).

## Cost model

| Cost | When it accrues | How the backoffice tracks it |
|---|---|---|
| VM compute | Only while VMs run (warm/open, and between provisioning and deallocation) | Power-state history per seat (`runningSince`, accumulated seconds) × retail price per hour |
| OS disks | From provisioning until the lab is deleted | Days the lab existed × disk price |
| Model tokens | When attendees use the models | Azure Monitor token metrics on the lab's Foundry resource × retail token prices |
| Shared platform | Always | `PLATFORM_DAILY_COST_USD` (default 6.50) in estimates; Cost Management for actuals |

Pre-flight estimates use the [Azure Retail Prices API](https://learn.microsoft.com/rest/api/cost-management/retail-prices/azure-retail-prices) with documented assumptions (tokens per attendee-hour). Actuals come from Cost Management queries on the lab's resource group, attributed to seats by resource name (`vm-<lab>-sNN`, its disk and NIC) and project; they lag 8–24 hours.

## Scale and limits

| Limit | Value | Where it comes from |
|---|---|---|
| Seats per lab | 100 (API), 240 (address plan) | API validation; `.10 + n` in a `/24` |
| Concurrent labs | 16 | `/24` subnets in the `/20` lab pool (enlarge `LAB_SUBNET_POOL` for more) |
| Foundry resources | 30 per region per subscription | Azure limit; one per lab, checked in pre-flight |
| Concurrent consoles | ~20–30 per portal replica, 3 replicas | guacd CPU/memory; raise `maxReplicas` or guacd resources for larger events |
| Model throughput | Template capacity, shared per lab | Deployment TPM; size it for the class |
| vCPU quota | 2 per seat with the default size | Regional and family quota, checked in pre-flight |
| Lab accounts | Pool size (default 60) | Re-run the bootstrap with a larger `--pool-size` |
| Jobs | 2 concurrent, 1 per lab | Job engine settings |

## Deployment and operations

```mermaid
flowchart LR
    s1["deploy-platform.sh<br/>phase 1: infrastructure"] --> s2["bootstrap-entra.mjs<br/>app registration, AU,<br/>scoped roles, account pool"]
    s2 --> s3["deploy-platform.sh<br/>compile lab.bicep,<br/>az acr build both images,<br/>phase 2: Container Apps"]
    s3 --> s4["Backoffice seeds the<br/>Foundry agent template<br/>on first start"]
```

- **Redeploys are safe while labs run.** The VNet is left alone when it exists (lab subnets survive), the portal's cookie and console-token keys are read back from the running app, and the backoffice resumes interrupted jobs. `IMAGE_TAG=<tag>` redeploys settings without rebuilding images.
- **Logs.** Both apps log to Log Analytics through the Container Apps environment. The portal writes structured lines for attendee VM actions (`vm.restart`, `vm.start`) and ended consoles (`console.closed`); lab-level history is in the backoffice **Activity** tab.
- **Health.** Each app exposes `/healthz` (liveness probe) and `/api/version`; both UIs show their version.
- **State on the deployer's machine.** `.lab-state/platform/` keeps deployment outputs and Entra settings (git-ignored).

## Single-lab mode

`infra/main.bicep` and `scripts/deploy.sh` deploy single-lab mode: one resource group with its own network, portal, Foundry resource and VMs, and seats passed to the portal as `STUDENTS_JSON` (file seat source) instead of Cosmos DB. It has no backoffice, scheduler or pooled accounts, and is useful for quick tests. `local/docker-compose.yml` runs the portal against a containerized Linux desktop with mock checks.

## Design decisions

| Decision | Alternatives considered | Why |
|---|---|---|
| Apache Guacamole (`guacamole-common-js` + `guacamole-lite` + `guacd`) inside our page | Azure Virtual Desktop web client, Azure Bastion | AVD and Bastion can't be embedded in an iframe next to instructions; Guacamole draws on a canvas in our own page, which also enables Type buttons and full control over sessions. |
| Pooled, pre-created lab accounts in an administrative unit | Create users on demand with tenant-wide User Administrator | Keeps the backoffice's directory permissions scoped to the unit; account creation (and its replication delay) happens once at bootstrap. |
| Temporary Access Passes | Passwords | Satisfies MFA without registering methods, expires on its own, and can be deleted at close. |
| One Foundry resource per lab, one project per seat | One shared resource for all labs; one resource per seat | Per-lab quota and cleanup, shared deployments (one capacity to size), and project-level isolation for attendees; stays within the 30-resources-per-region limit. |
| Cosmos DB serverless | Azure SQL, Table storage | Small JSON documents, partition per lab, pay per request, Entra-only auth. |
| Container Apps | App Service, AKS | Sidecar (guacd) support, VNet integration, sticky sessions, scale rules and revision rollouts without cluster management. |
| In-process job worker with a Cosmos lease and persisted steps | Durable Functions, queues | One deployable for the backoffice; jobs are few and long-running; persisted steps make them resumable across rollouts. |
| Linux desktop by default | Windows 11 / Windows Server | No Windows client or RDS licensing questions for attendee desktops; Windows remains available per template. |
| Template snapshot on each lab | Reference the latest template version | Editing a template never changes a lab that is already running. |

## Code map

| Path | What's there |
|---|---|
| `app/src/server.js` | Portal HTTP API, cookie sessions, console tokens, Guacamole WebSocket, console sweeper |
| `app/src/seats.js` | Seat sources: Cosmos DB (platform) and file (single-lab mode), activity and events |
| `app/src/checks.js` | Check types (Foundry Agents API) |
| `app/src/vm.js` | VM status, restart and start (ARM), cooldowns, RDP probe |
| `app/public/app.js` | Portal UI: Guacamole client, Type and Check buttons, pager, restart flow, invite links |
| `admin/server/src/app.ts` | Backoffice REST API |
| `admin/server/src/auth.ts` | Entra token validation and the Lab.Instructor role check |
| `admin/server/src/jobs/` | Job engine, step definitions, scheduler and reconciler |
| `admin/server/src/cloud/` | ARM, Microsoft Graph, Key Vault, prices and costs (plus a fake cloud for local development) |
| `admin/server/src/services/` | Lab creation and seat actions, pre-flight and estimates, costs |
| `admin/server/src/domain/` | Types, lifecycle rules, schedules, networking, templates (including the seeded template) |
| `admin/server/src/store/` | Cosmos DB and in-memory stores |
| `admin/web/src/` | React + Fluent UI 2 backoffice |
| `admin/scripts/bootstrap-entra.mjs` | One-time Entra setup |
| `infra/platform/` | Shared platform (subscription scope) |
| `infra/lab/` | Per-lab environment |
| `infra/modules/` | VM, network, Foundry, portal and VM-operator modules (also used by single-lab mode) |
| `scripts/` | Platform and single-lab deployment scripts |
