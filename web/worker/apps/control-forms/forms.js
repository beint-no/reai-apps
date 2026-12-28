// @ts-check
/** @typedef {{name:string, fields:string[], repeat:boolean}} Section */
/** @typedef {{id:string, title:string, group:string, sections:Section[]}} Sheet */
/** @type {Sheet[]} */
export const forms = [];
/** @param {string} name @param {string} fields @param {boolean} [repeat] */
function section(name, fields, repeat = false) {
  return { name, fields: fields.split('|'), repeat };
}
/** @param {string} group */
function category(group) {
  /** @param {string} id @param {string} title @param {...Section} sections */
  return (id, title, ...sections) => forms.push({ id, title, group, sections });
}
const risk = section(
  'Risk assessment',
  'Hazard|Who or what is exposed|Likelihood|Consequence|Preventive measures|Remaining risk|Responsible person',
  true,
);
const test = section(
  'Test record',
  'Location or circuit|Test method|Instrument ID|Expected result|Measured value and unit|Assessment',
  true,
);
const action = section(
  'Findings and actions',
  'Observation|Action needed|Assigned to|Due date|Follow-up',
  true,
);
const conformity = section(
  'Basis for declaration',
  'Work covered|Applicable regulations|Standards and editions|Departures and justification|Supporting documents|Responsible installer|Handover to owner',
);
const board = section('Distribution board', 'Board ID|Location|Supply system|Voltage (V)|Main protection');
const circuits = section(
  'Circuit',
  'Circuit number|Area or equipment|Protection type and rating|Cable type and cross-section|RCD rating|Notes',
  true,
);
const operation = section(
  'Operation and maintenance',
  'Operating instructions reference|Fault indicators|Emergency contact|Service interval|Service provider|Manuals supplied',
);
const site = section(
  'Installation',
  'Intended use|Existing installation|Scope and limitations|External influences|Customer requirements',
);
const inspection = section(
  'Final inspection',
  'Work inspected|Visual inspection findings|Equipment identification|Protective measures|Functional checks|Outstanding work',
);
const house = category('Residential electrical');
house(
  'risk',
  'Residential risk assessment',
  site,
  section('Planning', 'Supply and capacity|Special rooms or zones|Protection needs|Agreed solutions'),
  risk,
);
house(
  'inspection',
  'Residential final inspection',
  board,
  inspection,
  section(
    'Verification',
    'Continuity|Insulation resistance|Polarity|Automatic disconnection|RCD test results|Surge protection',
  ),
  test,
  action,
);
house(
  'declaration',
  'Residential declaration of conformity',
  section(
    'Installer',
    'Registered business number|Professional supervisor|Installation owner|Work start date|Completion date',
  ),
  conformity,
);
house('circuits', 'Residential circuit schedule', board, circuits);
house(
  'low-risk',
  'Low-risk assessment and final inspection',
  section('Scope', 'Limited work|Reason for low-risk classification'),
  risk,
  inspection,
  test,
);
const heat = category('Electric heating');
const floor = section(
  'Floor construction',
  'Room|Heated area (m²)|Subfloor|Floor covering|Thermostat and sensor|Layout drawing reference',
);
const product = section(
  'Product',
  'Manufacturer|Model|Batch or serial number|Rated output (W)|Supply voltage (V)|Warranty terms reference',
);
const readings = section(
  'Measurement',
  'Installation stage|Date|Conductor resistance (ohm)|Insulation resistance (Mohm)|Instrument|Recorded by',
  true,
);
heat(
  'cable',
  'Heating cable warranty',
  product,
  floor,
  section('Cable layout', 'Length (m)|Spacing (cm)|Nominal resistance (ohm)|Joint locations'),
  readings,
);
heat(
  'film',
  'Heating film warranty',
  product,
  floor,
  section('Film strip', 'Strip ID|Width (cm)|Length (m)|Power density (W/m²)|Connection reference', true),
  readings,
);
const hvac = category('Plumbing and HVAC');
hvac(
  'plumbing',
  'Plumbing final inspection',
  section(
    'System',
    'Pipework and fixtures|Shut-off locations|Leak protection|Drainage|Pressure test result|Handover documents',
  ),
  action,
);
hvac(
  'heat-pump',
  'Heat pump service',
  section('Unit', 'Manufacturer and model|Serial number|Refrigerant|Operating hours'),
  section('Service', 'Filters and coils|Drainage|Temperatures|Leak check result|Parts replaced|Next service'),
  action,
);
const hse = category('Workplace safety');
hse(
  'before',
  'Pre-start risk review',
  section('Before work', 'Work area|Team|Access conditions|Permits|Emergency arrangements'),
  risk,
);
hse(
  'during',
  'On-site risk review',
  section('During work', 'Activity|Changed conditions|People affected|Stop or resume decision'),
  risk,
);
hse(
  'personal',
  'Personal safety assessment',
  section('Exposure', 'Task|Competence required|Protective equipment|Rescue arrangements'),
  risk,
);
hse(
  'asbestos',
  'Asbestos checklist',
  section(
    'Building survey',
    'Construction year|Survey reference|Suspected material|Location|Access restrictions|Specialist assessment',
  ),
  action,
);
hse(
  'injury',
  'Injury follow-up',
  section(
    'Incident',
    'Time and location|Event summary|Immediate response|Notification reference|Investigation findings|Review date',
  ),
  action,
);
const lv = category('Low voltage');
lv(
  'earthing',
  'Earthing system information',
  section(
    'Earthing',
    'System type|Electrode type and location|Conductor material and size|Bonding points|Drawing reference',
  ),
  test,
);
lv('schedule', 'Low-voltage circuit schedule', board, circuits);
lv('survey', 'Low-voltage survey and risk assessment', site, board, risk);
lv('lv-declaration', 'Low-voltage declaration of conformity', board, conformity);
lv('verification', 'Verification · NEK 400-6-6.4', board, inspection, test, action);
lv('risk-assessment', 'Electrical risk assessment', site, risk);
lv(
  'pre-execution-risk',
  'Pre-execution risk checklist',
  section(
    'Before execution',
    'Work task|Assigned personnel|Person in charge|Permits and isolation|Stop criteria',
  ),
  risk,
  action,
);
const safety = category('Electrical inspections');
safety(
  'periodic',
  'Periodic inspection of farm and small business premises',
  section(
    'Premises',
    'Building use|Inspection interval|Environmental conditions|Previous findings|Areas inspected',
  ),
  inspection,
  test,
  action,
);
safety(
  'fire',
  'Residential fire prevention inspection',
  section(
    'Fire risks',
    'Distribution board|Thermal damage|High-load equipment|Sockets and wiring|Heating installations|Advice to owner',
  ),
  action,
);
const battery = category('Battery storage');
const pack = section(
  'Battery system',
  'Manufacturer and model|Serial numbers|Chemistry|Capacity (kWh)|Inverter|Location',
);
battery('battery-manual', 'Battery operation and maintenance', pack, operation);
battery(
  'battery-risk',
  'Battery risk assessment',
  pack,
  section('Conditions', 'Ventilation|Thermal risks|Access and fire separation'),
  risk,
);
battery(
  'battery-inspection',
  'Battery final inspection',
  pack,
  section('Commissioning', 'Monitoring system|Alarms|Enclosure|Protection checks'),
  test,
  action,
);
battery('battery-declaration', 'Battery declaration of conformity', pack, conformity);
const solar = category('Solar power');
const pv = section(
  'PV system',
  'Array location|Module type and quantity|Peak power (kWp)|Inverter model|String layout',
);
solar('solar-manual', 'Solar operation and maintenance', pv, operation);
solar(
  'solar-fire',
  'Solar information for fire services',
  pv,
  section(
    'Site information',
    'Access points|DC cable routes|Marked isolation points|Battery location|Site plan reference|Emergency contact',
  ),
);
solar(
  'solar-risk',
  'Solar risk assessment',
  pv,
  section('Site conditions', 'Roof condition|Weather exposure|Access|Fire considerations'),
  risk,
);
solar('solar-inspection', 'Solar final inspection', pv, inspection, action);
solar('solar-declaration', 'Solar declaration of conformity', pv, conformity);
solar(
  'solar-test',
  'Solar test report',
  pv,
  section(
    'String measurements',
    'String ID|Irradiance|Module temperature|Open-circuit voltage|Short-circuit current|Polarity|Insulation resistance',
    true,
  ),
  test,
);
const telecom = category('Telecommunications');
const network = section('Network', 'Network owner|Media type|Cable category|Distribution points|Service area');
telecom(
  'patch',
  'Patch list',
  network,
  section('Connection', 'Rack|Panel|Port|Outlet ID|Switch and port|Service', true),
);
telecom('network-risk', 'Network risk assessment', network, risk);
telecom('network-declaration', 'Network declaration of conformity', network, conformity);
telecom(
  'quality',
  'Network specification and quality plan',
  network,
  section(
    'Quality plan',
    'Performance targets|Acceptance criteria|Testing method|Sampling plan|Documentation requirements',
  ),
);
telecom(
  'routes',
  'Residential cable routes',
  network,
  section('Route', 'Start|End|Conduit and size|Length|Penetrations|Plan reference', true),
);
telecom(
  'cabling',
  'Residential structured cabling scope',
  network,
  section('Assignment', 'Rooms|Outlet count|Cabinet location|Equipment supplied|Exclusions|Delivery criteria'),
);
const ev = category('EV charging');
const charger = section('Charging point', 'Station ID|Location|Model|Connector type|Rated power (kW)|Operator');
ev(
  'annual',
  'Annual EV charging point verification',
  charger,
  section('Verification', 'Protection devices|Load management|Connector condition|Functional test'),
  test,
  action,
);
ev(
  'weekly',
  'Weekly public charger inspection',
  charger,
  section('Condition', 'Housing|Cable and plug|Signage|Display and alarms|Access and lighting'),
  action,
);
category('IT security')(
  'security',
  'Installation security checklist',
  section(
    'System review',
    'Asset inventory reference|Access roles|Update status|Network separation|Backup verification|Logging and handover',
  ),
  action,
);
export const shortlist = ['risk', 'inspection', 'declaration', 'circuits', 'cable', 'film'];
