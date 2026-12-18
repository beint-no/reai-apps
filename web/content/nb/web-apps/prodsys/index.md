---
title: "Integrasjon mellom ProdSys og regnskap"
seoTitle: "ProdSys fakturaer til ReAI | Gratis integrasjon"
description: "Hent fakturaer fra ProdSys via API og importer dem i ReAI med fakturanummer, KID, linjer, MVA og kunde. Gratis og åpen kildekode."
summary: "Hent fakturaene du har utstedt i ProdSys, og importer dem i ReAI med samme nummer."
industry: operations
webAppUrl: /app/prodsys/
sourcePath: web/worker/apps/prodsys/
highlights:
  - "Leser utstedte fakturaer fra ProdSys API med en token du lager selv"
  - "Beholder fakturanummer, KID, valuta og MVA-sats fra ProdSys"
  - "Finner kunden i ReAI på organisasjonsnummer eller e-post, ellers opprettes den"
---

## Dette kommer over i ReAI

Integrasjonen henter fakturaene som er utstedt i ProdSys i perioden du velger. Hver faktura importeres i ReAI med fakturanummeret og KID fra ProdSys og bokføres av ReAI.

| Fra ProdSys | I ReAI |
| --- | --- |
| Utstedt faktura | Importert faktura med nummeret fra ProdSys |
| Faktura med negativ sum | Kreditnota |
| Fakturalinje | Ordrelinje uten MVA, med rabatt og MVA-kode for satsen |
| Kunde | Eksisterende kunde funnet på organisasjonsnummer eller e-post, ellers ny kunde |
| Betalingsdato og KID | Forfallsdato og betalingsreferanse |

Fakturaer der linjene ikke stemmer med totalen, blir stående i ProdSys med en forklaring. Innbetalinger føres i ReAI med bankavstemmingen.

Bruker du allerede eksporten fra ProdSys til et annet regnskapssystem, viser oversikten hvilke fakturaer som er eksportert. Importer dem bare hvis ReAI skal føre regnskapet.

## Slik kommer du i gang

1. I ProdSys åpner du **Kontakter**, **Ansatte** og legger til en ansatt for API, for eksempel «API Account».
2. Åpne **System**, **Bruker**, legg til den ansatte som aktiv bruker og gi rollen **Web API USER** og tilgang til fakturaer.
3. Sett en utløpsdato, klikk **Generate token** og kopier tokenet. Lagre brukeren.
4. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
5. Lim inn tokenet, velg periode og hent fakturaene.
6. Kontroller listen og klikk **Import invoice** for hver faktura.

Tokenet brukes bare til disse forespørslene og lagres aldri.
