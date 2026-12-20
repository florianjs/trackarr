# Security Policy

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Use **Security → Report a vulnerability** on this repository (GitHub private vulnerability reporting). Include:

- the Trackarr version (`package.json`, or the version shown in the admin panel)
- the steps to reproduce, with the request or the input that triggers the problem
- what an attacker gains

Reports stay private until a fix is released. You are credited in the release notes if you want to be.

## Supported versions

Fixes go into the latest release. Self-hosted instances should update with the commands shown in **Admin → Security → Version & Updates**.

## Security releases

A release that fixes a vulnerability is announced inside every instance: admins get a red banner until they update. Maintainers trigger it by putting the fixes under a `## Security` heading in the body of the release pull request (it becomes the release notes). Describe the impact, not the way to exploit it.

## What Trackarr protects against

The [threat model](https://florianjs.github.io/trackarr/guide/threat-model) lists what Trackarr protects against and what it leaves to the operator. A limit written there is not a vulnerability.

## What has been tested

Audits, attack tests and their results are published in the documentation: [Security Audits and Tests](https://florianjs.github.io/trackarr/guide/security-audits).
