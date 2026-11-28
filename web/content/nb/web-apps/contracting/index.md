---
title: "Integrasjon mellom Contracting Works og regnskap"
seoTitle: "Contracting Works fakturaer til ReAI | Gratis integrasjon"
description: "Hent fakturaene fra Contracting Works via API og importer dem i ReAI med fakturanummer, linjer, MVA og kunde. Gratis og åpen kildekode."
summary: "Hent fakturaene Contracting Works har sendt i en måned og importer dem i ReAI med samme nummer."
industry: operations
webAppUrl: /app/contracting/
sourcePath: web/worker/apps/contracting/
highlights:
  - "Leser fakturaer fra Contracting Works Client API med integrasjonsbrukeren din"
  - "Beholder fakturanummer, linjer og MVA-sats fra Contracting Works"
  - "Finner eller oppretter kunden i ReAI og bokfører fakturaen"
---

## Dette kommer over i ReAI

Integrasjonen henter fakturaene som har fått fakturanummer i Contracting Works i måneden du velger. Hver faktura blir importert i ReAI med samme nummer og bokført.

| Fra Contracting Works | I ReAI |
| --- | --- |
| Faktura med nummer | Importert faktura med nummeret fra Contracting Works |
| Fakturalinje | Ordrelinje uten MVA, med MVA-kode for satsen |
| Kunde eller fakturamottaker | Eksisterende kunde funnet på organisasjonsnummer eller e-post, ellers ny kunde |
| Prosjekt og kundens referanse | Kommentar og referanse på fakturaen |

Tekstlinjer og summeringslinjer blir ikke tatt med. Kreditnotaer og fakturaer der linjene ikke stemmer med totalen, blir stående i Contracting Works. Før dem manuelt i ReAI. Innbetalinger avstemmer du mot banken i ReAI.

## Slik kommer du i gang

1. Be integrasjonsteamet i Contracting Works om en integrasjonsbruker for selskapet ditt. Du får en subject ID og en API-nøkkel.
2. Klient-ID står i adressen når du er logget inn i Contracting Works, etter `/client/`.
3. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
4. Fyll inn klient-ID, subject ID, API-nøkkel og måned, og hent fakturaene.
5. Kontroller beløpene og klikk **Import invoice** for hver faktura.

Nøkkelen brukes bare til disse forespørslene og lagres aldri.
