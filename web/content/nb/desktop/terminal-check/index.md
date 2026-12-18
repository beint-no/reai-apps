---
title: "Terminal Check for Mac og Windows"
seoTitle: "ReAI Terminal Check for Mac og Windows"
description: Sjekk om en testterminal når kassen på lokalnettet. Prøv en simulert betaling uten å belaste et kort.
summary: Prøv simulatoren til Nexi, sjekk forbindelsen til kassen eller øv på betaling uten nett.
industry: payments
appId: terminal-check
sourcePath: apple/terminal-check
highlights:
  - "Prøv kjøp og refusjon i kroner med simulatoren for Nexi SmartPOS"
  - "Kjør en lokal test uten terminal eller ReAI-konto"
  - "Lytt i ett minutt etter tilkobling fra terminalens IP-adresse"
  - "Prøv en godkjent betaling, en avvisning eller et svar som uteblir"
windowsAppId: terminal-check-windows
windowsSourcePath: windows/terminal-check
---

## Prøv et testkjøp

Velg **Nexi simulator** og [opprett en simulator hos Nexi](https://developer.npay.eu/nexi-pos-api/docs/getting-started/). Kopier JSON-blokken og klikk på **Paste JSON and connect**. Hold innholdet hemmelig. Velg et scenario, klikk på **Test purchase** og se gjennom resultatet. Bekreft eller avbryt testen. Prøv **Full refund** etter et bekreftet kjøp.

I simulatormodus sender appen forespørslene direkte til Nexi og beholder påloggingsopplysningene i minnet. Den lagrer opplysninger om uavsluttede tester lokalt så du kan fortsette med samme simulator. **RS-232** viser serieporter uten å åpne dem. **Cloud connectivity** sjekker sikker nettverkstilgang til en valgt leverandør. Ingen av testene identifiserer eller kobler til en fysisk terminal.

## Før du kobler til en testterminal

Velg utstyr i menyen eller start med **Run self-test**. Du trenger ingen ReAI-konto. Testene for Ethernet og serieport sjekker bare forbindelsen.

**Nets SmartPOS** er en egen pilot for P300 og N950. En [server du stoler på](https://github.com/beint-no/reai-apps/tree/main/tools/terminal-check) klargjør hver ordre. En tilkoblet terminal i produksjon kan belaste kort og refundere ekte penger. Start med en simulator. Piloten registrerer ikke salg i ReAI.

**Receipt printer** sjekker en egen nettverksskriver på TCP-port 9100. Velg **Check printer** for å lese status for deksel, kniv og papir hvis ESC/POS-skriveren støtter det. Testen bruker ikke papir.

**Cash drawer** tester sensoren i en kassaskuff via en egen nettverksskriver. Testen kan ikke sperre salg eller journalføre skuffeåpninger.

## Test forbindelsen til kassen

Velg **Ethernet**. Bruk bare en egen testterminal som kobler seg til kassen over TCP. Ta vare på de opprinnelige kasseinnstillingene (ECR). Velg datamaskinens lokale adresse, legg inn terminalens IP-adresse og bruk samme ECR-port begge steder. Trykk på **Start listening** og sett kasseadressen og porten på testterminalen til verdiene i appen. Tilbakestill innstillingene etterpå.

Appen lukker forbindelsen med en gang. Terminalen kan derfor fremdeles melde at den venter på kassen. **Copy report** tar med IP-adressene og porten. Sjekk rapporten før du deler den.
