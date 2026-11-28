---
title: "Integrasjon mellom Mystore og regnskap"
seoTitle: "Integrasjon mellom Mystore og ReAI: produkter og ordrer"
description: "Opprett produkter fra Mystore i ReAI, overfør fakturaordrer med riktig MVA-kode og bokfør forhåndsbetalte ordrer som ett bilag per dag. Gratis og åpen kildekode."
summary: "Hent produkter og ordrer fra valgt dato fra Mystore API og overfør dem til ReAI."
industry: ecommerce-logistics
webAppUrl: /app/mystore/
sourcePath: web/worker/apps/mystore/
highlights:
  - "Leser produkter og ordrer fra Mystore API med en personlig tilgangsnøkkel"
  - "Oppretter produkter som mangler i ReAI, sammenlignet på varenummer"
  - "Lager en ordre i ReAI per fakturaordre med sperre mot dobbel føring"
  - "Samler ordrer betalt i kassen til ett bilag per dag mot mellomkontoen"
---

## Dette kommer over i ReAI

Integrasjonen henter produktene med varenummer og ordrene fra datoen du velger fra Mystore API. Du velger selv hva som skal opprettes i ReAI.

| Fra Mystore | I ReAI |
| --- | --- |
| Produkt med varenummer | Produkt med samme varenummer og pris eks. MVA |
| Ordrelinjer | Ordrelinjer med pris eks. MVA og utgående MVA-kode for satsen i Mystore |
| Frakt, gebyrer og rabatter | Egne ordrelinjer med MVA-satsen fra Mystore |

Betalingsmåten på ordren bestemmer hva som skjer. Ordrer med betalingsmåte som inneholder ordene du oppgir (som standard `faktura, invoice`), og ordrer uten betalingsmåte, blir ordrer i ReAI som du fakturerer derfra. Andre ordrer, for eksempel Klarna, Vipps eller kort, er betalt i kassen og samles i ett bilag per dag:

* Debet mellomkontoen (`1580` som standard) per betalingsmåte med ordretotalen.
* Kredit salgsinntekt per mva-sats inkludert mva (`3000`, `3010`, `3020` eller `3100`), slik at ReAI skiller ut mva.
* Øreavvik føres på `7790`.

Dager tilbys først når de er over. Krediterte og kansellerte ordrer holdes utenfor bilaget, og en ordre der linjene ikke stemmer med totalen, stopper dagen. Bilaget merkes for kontroll, og samme dag føres aldri to ganger. Lar du feltet for betalingsmåter stå tomt, blir alle ordrer ordrer i ReAI som før.

Ordren knyttes til kunden i ReAI med samme e-post eller navn. En ordre tilbys bare når linjene summerer seg til ordretotalen i Mystore, og hver ordre kan bare overføres én gang. Kansellerte, returnerte og krediterte ordrer vises, men tilbys ikke.

## Slik kommer du i gang

1. Logg inn på [auth.mystore.no](https://auth.mystore.no/login) med butikknavn og administratorbrukeren din.
2. Åpne **Personal Access Tokens**, velg **Create New Token** og gi tokenet tilgangene `products:read` og `orders:read`. Kopier tokenet, det vises bare én gang.
3. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
4. Fyll inn butikknavn, token, ordredato, betalingsmåter som skal faktureres og mellomkonto, og skann butikken. Opprett produktene som mangler, overfør fakturaordrene og lag bilagene for dagene som er betalt i kassen.

Tokenet brukes bare til skanningen og lagres aldri.
