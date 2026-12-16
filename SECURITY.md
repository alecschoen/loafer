# Security

Loafer is a web browser, so a security problem in it can reach everything you
do on the web. Thank you for taking the time to report one.

## Reporting a problem

**Please don't open a public issue for a security problem.** Email
**hi@alec.shoes** instead, with:

- what the problem is, and what someone could do with it;
- how to reproduce it: the steps, or a page that shows it;
- Loafer's version, from Settings › About (it names the Chromium version too);
- your operating system.

Loafer is a personal project, so I'll answer as soon as I have the chance.

## What to report here

- **Loafer's own code**: the sidebar, spaces, the command bar, Settings, the
  ad blocker, sync and its meeting point (`server/sync`), and anything else
  under `overrides/`.
- **Loafer's changes to Chromium**: the patches and generators in this
  repository.

A problem in **Chromium itself**, one you can reproduce in Chromium or Chrome
too, is best reported to Chromium (<https://issues.chromium.org>, with its
security template), as its fix reaches Loafer with the next Chromium version.
If you're not sure which it is, send it here.

## Supported versions

Only the **latest release** gets fixes. Loafer moves to each new Chromium
stable version soon after ungoogled-chromium supports it, so Chromium's own
security fixes arrive with Loafer's releases.
