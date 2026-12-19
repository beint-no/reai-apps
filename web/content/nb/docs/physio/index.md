---
physioGuide: true
title: Slik tester du journalføring i ReAI Physio
seoTitle: Journalnotat i fysioterapi – eksempel og eksport | ReAI Physio
description: Følg en fiktiv knepasient gjennom fire konsultasjoner. Se hvordan du fører et notat, retter det og henter ut månedstall uten pasientnavn.
summary: Test med Nora Vik og de tre andre fiktive pasientene i appen. Bruk bare oppdiktede opplysninger.
---

## Åpne demoen

[Last ned ReAI Physio](/desktop/physio/). På Mac åpner du DMG-filen og drar appen til Programmer. På Windows pakker du ut hele ZIP-filen og åpner ReAI.Physio.exe. Windows-versjonen er usignert. Behold sikkerhetsinnstillingene hvis Windows blokkerer den.

## Før et journalnotat

1. Velg Nora Vik. Åpne forrige time under **Visit** og finn målet for kneet. Gå tilbake til **Draft**.
2. Velg verdier fra 0 til 10 for smerte og funksjon. Trykk på samme tall igjen for å fjerne verdien.
3. Beskriv aktivitet, undersøkelse, vurdering og videre plan. Prøv å endre hvor langt Nora går i trappen.
4. Velg betalingsmåte og kontroller eksempelbeløpene i hele kroner. **Finalize visit** låser notatet og beløpene. Du kan legge til en datert kommentar med **Add note**.
5. Velg **New visit** for en ny halvtime eller **Reschedule** for å flytte et utkast. Du kan ha ett utkast per pasient.

## Kontroller eksporten

**Monthly summary** viser avsluttede timer i behandlingsmåneden. Eksempelet regner betaling som mottatt ved besøket med mindre du velger **Outstanding**. Helfo-beløp vises som en egen fordring. Velg **Export totals as CSV** og åpne filen i et regneark. Den inneholder bare måned, kategori og beløp.

**Export journal** lager en ukryptert JSON-fil med alle eksempelnotatene. Endringene i appen lagres kryptert på maskinen. Du kan ikke lese eksportfilene inn igjen i demoen. **Reset demo** erstatter alle lokale endringer med nye eksempler.

## Prøv et eget arbeidsområde

Fra versjon 0.1.1 kan du velge **Private practice** i sidemenyen. Her starter du med en tom journal for én behandler. Test med oppdiktede opplysninger. Eksempelpasientene, timeboken og månedsoversikten ligger i den separate demoen.

1. Fyll inn et fiktivt behandlernavn, HPR-nummer, klinikk og kontaktinformasjon. Velg en unik passfrase på minst 16 tegn. Oppbevar den sikkert og adskilt fra kopiene. Vi kan ikke gjenopprette passfrasen.
2. Velg **Backup folder** på en separat, beskyttet disk. Bekreft tilgangen og velg **Create workspace**. Tilgangen må vurderes på nytt etter ett år. Navn og autorisasjon er selvoppgitt.
3. Velg **Direct care** og **Register patient**. Bruk en unik testkode. Skriv et notat med **Insert template**. Kontroller at utkastet er lagret før du går videre. **Sign note** låser notatet med navn og tidspunkt.
4. Velg **Patient rights** under **Purpose** og åpne pasienten igjen. Registrer forespørselen og grunnlaget. Velg **Append signed correction** for å rette en feil. Originalen er fortsatt synlig. Registrer avslag med begrunnelse og informasjon om klageadgang.
5. Test **Restrict access**. Da skal **Direct care** avvises. Gå tilbake til **Patient rights** for å vurdere sperren. Sletting krever en særskilt vurdering. Den gjelder bare den valgte oppføringen i den aktive filen. Eldre kopier, avgjørelser og utleveringer må håndteres separat.

**Access log** viser hvem som åpnet journalen, formålet, hvilke opplysninger det gjaldt og tidspunkt i UTC. Kontroller identitet, fullmakt og innhold før du lagrer en kopi av signerte notater eller tilgangsloggen. Tekstfilen er ukryptert. Bruk et beskyttet lagringssted og registrer mottaker, omfang, tidsrom og grunnlag ved utlevering.

## Test gjenoppretting

Hver lagring oppdaterer dagens krypterte RPHY-fil. Eldre dagskopier beholdes. Bruk **Audit & recovery** og **Verify backup** for å sjekke lesbarheten. Prøv deretter **Restore backup** i et tomt arbeidsområde på en annen maskin med samme passfrase og en ny, tom mappe for sikkerhetskopier. Kontroller siste notat, rettelser, sperrer og logg. Gjenopprett aldri en eldre kopi til ordinær bruk uten å avstemme senere endringer og slettinger.

Koble til sikkerhetskopien før du åpner journalen. Hvis lagring feiler, kontroller diskplass og tilkobling før du fortsetter. **Lock now** låser området. Det låses også etter fem minutter uten aktivitet. Ulagrede endringer kan gå tapt ved feil.

Dette er en utprøvingsversjon. Behold journalsystemet du bruker i klinikken. Appen verifiserer ikke HPR, sender ikke Helfo-krav og har ingen kobling til Helsenettet, Physica eller ReAI.
