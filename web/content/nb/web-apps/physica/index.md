---
title: "Månedsoppgjør fra Physica Web"
seoTitle: "Physica Web og ReAI | Gratis regnskapsintegrasjon for fysioterapeuter"
description: "Før månedens omsetning og innbetalinger fra Physica Web som ett bilag i ReAI. Kontroller endringen i utestående uten å laste opp pasientopplysninger."
summary: "Lag ett bilag fra månedsrapportene i Physica Web. Sammenlign fakturert beløp med innbetalinger og se endringen i utestående."
industry: operations
webAppUrl: /app/physica/
sourcePath: web/worker/apps/physica/
highlights:
  - "Bruk summer fra Physica Web uten å laste opp rapportene"
  - "Skill behandling unntatt mva fra varesalg med 25 % mva"
  - "Forhåndsvis bilaget før du bokfører i ReAI"
---

## Fra rapport til bilag

Åpne **Innstillinger → Rapporter** i Physica Web og [hent rapportene for en avsluttet måned](https://help.physica.no/nb/articles/476140-slik-genererer-du-regnskapsrapporter). Bruk omsetning, innbetalinger og utestående. Velg **Try a sample** i appen hvis du vil se et eksempel først.

1. Velg måned. Fyll inn behandling, varesalg inkludert mva, kontantbetalinger og øvrige innbetalinger i kroner. Bruk fakturadato for salg og betalingsdato for innbetalinger, også når fakturaen er fra en tidligere måned.
2. Koble til riktig foretak i ReAI. Velg **Preview voucher** og sjekk at utestående ved månedens start pluss salg minus innbetalinger stemmer med utestående ved månedsslutt.
3. Velg to ulike underkontoer på 1579 for fordringer og betalingsoppgjør. Opprett dem i ReAI først hvis de mangler. Når du bekrefter og bokfører, føres bilaget i hovedboken med dato siste dag i måneden og merkes for kontroll.

Behandling unntatt mva føres på 3220 med mva-kode 6 og varesalg på 3000 med kode 3. Kontanter føres på 1900. Avstem øvrige innbetalinger mot banken via underkontoen for betalingsoppgjør. Før gebyrer separat.

## Hva dekker løsningen?

Appen er laget for Physica Web og foretak som fører regnskap i NOK. Den støtter ikke Physica Desktop eller automatisk overføring når en periode låses. Sjekk kreditnotaer, delbetalinger og refusjoner særskilt. Unngå dobbeltføring hvis en annen integrasjon allerede har ført salget.

## Prøv API-et med testdata

Automatisk utfylling er en pilot. Du kan bare forhåndsvise tallene fra API-et. Velg **Clear pilot data** for å gå tilbake til manuell registrering. Bruk bare en testklinikk med fiktive data. Hvis du har tilgang til **Apps → API**, opprett et personlig token med kun lesetilgang til fakturaer (invoices-read). Nettleseren leser fakturahistorikken direkte fra Physica. Bare måned og summer sendes til appen for forhåndsvisning. Del aldri tokenet på e-post.

Vi har ikke verifisert tilgangen med en innlogget Physica-klinikk. Bruk rapportene hvis API-et er utilgjengelig eller tallene avviker. Hold navn, journaltekst og andre pasientopplysninger utenfor ReAI.
