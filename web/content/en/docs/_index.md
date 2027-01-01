---
title: "Integration & API documentation"
seoTitle: ReAI Integration Docs | Free Norwegian Accounting Integrations
description: Overview of ReAI's built-in connectors (including Kravia inkasso) and free web integrations across payments, ecommerce, POS, salons, clinics, property, HR and CRM.
summary: Everything you need to connect payments, ecommerce stores, POS registers, trades, salons, clinics, property, CRM and HR to ReAI at zero add-on cost.
eyebrow: "DOCUMENTATION & GUIDES"
---

## Built-in vs. ReAI Apps integrations

Many Norwegian accounting systems charge monthly add-on fees per connector or require paid middleware for basic integrations. ReAI includes both layers free with your account:

- **Built into ReAI:** Norwegian bank sync, Altinn (VAT, A-melding, annual accounts), Peppol/EHF, eFaktura, **Kravia automated debt collection (inkasso)**, Shopify, WooCommerce, Adyen, Bring, PostNord and DHL run natively inside `app.reai.no`.
- **Free apps on apps.reai.no:** the [web apps](/web-apps/) connect payments, POS, ecommerce, trades, CRM, HR, clinics, events and property systems; you can also browse them [by industry](/industries/). The [Mac and Windows apps](/desktop/) work directly with printers, scanners and watched folders.

## How authentication and security work

* Your ReAI password never leaves `app.reai.no`.
* Web apps connect via ReAI browser approval and keep the session inside an AES-256-GCM encrypted `HttpOnly` cookie on `apps.reai.no`.
* External provider credentials are used only for the single on-demand HTTPS request and are never stored in cookies or a database.
* You can revoke any connection immediately from your ReAI profile.

## Build your own integration

ReAI exposes a complete REST API at `https://app.reai.no/agentsapi/public/ui`. Every integration on this site uses the [ReAI Open Source License](https://github.com/beint-no/reai-apps/blob/main/LICENSE).
