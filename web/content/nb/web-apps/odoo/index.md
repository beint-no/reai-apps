---
title: "Odoo og regnskapsintegrasjon"
seoTitle: "Odoo-fakturaer til ReAI | Gratis integrasjon"
description: "Importer utstedte norske fakturaer og kreditnotaer fra Odoo til ReAI med original PDF, linjebeløp og MVA. Gratis og åpen kildekode."
summary: "Bokfør utstedte fakturaer og kreditnotaer fra Odoo i ReAI med original PDF."
industry: operations
webAppUrl: /app/odoo/
sourcePath: web/worker/apps/odoo/
highlights:
  - "Bruker JSON-2-API-et i Odoo 20"
  - "Kontrollerer beløp og norske MVA-koder før bokføring"
  - "Lagrer original PDF fra Odoo sammen med fakturaen"
---

## Hva overføres til ReAI?

Odoo utsteder fakturaen eller kreditnotaen. I ReAI velger du en periode, kontrollerer resultatene og bokfører hvert dokument. Importen beholder fakturanummer, valuta, nettobeløp, MVA-beløp og original PDF. ReAI kan bevare bokførte linjebeløp også når Odoo bruker fire desimaler i enhetsprisen. ReAI bruker sin egen valutakurs på fakturadatoen ved omregning.

Du kan importere for ett norsk Odoo-selskap om gangen. Importen bruker norske MVA-koder for salg og standard salgskontoer i ReAI. Fakturaer som mangler PDF eller har en MVA-kombinasjon som ikke støttes, får en forklaring i forhåndsvisningen. Match innbetalinger og knytt kreditnotaer til fakturaene i ReAI. Håndter innkjøpsbilag og lager i egne arbeidsflyter.

## Slik kobler du Odoo til ReAI

1. Bruk Odoo 20 med norsk regnskapsoppsett. På Odoo Online krever API-tilgang Custom-abonnementet.
2. Bruk en Odoo-bruker med lesetilgang til selskapets fakturaer og vedlegg. Opprett en nøkkel under **Preferences → Account Security → New API Key** og kopier den.
3. Finn den numeriske ID-en til det norske selskapet i Odoo. Aktiver utviklermodus, åpne selskapet og velg **View Metadata** i utviklermenyen.
4. Åpne integrasjonen og velg samme selskap i ReAI. Fyll inn Odoo-adressen, selskaps-ID-en, API-nøkkelen og fakturadatoene. Oppgi databasenavnet hvis adressen brukes av flere databaser.
5. Kontroller selskapsnavn og beløp. Velg **Import and book** for hvert dokument.

Appen bruker API-nøkkelen fra skjemaet i den aktive økten. Integrasjonen har ingen tidsplan eller lagret Odoo-tilkobling.
