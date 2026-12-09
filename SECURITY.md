# Security

Azure Lab Portal is a community-maintained sample, not an official Microsoft product.
Security reports for this repository are handled by its maintainer, not Microsoft support.
There is no guaranteed response time, security servicing commitment, or production-readiness guarantee.
Only the latest code on the default branch is considered for fixes.

## Reporting a vulnerability

**Do not report vulnerabilities through public issues or pull requests.**

Use [GitHub private vulnerability reporting](https://github.com/jon-soong-msft/azure-lab-portal/security/advisories/new)
to send a report privately to the maintainer. Include the affected commit or version, impact,
reproduction steps, and a minimal proof of concept using a disposable test environment.

Never include live passwords, activation codes, Temporary Access Passes, access tokens,
customer data, or identifying deployment information. Redact logs and screenshots before sharing them.
For vulnerabilities in third-party products or services, use the relevant vendor's reporting channel.

## Deployment responsibility

Read the [security notes and limitations](README.md#security-notes-and-limitations) before deploying.
Use a dedicated test subscription and tenant as appropriate, review the required privileged roles,
and remove lab resources and accounts when they are no longer needed. You are responsible for
your deployments, access controls, cloud costs, and compliance requirements.
