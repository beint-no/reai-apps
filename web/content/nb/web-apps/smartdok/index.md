---
title: "Integrasjon mellom SmartDok og regnskap"
seoTitle: "Integrasjon mellom SmartDok og ReAI: attesterte timer til timelister"
description: "Hent attesterte timer fra SmartDok API til timelistene i ReAI, og legg inn fakturagrunnlag som ordrer. Gratis og åpen kildekode."
summary: "Hent attesterte timer fra SmartDok til ReAI Timelister, og fakturagrunnlag som ordrer i ReAI."
industry: operations
webAppUrl: /app/smartdok/
sourcePath: web/worker/apps/smartdok/
highlights:
  - "Leser attesterte timer fra SmartDok API med API-tilgangsnøkkel"
  - "Viser ansatt, prosjekt, underprosjekt og lønnsart før du fører noe"
  - "Fører hver linje som en timeregistrering på valgt ansatt og prosjekt i ReAI"
  - "Gjør fakturagrunnlag med timer, maskintimer og varer til ordrer i ReAI"
---

## Dette kommer over i ReAI

Integrasjonen henter attesterte timer fra SmartDok i valgt periode, høyst 93 dager om gangen. Også timer som allerede er sendt til lønn, kommer med. Fravær, tillegg, diett og maskintimer tas ikke med. Du kan begrense til én ansatt med navn eller ansattnummer. Antall timer er nettotimer etter pause når SmartDok oppgir dem.

Du fører linjene enkeltvis til ReAI Timelister på ansatten og prosjektet du velger. En linje som allerede er ført, blir ikke ført på nytt.

## Fakturagrunnlag til ordrer

Integrasjonen kan også hente fakturagrunnlagene i SmartDok for en periode. Hvert grunnlag blir en ordre i ReAI med radene fra SmartDok, som timer, maskintimer, varer og transport, slik fakturainnstillingene i SmartDok er satt opp. Prisene er eks. mva, og ReAI bruker mva-koden til kunden. Kunden finnes på kundenummer eller navn, ellers velger du en kunde. Utkast og krediterte grunnlag vises, men tilbys ikke. Har grunnlaget rabatt eller tillegg, får du et varsel om å justere ordren. Hvert grunnlag kan bare legges inn én gang, og du fakturerer ordren fra ReAI.

## Slik kommer du i gang

1. Logg inn i SmartDok som administrator og åpne **Company settings → API administration**. Lag en API-tilgangsnøkkel. Mangler menyvalget, må API-tilgang bestilles hos SmartDok.
2. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
3. Fyll inn nøkkelen og perioden, og velg ansatt og eventuelt prosjekt i ReAI.
4. Kontroller timene og klikk **Post to ReAI** på linjene du vil føre.
5. For fakturagrunnlag fyller du inn nøkkelen og perioden under **Stage SmartDok invoice bases as ReAI orders** og klikker **Stage order**.

Nøkkelen brukes bare til denne ene forespørselen og lagres aldri.
