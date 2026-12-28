// @ts-check
import { nb } from './nb.js';
/** @typedef {{name:string, fields:string[], repeat?:boolean, check?:boolean}} Block */
/** @param {import('./forms.js').Sheet} sheet @param {boolean} no */
export function sections(sheet, no) {
  /** @param {string} text */
  const tr = (text) => (no ? (nb[text] ?? text) : text);
  /** @type {Block[]} */
  const blocks = [];
  /** @param {string} title @param {string} labels @param {'check'|'repeat'|'plain'} [kind] */
  function add(title, labels, kind = 'plain') {
    /** @param {string} pair */
    function translate(pair) {
      return pair.split('/')[no ? 0 : 1] ?? pair;
    }
    blocks.push({
      name: translate(title),
      fields: labels.split('|').map(translate),
      check: kind === 'check',
      repeat: kind === 'repeat',
    });
  }
  add(
    'Prosjekt/Project',
    'Prosjektnummer/Project number|Anleggsadresse/Site address|Kunde/Customer|Virksomhet/Company|Utført av/Prepared by|Dato/Date',
  );
  const { id } = sheet;
  const residential = ['risk', 'inspection', 'declaration', 'low-risk'].includes(id);
  if (residential || ['circuits', 'cable', 'film', 'risk-assessment', 'pre-execution-risk'].includes(id)) {
    add(
      'Kunde og virksomhet/Customer and installer',
      'Kundens e-post/Customer email|Kundens telefon/Customer phone|Virksomhetens adresse/Business address|Organisasjonsnummer/Business number|Faglig ansvarlig/Professional supervisor|Virksomhetens e-post/Company email',
    );
  }
  if (residential || id === 'risk-assessment') {
    add(
      'Oppdrag/Assignment',
      'Omfang (prosjektering, utførelse)/Scope (design, installation)|Arbeidstype/Work type|Beskrivelse av arbeidet/Work description|Boligtype/Dwelling type|Matrikkel/Property reference|Boligmappa-nummer/Boligmappa ID|Målepunkt-ID/Metering point ID|Påbegynt/Start date|Ferdigstilt/Completion date|Forskrift/Regulation|Norm og utgave/Standard and edition',
    );
  }
  if (id === 'risk-assessment') {
    add(
      'Sjekkliste for risikovurdering/Risk checklist',
      'Er normgrunnlag og forskriftskrav avklart?/Are standards and regulatory requirements clarified?|Er tiltenkt bruk og brukergrupper vurdert?/Are intended use and user groups assessed?|Er eksisterende anlegg og kapasitet vurdert?/Are existing installation and capacity reviewed?|Er ytre påvirkninger og miljøforhold vurdert?/Are external influences and environment reviewed?|Er jording, utjevning og vern samordnet?/Are earthing, bonding and protection coordinated?|Er brann-, varme- og berøringsfare vurdert?/Are fire, thermal and shock hazards assessed?|Er spesielle rom, soner eller anleggsdeler vurdert?/Are special rooms, zones or areas assessed?|Er grensesnitt mot andre fag avklart?/Are interfaces with other trades coordinated?|Er tiltak, restrisiko og forutsetninger gjennomgått med kunde?/Are measures, residual risk and assumptions reviewed with customer?',
      'check',
    );
  }
  if (id === 'pre-execution-risk') {
    add(
      'Sjekkliste før utførelse/Pre-execution checklist',
      'Er prosjekteringsgrunnlag og dokumentasjon tilgjengelig?/Is design documentation available?|Er melding til nettselskap eller anleggseier avklart?/Is network operator or owner notification clarified?|Har utførende personell nødvendig kompetanse (FEK og FSE)?/Does personnel hold required qualifications?|Kan arbeidet utføres spenningsløst (FSE)?/Can the work be carried out de-energised?|Er frakobling, sikring mot innkobling og spenningsprøving planlagt?/Are isolation, lock-out and voltage testing planned?|Kreves godkjenning og tiltak for arbeid under spenning (AUS)?/Are live-work authorisation and safeguards required?|Er personlig verneutstyr (PVU) og isolert verktøy kontrollert?/Are PPE and insulated tools inspected?|Er måleinstrumenter kalibrert og kontrollert?/Are test instruments calibrated and checked?|Er skjulte kabler, rør og eksisterende kurser kartlagt?/Are concealed cables, pipes and circuits located?|Er arbeid i høyden, varme arbeider eller trange rom vurdert?/Are work at height, hot work or confined spaces assessed?|Er arbeidsområdet sikret mot uvedkommende og andre fag?/Is the work area secured against others?|Er førstehjelp, beredskap og stopp-kriterier gjennomgått?/Are first aid, emergency plans and stop criteria reviewed?',
      'check',
    );
  }
  if (id === 'risk' || id === 'low-risk') {
    add(
      'Planlegging og samordning/Planning and coordination',
      'Er melding til nettselskapet nødvendig?/Network operator notification needed?|Er normgrunnlaget avklart?/Standards identified?|Er tilknytningsmetoden avklart?/Connection method agreed?|Er planlagt bruk dokumentert?/Intended use documented?|Er grensesnitt med andre fag avklart?/Other trades coordinated?|Berøres eksisterende anlegg?/Existing installation affected?|Er eksisterende kapasitet vurdert?/Existing capacity reviewed?|Er ytre påvirkninger vurdert?/Environmental influences reviewed?|Er kompetansebehovet dekket?/Skills requirements covered?',
      'check',
    );
    add(
      'Risiko i boligen/Residential risks',
      'Er jordingsforhold vurdert?/Earthing conditions reviewed?|Er komfyrvakt vurdert?/Stove guard assessed?|Er valg av isolasjon vurdert?/Insulation selection reviewed?|Er våtrom og spesielle soner vurdert?/Wet rooms and special zones reviewed?|Er varmeutstyr vurdert?/Heating equipment assessed?|Er behovet for uttak avklart?/Outlet needs agreed?|Er USB-lading avklart?/USB charging considered?|Er elbillading vurdert?/EV charging reviewed?|Er lokal produksjon og batteri vurdert?/Local generation and storage reviewed?|Er valg og restrisiko forklart for eier?/Decisions and risks discussed with owner?',
      'check',
    );
  }
  if (id === 'inspection' || id === 'low-risk') {
    add(
      'Visuell kontroll/Visual checks',
      'Er utstyret egnet og merket?/Equipment suitable and marked?|Er utstyret tilgjengelig?/Equipment accessible?|Er montasje og kabelføring kontrollert?/Mounting and wiring checked?|Er branntetting kontrollert?/Fire seals checked?|Er jording og utjevning kontrollert?/Earthing and bonding checked?|Er stikkontaktene kontrollert?/Sockets checked?|Er kapslingsgrad vurdert?/Enclosure rating reviewed?|Er ledere og vern samordnet?/Conductors and protection coordinated?|Er verninnstillinger kontrollert?/Protection settings checked?|Er jordfeilvern kontrollert?/RCDs checked?|Er frakobling kontrollert?/Isolation checked?|Er overspenningsvern kontrollert?/Surge protection checked?|Er tilkoblinger kontrollert?/Terminations checked?|Er kurser og ledere merket?/Circuits and conductors labelled?',
      'check',
    );
    add(
      'Prøving og overlevering/Testing and handover',
      'Er kontinuitet bekreftet?/Continuity verified?|Er isolasjon kontrollert?/Insulation verified?|Er polaritet kontrollert?/Polarity verified?|Er jordelektroden vurdert?/Earth electrode assessed?|Er utkobling verifisert?/Disconnection verified?|Er funksjonsprøver utført?/Functional tests performed?|Er spenningsfall vurdert?/Voltage drop reviewed?|Er varsling kontrollert?/Alarms checked?|Er skjult varme dokumentert?/Concealed heating documented?|Er brukerveiledning overlevert?/Instructions delivered?|Er overføring til Boligmappa avtalt?/Boligmappa delivery agreed?',
      'check',
    );
  }
  if (id === 'circuits' || id === 'schedule') {
    add(
      'Fordelingsdata/Board details',
      'Forsynt fra/Supplied from|Fasekobling/Phase arrangement|Dimensjonerende strøm (A)/Design current (A)|Frekvens (Hz)/Frequency (Hz)|Tilførselskabel/Incoming cable|Forankoblet vern (A)/Upstream protection (A)|Min. temperatur (°C)/Min. temperature (°C)|Maks. temperatur (°C)/Max. temperature (°C)',
    );
    add(
      'Foranliggende nett/Incoming network',
      'Feilstrømtype/Fault current type|Verdi (kA)/Value (kA)|Kilde eller målemetode/Source or method|Effektfaktor/Power factor',
      'repeat',
    );
    add(
      'Jording og beskyttelse/Earthing and protection',
      'Jordelektrode/Earth electrode|Overgangsmotstand (ohm)/Earth resistance (ohm)|Tilkoblingssted/Connection point|Utjevningsforbindelser/Bonding connections|Hendelsesenergi og enhet/Incident energy and unit|Verneutstyrskategori/PPE category',
    );
  }
  for (const s of sheet.sections) {
    if (id === 'declaration' && s.name === 'Installer') continue;
    if (s.name === 'Circuit') {
      add(
        'Kurs/Circuit',
        'Kursnummer/Circuit number|Kursbeskrivelse/Circuit description|Verntype/Protection type|Merkestrøm (A)/Rated current (A)|Karakteristikk/Trip curve|Jordfeilvern (mA)/RCD rating (mA)|Forlegningsmåte/Installation method|Kabellengde (m)/Cable length (m)|Antall ledere/Conductor count|Tverrsnitt (mm²)/Cross-section (mm²)|Materiale (Al, Cu)/Material (Al, Cu)|Merknader/Notes',
        'repeat',
      );
    } else blocks.push({ name: tr(s.name), fields: s.fields.map(tr), repeat: s.repeat });
  }
  if (id.includes('declaration')) {
    add(
      'Vedlagt dokumentasjon/Enclosures',
      'Risikovurdering vedlagt?/Risk assessment included?|Sluttkontroll vedlagt?/Final inspection included?|Kursfortegnelse vedlagt?/Circuit schedule included?|Utstyrsdokumentasjon vedlagt?/Equipment records included?|Dokumentasjon levert til eier?/Documentation delivered to owner?',
      'check',
    );
    add(
      'Erklæring/Declaration',
      'Anleggseier/Installation owner|Annen dokumentasjon/Other documents|Erklæringstekst/Declaration text|Bemyndiget person/Authorised person',
    );
  }
  if (['cable', 'film'].includes(id)) {
    add(
      'Garanti og overlevering/Warranty and handover',
      'Kjøpsdato/Purchase date|Forhandler/Dealer|Monteringsdato/Installation date|Garantiperiode/Warranty period|Dokumentasjon av målinger/Test evidence|Overlevert til/Delivered to',
    );
  }
  add(
    'Gjennomgang/Review',
    'Stilling eller rolle/Position or role|Kontrollert av/Reviewed by|Dato for gjennomgang/Review date|Mottaker/Recipient|Vedleggsreferanser/Attachment references|Merknader/Additional notes',
  );
  return blocks;
}
