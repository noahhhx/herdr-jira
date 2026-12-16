# Security policy

## Supported versions

Only the latest release receives security fixes. Upgrade to the newest tag
before reporting an issue.

## Reporting a vulnerability

Report privately through GitHub private vulnerability reporting:
<https://github.com/noahhhx/herdr-jira/security/advisories/new>

Please do not open a public issue or pull request for a vulnerability.

Include:

- the herdr-jira version and Herdr version
- what the issue is and its impact
- steps to reproduce, or a proof of concept
- any suggested fix

## What to expect

You get an acknowledgement within 7 days. After that I will confirm the issue,
work on a fix, and keep you updated. Fixes ship in a new release, with credit
to you in the advisory unless you prefer otherwise.

## Scope

In scope: how the mod reads and stores the Jira credentials file
(`credentials.json`), how it sends those credentials to Jira, and anything
that could leak them or run untrusted content, such as issue text rendered in
the UI or passed to an agent.

Out of scope: vulnerabilities in Herdr or Jira themselves. Report those to
their maintainers.
