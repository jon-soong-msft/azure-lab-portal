# Changelog

All notable changes to Azure Lab Portal are documented in this file.
The format follows Keep a Changelog and the project uses Semantic Versioning.
The app version comes from `app/package.json`.

## [Unreleased]

## [1.3.1] - 2026-11-11

### Fixed

- When a lab closed, a seat was reset or its activation code was rotated, the portal ended the attendee's console, but the page kept showing **Connected** with a frozen desktop. The page now notices that the console ended and offers **Reconnect**, which returns the attendee to the sign-in page. Consoles whose connection drops for other reasons are reported the same way.

## [1.3.0] - 2026-11-06

### Added

- Platform mode (`SEAT_SOURCE=cosmos`): the portal reads labs and seats managed by the instructor backoffice from Cosmos DB, and VM credentials and Temporary Access Passes from Key Vault, so activation codes, resets and lab state take effect without redeploying.
- Attendees can only sign in while their lab is open, with a clear message when it hasn't opened yet or has closed. Closing a lab, resetting a seat or rotating its code ends existing sessions and live consoles within seconds.
- Invite links (`/#code=<activation code>`) sign the attendee in directly; the code stays in the URL fragment and is removed from the address bar. Pasting a new invite link into an open portal tab signs in with the new code.
- Attendee activity (last seen, console connections, check results, VM restarts) is recorded for the instructor's seat view.
- Consoles ended because a seat lost access are logged (`console.closed`), as are failed access checks.
- `infra/platform` (shared platform) and `infra/lab` (per-lab environment) templates and `scripts/deploy-platform.sh`.

### Changed

- "Access code" is now called "activation code" on the sign-in page.
- Lab checks use each lab's own Foundry endpoint.

### Fixed

- Restart progress now says the desktop is coming back instead of "Your VM is running", since Azure reports a rebooting VM as running.
- The top bar no longer wraps button labels on narrow screens.

## [1.2.0] - 2026-11-06

### Added

- Attendees can restart their own lab VM from the portal (with confirmation), or start it if it is stopped. The console reconnects automatically once the VM accepts RDP again.
- A per-seat cooldown on restart and start, and an audit log line for every VM action.
- A custom **Lab VM Operator** role (read, start, restart only) for the portal identity.
- `REFRESH_IDENTITIES=false` redeploys without touching lab accounts, Temporary Access Passes or access codes.

## [1.1.0] - 2026-11-06

### Added

- Ubuntu desktop lab VMs with XFCE, Google Chrome and private RDP through Guacamole.
- A guided terminal command to try before creating a Foundry agent.
- A floating version badge on the login and lab screens.
- A one-seat test mode using an existing Entra account without issuing or changing credentials.
- `GRAPH_ACCESS_TOKEN` support so Temporary Access Passes can be issued when Azure CLI lacks the Graph permission.
- Retries TAP issuance while newly created lab users replicate in Entra ID.

### Fixed

- Native file paths and Azure CLI output handling when deploying from Git Bash on Windows.
- Clarified that Windows Server OS pricing does not include general-purpose attendee RDS access licensing.
- Resolved downloadable portal dependencies for reproducible container builds.
- Preserved reused Entra accounts when tearing down a test deployment.

## [1.0.0] - 2026-11-06

### Added

- Baseline Windows lab portal with streamed desktops, guided instructions and Foundry checks.
