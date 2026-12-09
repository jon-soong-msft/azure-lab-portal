---
page_type: sample
languages:
- azdeveloper
- javascript
- typescript
- bicep
- bash
products:
- azure
- microsoft-foundry
- azure-virtual-machines
- azure-container-apps
- azure-cosmos-db
- azure-key-vault
- entra-id
urlFragment: azure-hands-on-lab-portal
name: "Azure Lab Portal: hands-on labs with desktop VMs and Microsoft Foundry"
description: "Run browser-based hands-on labs on Azure: a desktop VM per attendee, instructions with checks, an instructor backoffice and a Foundry agent lab."
---

# Azure Lab Portal

**Community-maintained sample.** This project is maintained by [@jon-soong-msft](https://github.com/jon-soong-msft). It is not an official Microsoft product and is not endorsed or supported by Microsoft. It is provided as is for learning and experimentation, not as a production-ready managed service.

A self-hosted, browser-based hands-on lab platform that runs entirely in Azure:

- **Student portal:** the attendee's own Linux (or Windows) desktop VM, streamed into the browser (RDP via Apache Guacamole), next to step-by-step instructions with **Type** buttons (send text as keystrokes into the VM) and **Check my work** buttons (validate the attendee's work through Azure APIs). No client install, no public IP on the VM.
- **Restart VM:** attendees can restart (or start) their own VM if it gets stuck; the console reconnects automatically.
- **Instructor backoffice:** a separate web app where instructors define lab templates, create and schedule labs, warm them up, open and close access, reset seats, hand out activation codes, follow progress and see costs.

The sample lab teaches attendees to build a **Microsoft Foundry agent on gpt-5.1**. Each attendee gets their own Entra ID lab account, Temporary Access Pass, VM and Foundry project with least-privilege RBAC.

## Demo

The screenshots below show the instructor and attendee experience: prepare a template, review pre-flight checks and estimated costs, open a lab, and build and test an agent from the browser-based desktop. Deployment-specific details and access codes are redacted or replaced with demonstration values; they are not credentials for a live lab.

| Instructor backoffice | Student portal |
|---|---|
| [![A lab that is open, with each seat's activation code, lab account, TAP, VM state and check progress](docs/media/backoffice-lab.png)](docs/media/backoffice-lab.png) | [![The attendee's desktop VM with Microsoft Foundry next to the lab instructions](docs/media/portal-lab.png)](docs/media/portal-lab.png) |

<details>
<summary>More screenshots</summary>

**Lab template editor** with checks, Markdown instructions and a live preview:

![Template editor](docs/media/backoffice-template.png)

**New lab**: pre-flight checks and a cost estimate before anything is created:

![Pre-flight checks and cost estimate](docs/media/backoffice-new-lab.png)

</details>

## Contents

