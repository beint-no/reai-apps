---
title: "Integrasjon mellom OPERA Cloud og regnskap"
seoTitle: "OPERA Cloud dagsoppgjør til ReAI | Gratis integrasjon"
description: "Hent posteringene for én driftsdato fra Oracle OPERA Cloud via OHIP og lag ett balansert bilag til kontroll i ReAI med inntekt per MVA-sats og betalinger. Gratis og åpen kildekode."
summary: "Bokfør inntekter og betalinger fra OPERA Cloud for én driftsdato som ett bilag til kontroll i ReAI."
industry: payments
webAppUrl: /app/opera-cloud/
sourcePath: web/worker/apps/opera-cloud/
highlights:
  - "Leser posteringer med netto og MVA fra OHIP Cashiering Async API"
  - "Grupperer inntekt per transaksjonskode og MVA-sats, og betalinger per betalingskode"
  - "Lager et bilag til kontroll i ReAI, med sperre mot dobbel føring per dato"
---

## Dette kommer over i ReAI

Integrasjonen henter alle posteringer for én driftsdato fra OPERA Cloud og viser ett bilag. Ingenting bokføres før du har kontrollert forhåndsvisningen mot råbalansen i OPERA og opprettet bilaget.

| Fra OPERA Cloud | Konto i ReAI |
| --- | --- |
| Inntekt per transaksjonskode og MVA-sats | Kontoen du angir for koden, ellers `3000`, `3010`, `3020` eller `3100` etter sats, ført inklusive MVA |
| Betaling per betalingskode | Kontoen du angir for koden, ellers mellomkonto `1580` |
| Endring i reskontro for gjester og kunder | Kontoen du angir, standard `1570` |

ReAI deler hver inntektslinje i grunnlag og utgående MVA. Posteringer med en MVA-sats som ikke er norsk, stopper bilaget.

Integrasjonen virker bare med OPERA Cloud. Eldre OPERA 5 installert lokalt har ikke API.

## Slik kommer du i gang

1. Hotellet må ha OPERA Cloud Foundation, og Oracle må ha koblet kjeden til OHIP (Oracle Hospitality Integration Platform).
2. Gi brukeren rollen **DEVELOPERPORTALACCESS** i OPERA Cloud og logg inn i OHIP Developer Portal.
3. Åpne fanen **Environments**, klikk på miljøet og kopier gateway-adresse, client ID, client secret, enterprise ID og scope.
4. Registrer en applikasjon under **Applications**, abonner på Cashiering Async API og kopier applikasjonsnøkkelen.
5. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap. Fyll inn verdiene, hotell-ID og driftsdato, og eventuelt konto per transaksjonskode, for eksempel `1000=3020`.
6. Er jobben ikke ferdig, klikker du **Check again** etter noen sekunder. Kontroller bilaget mot råbalansen og opprett det.

Nøklene brukes bare til disse forespørslene og lagres aldri.
