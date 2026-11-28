---
title: "Integrasjon mellom Revolut Business og regnskap"
seoTitle: "Integrasjon mellom Revolut Business og ReAI: kortkjøp til regnskap"
description: "Hent kortkjøp, refusjoner og gebyrer fra Revolut Business API, velg MVA per linje og lag ett bilag til kontroll i ReAI mot bankkontoen for Revolut. Gratis og åpen kildekode."
summary: "Hent fullførte kortkjøp og refusjoner i NOK fra Revolut Business for en periode og lag ett balansert bilag til kontroll i ReAI."
industry: operations
webAppUrl: /app/revolut/
sourcePath: web/worker/apps/revolut/
highlights:
  - "Leser kortkjøp og gebyrer fra Revolut Business API med din egen API-nøkkel"
  - "Foreslår MVA og konto fra utleggene i Revolut, og du kan endre dem per linje"
  - "Lager et bilag til kontroll med sperre mot dobbel føring"
---

## Dette kommer over i ReAI

Integrasjonen henter fullførte kortkjøp, refusjoner av kortkjøp og gebyrer i NOK for perioden du velger. Hvert kjøp føres på kostnadskontoen for linjen, hver refusjon krediteres samme konto, og hvert gebyr føres på `7770`. Transaksjonene dateres etter dagen kjøpet ble gjort, norsk tid, slik at to perioder etter hverandre aldri overlapper. Motposten er kontoen for Revolut-kontoen i ReAI, for eksempel `1925`.

| Linje | Konto i ReAI |
| --- | --- |
| Kortkjøp | Kostnadskontoen for linjen, for eksempel `6800` |
| Refusjon av kortkjøp | Kredit på kostnadskontoen for linjen |
| Gebyr fra Revolut | `7770` |
| Motpost | Kontoen for Revolut-kontoen, for eksempel `1925` |

## MVA per linje

I forhåndsvisningen har hver linje et felt for kostnadskonto og et valg for inngående MVA. MVA er valgfritt: linjer uten MVA føres med kode `0`.

Hvis dere registrerer utlegg i Revolut Expenses, foreslår integrasjonen MVA-kode ut fra MVA-satsen på utlegget, og kontoen ut fra regnskapskategorien når koden har fire sifre. Et utlegg som er delt på flere satser eller kategorier, blir én linje per del. En refusjon får samme forslag som det opprinnelige kjøpet. Du kan endre alt før du oppretter bilaget.

Beløpet føres inkludert MVA, og ReAI skiller ut den inngående MVA-en. En refusjon med MVA-kode reverserer MVA-en. Omvendt avgiftsplikt for tjenester kjøpt fra utlandet setter du i ReAI når du legger ved kvitteringen. Transaksjoner i andre valutaer enn NOK hoppes over.

## Slik kommer du i gang

1. Åpne API-konsollet på **developer.revolut.com/console**, velg **API keys** og klikk **New**. Gi nøkkelen tilgangen **Accounts → Transactions → Read**, og **Expenses → Expenses → Read** hvis du vil ha MVA-forslag fra utleggene.
2. Lagre API-nøkkelen og den private signeringsnøkkelen (`private.pem`) som konsollet lager.
3. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
4. Lim inn API-nøkkelen og innholdet i `private.pem`, velg periode og kontoer, og hent transaksjonene.
5. Kontroller konto og MVA for hver linje, kryss av for bekreftelse og opprett bilaget.

Nøklene brukes bare til denne ene forespørselen og lagres aldri.