- [How it works](#how-it-works)
- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [Deploy the lab platform](#deploy-the-lab-platform)
- [Running labs from the backoffice](#running-labs-from-the-backoffice)
- [Operations](#operations)
- [Local development](#local-development)
- [Single-lab mode](#single-lab-mode)
- [Cost](#cost-east-us-2-list-prices-approximate)
- [Authoring lab content](#authoring-lab-content)
- [Security notes and limitations](#security-notes-and-limitations)
- [Contributing](#contributing)
- [Trademarks](#trademarks)

## How it works

1. **Plan.** An instructor signs in to the backoffice, picks a lab template (instructions, checks, VM size, Foundry models) and creates a lab with a number of seats. Pre-flight checks verify VM size availability, vCPU and model quota, Foundry resource limits, network space and free lab accounts, next to a cost estimate.
2. **Provision.** A background job allocates a `/24` subnet, assigns pooled Entra lab accounts, and deploys `rg-lab-<id>`: one desktop VM per seat and one Foundry resource with shared model deployments and a project per seat. VMs are deallocated until class starts. Every seat gets an activation code and an invite link straight away.
3. **Open.** *Warm up* (manually or on a schedule) enables the lab accounts, issues Temporary Access Passes and starts the VMs; *Open* lets activation codes in.
4. **Learn.** Attendees open their invite link (or enter their code) in any browser. The portal shows their own desktop next to the instructions; they sign in to Microsoft Foundry inside the VM with their lab account and TAP, build the agent in their own project, and select **Check my work**, which inspects their project through the Foundry Agents API.
5. **Follow.** The seats table shows each attendee's last activity, VM and desktop state and check results; per-seat actions restart VMs, rotate codes, re-issue TAPs or reset a seat with a fresh VM. Costs are estimated live and reconciled with Cost Management.
6. **Close and clean up.** *Close* ends portal sessions and consoles, deletes TAPs, disables the lab accounts, revokes their Entra sessions and deallocates the VMs. *Delete* removes the lab's resources, purges the Foundry resource and returns the lab accounts to the pool.

## Architecture

![Architecture overview](docs/media/architecture.png)

The **shared platform** (one per subscription) runs the student portal and the backoffice as Container Apps in a VNet, with Cosmos DB for state and a private Key Vault for VM passwords and TAPs. Each **lab** is its own resource group with a subnet in the shared VNet, a desktop VM per seat and one Foundry resource. The backoffice drives everything through Azure Resource Manager and Microsoft Graph with its managed identity, whose permissions are scoped: Azure role assignments are limited by condition to three roles, and Entra roles are scoped to the *Lab users* administrative unit.

See **[docs/architecture.md](docs/architecture.md)** for the full design: identity and RBAC, data model, lab lifecycle and job engine, attendee flows (sign-in, console, checks, VM restart, session end), network, security model, cost model, limits and design decisions.

Key choices at a glance:

| Concern | How it's handled |
|---|---|
| Console in a web page | `guacamole-common-js` draws the RDP session on a canvas in our own page, so no iframe is needed (the AVD web client and Bastion can't be embedded in one) |
| VM credentials | Never sent to the browser. Each VM has its own password in Key Vault; the portal issues a 60-second, single-use, AES-256 encrypted connection token |
| Network isolation | VMs have no public IP. Each lab's NSG allows RDP only from the apps subnet and blocks VM-to-VM traffic |
| Attendee identity | One pooled Entra lab account per seat with a **Temporary Access Pass**, issued at warm-up and deleted at close |
| Access control | Activation codes work only while a lab is **open**. Closing a lab, resetting a seat or rotating its code ends portal sessions and live consoles within about 30 seconds and revokes Entra sessions |
| RBAC | Microsoft's recommended developer mapping: **Foundry User** on the attendee's **own project only**, plus **Reader** on the lab's Foundry resource so they can see the model deployments, which belong to the resource and are shared by every project. Reader grants no data access to other attendees' projects. Each project's managed identity has Foundry User on the resource so agents can call the models |
| Validation | The portal's managed identity calls the Foundry Agents REST API to check the attendee's agent |
| Stuck VM | Attendees select **Restart VM** (or **Start VM** if it is stopped). The portal restarts only that attendee's VM, with a per-seat cooldown, using a custom **Lab VM Operator** role (read, start and restart only) |
| Cost control | VMs are deallocated outside running hours, a daily auto-shutdown is a backstop, and deleting a lab removes everything it created |

## Repository layout

```
app/                     Student portal (Node 22, Express, guacamole-lite) + Dockerfile; version in package.json, CHANGELOG.md
  src/seats.js           Seat source: Cosmos DB (platform) or STUDENTS_JSON (single-lab mode)
  src/vm.js              Attendee VM restart/start (ARM, cooldowns, RDP readiness probe)
  public/                Browser UI: console, instructions, Type and Check my work buttons
  labs/                  File-based lab content for single-lab mode
  test/                  node:test suites (npm test)
admin/                   Instructor backoffice (TypeScript, Express, React + Fluent UI 2) + Dockerfile; admin/CHANGELOG.md
  server/src/            API, job engine, scheduler, Azure/Graph integration, cost estimates
  server/assets/lab.json Compiled infra/lab/lab.bicep (npm run build:template)
  web/                   React single-page app
  docs/api.md            Backoffice REST API
  scripts/bootstrap-entra.mjs  One-time Entra setup (app registration, administrative unit, lab account pool)
infra/platform/          Shared platform (subscription scope): VNet, NAT, Container Apps, ACR, Cosmos DB, Key Vault, identities, RBAC
infra/lab/               Per-lab environment deployed by the backoffice
infra/main.bicep         Single-lab mode
azure.yaml               Azure Developer CLI project (azd up / azd down) for the platform
scripts/azd/             azd hooks: Entra setup, app build and deployment, full clean-up on azd down
scripts/deploy-platform.sh   Deploys the platform and both apps (also used by the azd hooks)
scripts/deploy.sh        Single-lab mode deployment
local/                   docker-compose stack for local portal development
docs/                    Architecture (architecture.md), demo video and screenshots (media/)
```

## Deploy the lab platform

### Prerequisites

- [Azure Developer CLI](https://learn.microsoft.com/azure/developer/azure-developer-cli/install-azd) (`azd`), Azure CLI, `jq`, `openssl`, Node.js 22+, and a bash shell (on Windows, [Git for Windows](https://git-scm.com/download/win) provides Git Bash; the scripts convert paths for the Azure CLI).
- **Owner** on the subscription (the platform creates a custom role and constrained role assignments). A **dedicated subscription** is recommended for production, because the backoffice identity is Contributor on it.
- In Entra ID, for the one-time bootstrap: **Global Administrator**, or **Privileged Role Administrator** plus **User Administrator** (for example activated through PIM). Registering the backoffice app only needs the default ability to register applications.
- The [Temporary Access Pass policy](https://learn.microsoft.com/entra/identity/authentication/howto-authentication-temporary-access-pass) enabled for the lab accounts, with a maximum lifetime at least as long as a lab session (default 8 hours).
- Quota in the region for the VM family (two vCPUs per seat; for example 60 seats need 120 vCPUs) and the models (`gpt-5.1` and `text-embedding-3-large`, GlobalStandard). Up to 30 Foundry/OpenAI resources per region per subscription, one per lab.

### Deploy with azd

Sign in to both CLIs with the same account (the hooks use the Azure CLI), then run `azd up`:

```bash
azd auth login
az login
azd up
```

`azd up` asks for an environment name, subscription and region, then:

1. Deploys the platform infrastructure (`infra/platform`).
2. Runs the one-time Entra setup on the first deployment: the backoffice app registration (you get the Lab.Instructor role), the *Lab users* administrative unit, AU-scoped roles for the backoffice identity, and a pool of disabled lab accounts. A browser sign-in opens; activate Global Administrator, or Privileged Role Administrator plus User Administrator, in PIM beforehand.
3. Builds the portal and backoffice images in ACR and deploys both Container Apps.

The **student portal** and **backoffice** URLs are printed at the end. Labs themselves are created from the backoffice, not by azd. Give other instructors access by assigning them the **Lab.Instructor** role on the *Lab Backoffice* enterprise application.

Run `azd up` again to ship new versions; it is safe while labs are running. Optional settings, set with `azd env set <name> <value>` before `azd up`:

| Setting | Default | Notes |
|---|---|---|
| `LAB_PREFIX` | `labs` | Up to 8 characters; used in resource names (`rg-<prefix>-platform`) |
| `LAB_POOL_SIZE` | `60` | Lab accounts created by the Entra setup |
| `LAB_ADMIN_IP_RANGES` | (none) | Comma-separated CIDRs allowed to reach the backoffice (Entra sign-in is always required) |
| `LAB_ENTRA_SKIP_ADMIN` | `false` | `true` registers only the backoffice app, for when no Entra admin role is available yet; complete the setup later with `cd admin && npm run bootstrap:entra`, then `azd up` |
| `LAB_DOWN_CONFIRM` | (none) | `true` skips the confirmation before `azd down` deletes labs (for pipelines) |
| `LAB_KEEP_ENTRA` | `false` | `true` keeps the Entra app registration, lab accounts and administrative unit on `azd down` |

To remove everything, run `azd down --purge` (see [Remove the platform](#remove-the-platform)).

### Deploy with scripts

The same deployment without azd:

```bash
# 1. Infrastructure
SUBSCRIPTION_ID=<subscription> LOCATION=eastus2 PREFIX=labs ./scripts/deploy-platform.sh

# 2. One-time Entra setup: backoffice app registration (you get the Lab.Instructor role), the "Lab users"
#    administrative unit, AU-scoped roles for the backoffice identity, and a pool of 60 disabled lab accounts.
#    Activate Global Administrator (or Privileged Role Administrator + User Administrator) in PIM first;
#    a browser sign-in opens.
cd admin && npm install && npm run bootstrap:entra -- --pool-size 60 && cd ..

# 3. Build and deploy the portal and backoffice
SUBSCRIPTION_ID=<subscription> LOCATION=eastus2 PREFIX=labs ./scripts/deploy-platform.sh
```

The script prints the **student portal** and **backoffice** URLs. Give other instructors access by assigning them the **Lab.Instructor** role on the *Lab Backoffice* enterprise application. Optionally restrict the backoffice to your network with `ADMIN_IP_RANGES=203.0.113.0/24,...`.

Re-running the script ships new versions; it is safe while labs are running (lab subnets are left alone, and portal sessions survive because the portal keeps its keys). To change settings without rebuilding the images, pass the tag it printed: `IMAGE_TAG=<tag> ./scripts/deploy-platform.sh`.

To script the backoffice API (for example from a pipeline), run the bootstrap with `--allow-azure-cli` once; instructors can then call it with their own sign-in, e.g. `az rest --resource api://<apiClientId> --url <backoffice>/api/labs`. The Lab.Instructor role is still required.

Platform state (outputs and Entra settings) is kept in `.lab-state/platform/`, which is git-ignored.

**Labs without lab accounts:** set `"accountMode": "none"` in `.lab-state/platform/entra.json` and redeploy to run labs without Entra lab accounts, for example VM-only labs or tenants where the backoffice can't be given Entra roles. Attendees still get their desktop VM and Foundry project, but no account to sign in to Foundry with. The Entra bootstrap switches this back to pooled accounts.

## Running labs from the backoffice

1. **Templates:** start from the seeded *Build a Foundry agent with gpt-5.1* template or create your own: instructions, checks, running hours, Temporary Access Pass lifetime, VM size with fallbacks, and Foundry model deployments with capacity.
2. **New lab:** pick a template, a name and the number of attendees, and optionally schedule running hours. Pre-flight checks show VM size availability, vCPU and model quota, Foundry resource and network limits, and free lab accounts, next to a cost estimate.
3. **Lifecycle:** *Provision* creates everything and leaves VMs deallocated. *Warm up* enables the lab accounts, issues Temporary Access Passes, starts the VMs and waits for the desktops. *Open* lets activation codes in. *Close* ends sessions, deletes TAPs, disables the lab accounts and deallocates the VMs. *Reset* gives seats a new VM, activation code and TAP. *Delete* removes the lab's resources and returns its lab accounts to the pool.
   Microsoft Entra needs a few minutes before a just-enabled account can sign in, so opening a lab that wasn't warmed up takes about 5 extra minutes (`ACCOUNT_ACTIVATION_SECONDS`, default 300); warm up ahead of time to open instantly.
4. **Schedules:** with scheduled running hours the backoffice warms the lab up before each window (default 30 minutes), opens it at the start and closes it at the end. Create scheduled labs well before their first window so they have time to provision and warm up.
5. **Seats:** each seat shows its activation code, invite link (`<portal>/#code=<code>`), lab account, TAP expiry, VM state, last activity and check progress. Download the roster as CSV or print cards to hand out.
6. **Costs:** live estimates use Azure retail prices with tracked VM runtime and token use; actual costs per lab and per attendee come from Cost Management and lag by 8–24 hours.

In the demo (3 seats in East US 2), provisioning took about 3 minutes, opening a lab that wasn't warmed up about 5 minutes (most of it waiting for Microsoft Entra), closing under a minute and deleting about 3.5 minutes.

### The attendee's experience

1. Open the invite link, or the portal and the activation code. Codes work only while the lab is **open**.
2. The page shows the attendee's desktop on the left and the instructions on the right. Drag the divider to resize, or use the full-screen button; a timer shows the time left.
3. **Type** types a block's text into the VM at the cursor (click inside the desktop first); **Copy** copies it to the local clipboard.
4. Inside the VM, the attendee signs in to Microsoft Foundry with the lab account and Temporary Access Pass shown in the instructions, and works in their own project.
5. **Check my work** validates a step; results also appear in the instructor's seat view.
6. **Restart VM** restarts a stuck VM (with a cooldown); if the VM is stopped, **Start VM** appears instead. The console reconnects by itself.
7. When the lab closes, or the seat is reset or gets a new code, the console ends with *The console session ended*, and **Reconnect** returns to the sign-in page.

## Operations

### Upgrades and settings

Run `azd up` (or re-run `scripts/deploy-platform.sh`) to ship new versions; it is safe while labs are running. Each app shows its version in a badge at the bottom left (also `GET /api/version`); changes are listed in [CHANGELOG.md](CHANGELOG.md) (student portal) and [admin/CHANGELOG.md](admin/CHANGELOG.md) (backoffice).

### Logs

Both apps log to the Log Analytics workspace of the Container Apps environment:

```bash
az containerapp logs show -n ca-<prefix>-portal -g rg-<prefix>-platform --container portal --follow
az containerapp logs show -n ca-<prefix>-admin -g rg-<prefix>-platform --follow
```

The portal writes JSON lines for attendee VM actions (`vm.restart`, `vm.start`) and for consoles it ends (`console.closed`). Each lab's history (jobs, TAP reveals, roster downloads, attendee VM actions) is in its **Activity** tab.

### Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Attendees see *Your account has been locked* in Foundry right after a lab opened | Microsoft Entra hasn't finished activating the just-enabled lab account. Opening waits for this (`ACCOUNT_ACTIVATION_SECONDS`); warm the lab up ahead of time, or wait a few minutes |
| A pre-flight check fails | Request more vCPU or model quota, lower the seat count or model capacity, choose another VM size, or delete old labs (Foundry resources and lab subnets are limited) |
| A seat shows *The desktop did not respond to RDP in time* | The VM started but its desktop didn't come up. Use **Restart VM** on the seat, or **Reset seat** for a fresh VM |
| *This lab hasn't opened yet* or *This lab is closed* at sign-in | Activation codes work only while the lab is open. Open the lab, or check its schedule |
| The attendee's console shows *The console session ended* | The lab was closed, or the seat was reset or got a new code (**Reconnect** returns to the sign-in page); or the VM stopped (the page offers **Start VM**) |
| **Check my work** answers *Could not verify right now* | The call to the Foundry Agents API failed; the portal logs the reason. Retry after a moment |
| Settings shows *Lab accounts aren't set up yet* or an empty pool | Activate an Entra admin role, run `cd admin && npm run bootstrap:entra`, then `azd up` (or `IMAGE_TAG=<tag> ./scripts/deploy-platform.sh`) |
| `azd down` reports that some Entra objects remain | Activate User Administrator and Privileged Role Administrator, then run `azd hooks run postdown` |

### Remove the platform

With azd, signed in as an Owner of the subscription:

```bash
azd down --purge
```

This deletes every lab of the platform (after a confirmation) and purges their Foundry resources, then the platform resource group (`--purge` also purges its Key Vault), the backoffice's subscription role assignments, the custom *Lab VM Operator* role, and the Entra objects: the backoffice app registration, the lab accounts and the *Lab users* administrative unit. Deleting the Entra objects needs User Administrator and Privileged Role Administrator (or Global Administrator).

Without azd, delete every lab in the backoffice first: that removes the labs' resource groups and subnets, purges their Foundry resources and returns their lab accounts to the pool. Then, from the repository root with the Azure CLI signed in as an Owner of the subscription:

```bash
PREFIX=labs SUBSCRIPTION_ID=<subscription>
OUT=.lab-state/platform/outputs.json ENTRA=.lab-state/platform/entra.json
# The backoffice's subscription role assignments, the platform resources and the custom role
az role assignment delete --assignee "$(jq -r .adminPrincipalId.value $OUT)" --scope "/subscriptions/$SUBSCRIPTION_ID"
az group delete -n "rg-$PREFIX-platform" --yes
az role definition delete --name "Lab VM Operator ($PREFIX)"
az keyvault purge -n "$(jq -r .keyVaultName.value $OUT)"   # Key Vault keeps deleted vaults for 7 days
# Entra: needs User Administrator and Privileged Role Administrator (or Global Administrator)
az ad app delete --id "$(jq -r .apiClientId $ENTRA)"
for i in $(seq -w 1 60); do az ad user delete --id "labuser-0$i@$(jq -r .upnDomain $ENTRA)"; done
az rest --method delete --url "https://graph.microsoft.com/v1.0/directory/administrativeUnits/$(jq -r .labUsersAuId $ENTRA)"
```

Adjust the pool size (60) and account prefix (`labuser`) if you bootstrapped different ones.

## Local development

```bash
cd admin
npm install
npm run dev:server   # backoffice API on :8080 with an in-memory store, a simulated Azure and no sign-in
npm run dev:web      # web app on http://localhost:5173 (proxies the API)
npm test             # server and web tests
```

## Single-lab mode

`scripts/deploy.sh` deploys one self-contained lab (its own portal, network, Foundry resource and VMs) without the backoffice, for quick tests and one-off classes. It is not part of `azd up`.

### Try it locally (no Azure needed)

A throwaway Linux RDP desktop stands in for the lab VM, and checks run in mock mode.

```bash
cd local
docker compose up -d --build
# open http://localhost:8080 and use activation code: demo-1234
```

### Prerequisites (single-lab mode)

- Azure CLI (`az login`), `jq`, `openssl`.
- On the subscription: **Owner**, or **Contributor + Role Based Access Control Administrator**, so the deployment can create role assignments.
- In Entra ID: **User Administrator** to create lab users, plus **Authentication Administrator** with the
  [Temporary Access Pass policy](https://learn.microsoft.com/entra/identity/authentication/howto-authentication-temporary-access-pass) enabled to issue TAPs.
  If TAP issuance fails, the script falls back to passwords and warns you. Students may then hit MFA registration prompts.
- Quota for the VM family (e.g. `Standard DSv5`) and the model (`gpt-5-mini`, GlobalStandard) in your region.
- **Licensing:** `OS_FLAVOR=win11` (default) uses Windows 11 Pro single-session and requires per-user Windows E3/E5 or
  Microsoft 365 E3/E5 licenses (multi-tenant hosting rights). Without them, use `OS_FLAVOR=server`
  (Windows Server 2025, server OS license included, higher hourly price). Attendee desktop use on Windows Server also needs appropriate RDS access licensing; administrative RDP sessions are not a general lab-desktop entitlement.
  Windows 11 *multi-session* is only licensed for use with AVD and isn't used here.
  `OS_FLAVOR=linux` uses Ubuntu 24.04 with XFCE, Google Chrome and xrdp; no Microsoft Windows or RDS licenses are required.

### Run

```bash
RG=rg-foundry-lab LOCATION=eastus2 STUDENT_COUNT=10 ./scripts/deploy.sh
```

| Variable | Default | Notes |
|---|---|---|
| `RG` / `LOCATION` | `rg-lab-portal` / `eastus2` | Pick a region where the model is available |
| `SUBSCRIPTION_ID` | Azure CLI current subscription | Set explicitly to pin every deployment command to the intended subscription |
| `PREFIX` | `lab` | Used in resource names and lab UPNs (`lab-student01@yourdomain`) |
| `STUDENT_COUNT` | `2` | Up to 200 seats per deployment (VM IPs `10.10.2.10`+) |
| `VM_SIZE` | `Standard_D2s_v5` | Enough for a browser-based lab |
| `OS_FLAVOR` | `win11` | `win11`, `server` or `linux` (see licensing) |
| `AUTO_SHUTDOWN` / `TIME_ZONE` | `1900` / `UTC` | Daily VM shutdown |
| `TAP_LIFETIME_MINUTES` | `480` | Re-run the script on lab morning to re-issue fresh TAPs |
| `GRAPH_ACCESS_TOKEN` | (none) | Delegated Microsoft Graph token with `UserAuthenticationMethod.ReadWrite.All`, used to issue TAPs. Azure CLI's own Graph token usually lacks this permission, in which case the script falls back to passwords |
| `CREATE_ENTRA_USERS` | `true` | `false` to skip identity setup (Foundry RBAC is then skipped too) |
| `EXISTING_USER_UPN` | (none) | One-seat test only: reuse an existing Entra user, assign project RBAC, and use normal sign-in without creating a user or issuing/resetting credentials |
| `UPN_DOMAIN` | tenant default domain | |
| `LAB_ENDS_AT` | (none) | ISO time, e.g. `2026-11-20T17:00:00Z`. After it, the portal refuses logins and ends sessions |
| `ROTATE_ACCESS_CODES` | `false` | `true` issues new access codes (use between classes) |
| `REFRESH_IDENTITIES` | `true` | `false` redeploys infrastructure and the portal without touching lab accounts, TAPs or access codes |

State and secrets are kept in `.lab-state/<RG>/`, which is git-ignored. Keep that folder private. Re-running is safe: access codes stay the same, TAPs are re-issued, and a new portal image is rolled out. Remove a single-lab deployment with `RG=rg-foundry-lab ./scripts/teardown.sh` (existing users reused with `EXISTING_USER_UPN` are not deleted).

## Cost (East US 2 list prices, approximate)

| Item | Per attendee, 8-hour day | Notes |
|---|---|---|
| Linux desktop VM, `Standard_D2as_v7` | ~$0.73 (~$0.091/h) | Billed only while running; Windows Server roughly doubles this |
| OS disk (Standard SSD, 30 GiB for Ubuntu) | ~$0.08/day | Billed while the lab exists, even when VMs are stopped |
| gpt-5.1 tokens | ~$0.10–$1.00 | $1.25 per 1M input and $10 per 1M output tokens (Global) |

Shared platform, regardless of how many labs run:

| Item | ~Cost/day |
|---|---|
| Portal Container App (portal + guacd, 2 vCPU / 4 GiB, 1 replica always on) | ~$4–5 |
| Backoffice Container App (0.5 vCPU / 1 GiB, 1 replica) | ~$1 |
| NAT gateway + public IP | ~$1.20 + data |
| Log Analytics, ACR Basic, Cosmos DB serverless, Key Vault | ~$0.50 |

**Example:** 30 attendees for one 8-hour day costs roughly **$25–50** for the lab plus about **$7** for the shared platform. The backoffice shows a pre-flight estimate before you create a lab and actual costs afterwards. Each guacd replica comfortably streams roughly 20–30 concurrent RDP sessions; the portal scales to 3 replicas.

## Authoring lab content

In the platform, instructions and checks live in **lab templates** edited in the backoffice (with a live preview). In single-lab mode they live in `app/labs/<lab-id>/` (`lab.json` + `instructions.md`).

- Markdown; a line containing only `---` starts a new page.
- ` ```type ` fenced block → text with **Type** and **Copy** buttons. ` ```check ` fenced block containing a check ID → **Check my work** button.
- Placeholders: `{{student.displayName}}`, `{{student.entra.upn}}`, `{{student.entra.signInHelp}}` (the attendee's Temporary Access Pass with a Type button), `{{student.foundry.project}}`, `{{student.foundry.model}}`, `{{student.foundry.embeddingModel}}`, `{{student.foundry.endpoint}}`.
- Check type `foundry-prompt-agent` supports `agentName` and `instructionsContain`. Add new types in `app/src/checks.js`.

The Foundry Agents API version used for checks defaults to `2025-11-15-preview`. Override it with `FOUNDRY_AGENTS_API_VERSION`.

## Security notes and limitations

- Activation codes are bearer codes: anyone with a code can use that seat while the lab is open. Rotate a code from the backoffice if it leaks; invite links keep the code in the URL fragment so it never reaches server logs.
- The backoffice identity is highly privileged: **Contributor** on the subscription, **Role Based Access Control Administrator** limited by condition to the Foundry User, Reader and Lab VM Operator roles, **Cost Management Reader**, User Administrator plus Authentication Administrator **scoped to the Lab users administrative unit**, and read-only **Directory Readers** (to list the unit's accounts). Use a dedicated subscription, and keep the backoffice behind Entra sign-in (and optionally `ADMIN_IP_RANGES`).
- Lab accounts come from a pre-created pool in the administrative unit, so the backoffice never needs tenant-wide user administration. They stay disabled and without a TAP outside running hours.
- Key Vault accepts traffic only through its private endpoint in the platform VNet (many tenants also enforce this by policy), so VM passwords and TAPs can't be read from outside; instructors reveal a TAP through the backoffice, which audits it. Cosmos DB still allows public access with Entra authentication only; add a private endpoint for it in production.
- A Temporary Access Pass expiring doesn't end sessions already established; closing a lab therefore also revokes Entra sessions and disables the account.
- The student portal is public; consider Front Door + WAF or IP restrictions on its ingress for production.
- Console tokens are tracked per replica; ingress sticky sessions keep each browser on the same replica.
- Attendees are isolated per Foundry project but share the lab's model deployments and their TPM quota; size capacity in the template accordingly.
- The Linux desktop (XFCE, Chrome, xrdp) is installed when each VM is created, which adds several minutes to provisioning and depends on package mirrors; a pre-built image in an Azure Compute Gallery is the next step for large classes.

## License

Licensed under the [MIT License](LICENSE). This is a sample shared for reference: it is provided as is, without warranty or support, and you are responsible for the Azure resources and costs it creates.

Third-party components (for example Apache Guacamole, Fluent UI and the npm packages in `package.json`) are installed from their own sources under their own licenses. Software installed on lab VMs, such as Windows, Google Chrome or Ubuntu packages, is subject to its own license terms; see [Licensing](#prerequisites-single-lab-mode) for the Windows options, which also apply to lab templates that use Windows desktops.

## Contributing

Community contributions and suggestions are welcome. Submit only material you have the right to contribute under this project's MIT license; retain applicable copyright and third-party notices. This personal community repository does not use a Microsoft CLA bot.

Please follow our [Code of Conduct](.github/CODE_OF_CONDUCT.md). Community support is best effort through [GitHub issues](https://github.com/jon-soong-msft/azure-lab-portal/issues), not Microsoft support.

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to report issues and run the tests, and [SECURITY.md](SECURITY.md) for reporting security vulnerabilities.

## Trademarks

This project may contain trademarks or logos for projects, products, or services. Authorized use of Microsoft
trademarks or logos is subject to and must follow
[Microsoft's Trademark & Brand Guidelines](https://www.microsoft.com/legal/intellectualproperty/trademarks/usage/general).
Use of Microsoft trademarks or logos in modified versions of this project must not cause confusion or imply Microsoft sponsorship.
Any use of third-party trademarks or logos are subject to those third-party's policies.
