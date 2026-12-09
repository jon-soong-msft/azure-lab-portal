# Changelog

All notable changes to the Lab Backoffice are documented in this file.
The format follows Keep a Changelog and the project uses Semantic Versioning.
The version shown in the app comes from `admin/package.json`; keep it in sync with the latest entry below.

## [Unreleased]

## [0.1.2] - 2026-11-11

### Fixed

- Attendees saw no model deployments in their project and couldn't build agents ("You don't have permission to create agents or deploy models"). Labs now follow Microsoft's recommended developer mapping: Foundry User on the attendee's project plus Reader on the lab's Foundry resource. Each project's managed identity also gets Foundry User on the resource so agents can call the shared models. The backoffice identity may now assign Reader in addition to Foundry User and Lab VM Operator.

## [0.1.1] - 2026-11-10

### Fixed

- Attendees could see "Your account has been locked" when signing in to Foundry right after a lab opened, because Microsoft Entra needs a few minutes to activate a just-enabled account. Opening now enables lab accounts and issues Temporary Access Passes first, starts the VMs meanwhile, and only accepts activation codes once the accounts have had 5 minutes to activate (`ACCOUNT_ACTIVATION_SECONDS`). Labs warmed up ahead of time open without waiting. Reset and add-seats enable accounts before deploying VMs.
- Job steps show readable names (for example "Issue Temporary Access Passes") instead of step IDs.

## [0.1.0] - 2026-11-06

### Added

- Instructor sign-in with Entra ID; only users with the **Lab.Instructor** app role get in.
- **Lab templates**: versioned instructions, checks, running hours, Temporary Access Pass lifetime and environment prerequisites (desktop VM size with fallbacks, Foundry model deployments such as gpt-5.1 and text-embedding-3-large). A ready-made Foundry agent template is seeded on first run.
- **Labs**: create from a template with a seat count and optional schedule, with pre-flight checks (VM size availability, vCPU and model quota, Foundry resource limit, network space, lab account pool) and a cost estimate.
- Lab lifecycle as resumable background jobs: provision, warm up, open, close, reset, add seats and delete. Each lab gets its own resource group, subnet, Linux desktop VMs, one Foundry resource with shared model deployments, and a project per attendee.
- Scheduled running hours: automatic warm-up before a window, open at its start, and close (VMs deallocated, access revoked) at its end.
- Seat view with activation codes, invite links, roster CSV, printable cards, lab accounts, Temporary Access Pass reveal (audited), VM state, attendee activity and check progress, plus per-seat restart, start, stop, rotate code, re-issue TAP and reset.
- Costs: live estimates from Azure retail prices and tracked VM runtime and token use, plus actual costs per lab and per attendee from Cost Management.
- Lab accounts from a pre-created pool in a **Lab users** administrative unit, managed by the backoffice identity with roles scoped to that unit only. `ACCOUNT_MODE=none` runs labs without lab accounts (VM-only labs, or before the Entra setup is done).
- Pre-flight checks run in parallel and cache quota lookups for a minute, so the new-lab wizard stays responsive.
