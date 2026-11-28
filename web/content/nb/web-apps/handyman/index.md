---
title: "Integrasjon mellom Handyman og regnskap"
seoTitle: "Handyman serviceordrer til ReAI | Gratis integrasjon"
description: "Bokfør fakturaer og kreditnotaer fra Handyman i ReAI, eller hent fullførte serviceordrer med timer og materiell som ordrer og timer."
summary: "Bokfør fakturaer fra Handyman i ReAI, eller legg inn fullførte serviceordrer som ordrer og timer."
industry: operations
webAppUrl: /app/handyman/
sourcePath: web/worker/apps/handyman/
highlights:
  - "Bruker Handyman API på deres egen Handyman-server"
  - "Bokfører fakturaer og kreditnotaer med fakturanummer, KID og forfall fra Handyman"
  - "Summerer timer, arbeid og materiell per fullført ordre"
  - "Fastpris på ordren brukes når den er satt"
---

## Overfør serviceordrer fra Handyman til ReAI

Handyman fra GSGroup har et REST API som kjører på kundens egen Handyman-server. Integrasjonen henter ordrer som er fullført i perioden, summerer timer fra lønnsarter med enhet timer, og regner ordreverdien ut fra kundepris på arbeid og materiell eller fra fastprisen. Du kan legge ordren inn som ordre i ReAI og føre timene på en ansatt. Ordrer og timer som allerede er sendt til ReAI, blir gjenkjent og ikke opprettet på nytt. Har Handyman mange fullførte ordrer i perioden, velger du en kortere periode.

## Bokfør fakturaer fra Handyman

Fakturerer dere fra Handyman, kan integrasjonen hente fakturaene og kreditnotaene for en periode og bokføre dem i ReAI med samme fakturanummer, KID og forfallsdato. Hver faktura blir én linje med beløp eks. mva, mva og øreavrunding fra Handyman, ført på konto `3000` (eller `3100` uten mva) med riktig mva-kode. ReAI sender ikke fakturaen til kunden på nytt, og betalingene avstemmes mot banken i ReAI.

Kunden finnes i ReAI på organisasjonsnummer, e-post eller navn, ellers opprettes den. Fakturaer som Handyman allerede har eksportert til et annet regnskapssystem, hoppes over med mindre du krysser av for dem. Fakturaer med flere mva-satser, rentenotaer og gebyrnotaer bokføres for hånd. En faktura blir aldri bokført to ganger.

## Slik setter du opp Handyman mot ReAI

1. Åpne **Handyman ControlCenter**, gå til fanen **Integration**, skriv inn en API-nøkkel og et navn for integrasjonen og klikk **Apply**.
2. Installer og start tjenesten **HandymanAPI** under **Services** som beskrevet i [GSGroup support](https://support.gsgroup.no/hc/en-us/articles/17674524711441).
3. Be IT-partneren deres gjøre API-et tilgjengelig over https fra internett med et eget sertifikat, se [veiledningen for ekstern tilgang](https://support.gsgroup.no/hc/en-us/articles/17762953047953).
4. Klikk **Åpne integrasjon**, koble til ReAI og legg inn https-adressen til API-et, API-nøkkelen og klientnummeret fra ControlCenter.
5. Kontroller ordrene og klikk **Stage order** eller **Log hours**, eller hent fakturaene under **Import invoices issued in Handyman** og klikk **Import invoice**.
