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
