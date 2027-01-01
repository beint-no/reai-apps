---
title: Dokumentasjon og integrasjonsguide
seoTitle: ReAI Integrasjonsguide | Gratis regnskapsintegrasjoner for Norge
description: Oversikt over innebygde koblinger (inkl. Kravia inkasso) og gratis integrasjoner for betaling, nettbutikk, kasse, salong, klinikk, boligforvaltning, HR og CRM.
summary: Alt du trenger for å koble betalingsløsninger, nettbutikker, kasser, salonger, klinikker, boligforvaltning, HR og CRM til ReAI helt uten tilleggsgebyr.
eyebrow: DOKUMENTASJON OG GUIDER
---

## Innebygde integrasjoner vs. gratis apper på apps.reai.no

I mange norske regnskapssystemer må bedrifter betale flere hundre kroner i måneden per integrasjon, eller kjøpe eksterne integrasjonsbroer. I ReAI er integrasjonene inkludert gratis i to lag:

- **Innebygd i ReAI:** Bankintegrasjon, Altinn (MVA, A-melding, årsoppgjør), EHF/Peppol, eFaktura, **Kravia helautomatisk inkasso**, Shopify, WooCommerce, Adyen, Bring, PostNord og DHL kjører direkte i `app.reai.no`.
- **Gratis apper på apps.reai.no:** [Nettappene](/web-apps/) kobler ReAI til betaling, kasse, nettbutikk, håndverk, CRM, HR, klinikker, arrangementer og eiendom. Du finner dem også [etter bransje](/industries/). [Mac- og Windows-appene](/desktop/) jobber direkte med skrivere, skannere og overvåkede mapper.

## Sikkerhet og tilgangskontroll

* Passordet ditt til ReAI forlater aldri `app.reai.no`.
* Nettapper kobler til via nettlesergodkjenning og lagrer økten i en AES-256-GCM-kryptert `HttpOnly`-informasjonskapsel på `apps.reai.no`.
* API-nøkler til tredjeparter brukes kun for den enkelte forespørselen og lagres aldri i database eller nettleser.
* Tilganger kan tilbakekalles når som helst i brukerprofilen din i ReAI.

## Utvikle din egen integrasjon

ReAI har et komplett, åpent REST-API dokumentert på `https://app.reai.no/agentsapi/public/ui`. Alle integrasjonene på denne siden bruker [ReAI Open Source License](https://github.com/beint-no/reai-apps/blob/main/LICENSE).
