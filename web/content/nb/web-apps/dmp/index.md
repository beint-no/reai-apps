---
title: "DMP-rapportering for apotek"
seoTitle: "Fra apotekregnskap til rapportgrunnlag for DMP | ReAI Apps"
description: "Se gjennom underkontoer for apotek og lag rapportgrunnlag for 2026 fra hovedboken i ReAI. Kontroller ufordelte beløp og last ned tallene som CSV."
summary: "Opprett underkontoer for apotek og avstem rapportgrunnlaget for 2026 mot hovedboken i ReAI."
industry: operations
webAppUrl: /app/dmp/
sourcePath: web/worker/apps/dmp/
highlights:
  - "Velg underkontoer for salg, varekjøp og bestyrerlønn"
  - "Fordel uavklarte beløp på poster og last ned grunnlaget som CSV"
  - "Signer den ferdige PDF-en elektronisk og følg opp revisors signatur"
---

## Klargjør tallene for 2026

1. Prøv eksempelet eller koble til et selskap som fører regnskap i NOK for ett apotek i kalenderåret. Rapporten krever lesetilgang til regnskapet. Du trenger skrivetilgang for å opprette underkontoer.
2. Sammenlign forslagene med eksisterende kontoer og avklar føringen med revisor. Velg bare underkontoene du trenger. Standardkontonumrene og tidligere bilag forblir uendret.
3. Lag rapportgrunnlaget, kontroller ufordelte beløp og avstem varelageret. Se [gjeldende veiledning fra DMP](https://www.dmp.no/tilvirkning-import-og-salg/apotekokonomi/regnskapsrapportering-for-apotek).

## Signer regnskapsblanketten

Bruk den offisielle blanketten for regnskapsåret som slutter 31. desember 2026 når DMP publiserer den. Sjekk regnskapsåret i selve blanketten. Fyll ut apotekopplysninger, salgsfordeling og eventuell netthandel. Behold Excel-filen og eksporter alle aktuelle ark til én usignert PDF med informasjonsarket først.

### Signer i nettleseren

Velg **Sign in browser** for å signere med ditt eget signeringssertifikat i PKCS#12-format (.p12 eller .pfx) på en enhet du stoler på. La de nederste 12 mm på første side stå tomme. Filene og passordet blir på enheten. Appen legger inn en synlig bunntekst og signerer hele PDF-en. Kontroller navnet, signaturen og sertifikatet i en PDF-leser. Send denne kopien til revisor for egen signatur på første side. Den digitale signaturen går tapt ved ny eksport eller utskrift.

### Innhent begge signaturene via ReAI

Du trenger lese- og skrivetilgang til dokumenter. Velg **Manage signatures in ReAI**, oppgi konsesjonsnummeret og last opp PDF-en. Kontroller den lagrede kopien. Bare den som kan signere for apotekkonsesjonæren, skal bekrefte. ReAI registrerer da den innloggede brukerens elektroniske signatur med én gang og sender en egen invitasjon til revisor. Sjekk at e-posten ble sendt, og last ned PDF-en når revisor har signert.

ReAI viser e-postadresser og tidspunkt for signering i PDF-en. Løsningen bruker verken BankID eller sertifikatbasert signatur. Avklar metoden med revisor, kontroller begge signaturene på første side og send selv PDF-en og Excel-filen til DMP.
