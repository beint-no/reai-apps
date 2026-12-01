---
title: "Svenn-integrasjon for ReAI"
description: "Kontroller godkjente timer fra Svenn og importer dem til Timelister i ReAI."
summary: "Importer godkjente timer fra en Svenn-rapport lagret som CSV."
industry: operations
webAppUrl: /app/svenn/
sourcePath: web/worker/apps/svenn/
highlights:
  - "Prøv eksempeldata før du kobler til et selskap"
  - "Kontroller daglige timer per ansatt og prosjekt"
---

## Importer godkjente timer

1. Eksporter en detaljert timelisterapport fra Svenn til Excel. Ta med **Dato**, **Ansatt**, **Godkjent** og **Totalt antall timer**. Bruk hele dager for hver ansatt. Ta med **Prosjekt** og **Notater** hvis du vil bruke de feltene.
2. Lagre arket som CSV. Bruk eksempel-CSV-en som mal hvis rapporten har et annet oppsett.
3. Åpne integrasjonen, koble til selskapet og forhåndsvis CSV-filen. Kontroller ansatte, prosjekter og timer per dag før du lagrer radene du vil ha med.

For å lage ordreutkast kan du fylle ut kunde, fakturastatus og kontrollert beløp i NOK uten mva. i **Kunde**, **Fakturert** og **Beløp eks. mva**. Kontroller ordreutkastet og standard mva-kode i ReAI før fakturering.

Integrasjonen er utviklet av ReAI, som har ansvar for den. Svenn har ikke gjennomgått eller kvalitetssikret integrasjonen.
