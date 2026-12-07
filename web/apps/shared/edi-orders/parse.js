// @ts-check

const orderNs = 'urn:oasis:names:specification:ubl:schema:xsd:Order-2';
const aggregateNs = 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2';
const basicNs = 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2';

export const MAX_FILE_BYTES = 256 * 1024;
export const MAX_LINES = 25;
export const GTIN = /^(?:\d{8}|\d{12,14})$/;

/**
 * @typedef {{ number: string, gtin: string, quantity: string, unit: string }} SourceLine
 * @typedef {{ format: 'EHF' | 'EDIFACT', reference: string, buyerName: string, buyerGln: string,
 *   organizationNumber: string, buyerReference: string, currency: string, lines: SourceLine[] }} SourceOrder
 */

/** @param {Element | undefined} parent @param {string} namespace @param {string} name */
function children(parent, namespace, name) {
  return [...(parent?.children ?? [])].filter((element) => element.namespaceURI === namespace && element.localName === name);
}

/** @param {Element | undefined} parent @param {string} name */
function aggregate(parent, name) {
  return children(parent, aggregateNs, name)[0];
}

/** @param {Element | undefined} parent @param {string} name */
function basic(parent, name) {
  return children(parent, basicNs, name)[0];
}

/** @param {Element | undefined} element */
function value(element) {
  return element?.textContent?.trim() ?? '';
}

/** @param {string} source @returns {SourceOrder} */
function parseXml(source) {
  if (/<!\s*DOCTYPE/i.test(source)) throw new Error('XML document types are not supported.');
  const root = new DOMParser().parseFromString(source, 'application/xml').documentElement;
  if (root.namespaceURI !== orderNs || root.localName !== 'Order') {
    throw new Error('Choose an EHF or Peppol UBL Order XML file.');
  }
  const orderType = value(basic(root, 'OrderTypeCode'));
  if (orderType && orderType !== '220') throw new Error('Only original purchase orders are supported.');
  const buyer = aggregate(aggregate(root, 'BuyerCustomerParty'), 'Party');
  const endpoint = basic(buyer, 'EndpointID');
  const buyerIds = [endpoint, ...children(buyer, aggregateNs, 'PartyIdentification').map((element) => basic(element, 'ID'))];
  const legalEntity = aggregate(buyer, 'PartyLegalEntity');
  const companyId = basic(legalEntity, 'CompanyID');
  const orgId = [companyId, ...buyerIds].find((id) => id?.getAttribute('schemeID') === '0192');
  return {
    format: 'EHF',
    reference: value(basic(root, 'ID')),
    buyerName: value(basic(legalEntity, 'RegistrationName')) || value(basic(aggregate(buyer, 'PartyName'), 'Name')),
    buyerGln: value(buyerIds.find((id) => id?.getAttribute('schemeID') === '0088')),
    organizationNumber: value(orgId),
    buyerReference: value(basic(root, 'CustomerReference')),
    currency: value(basic(root, 'DocumentCurrencyCode')),
    lines: children(root, aggregateNs, 'OrderLine').map((orderLine) => {
      const line = aggregate(orderLine, 'LineItem');
      const identifier = basic(aggregate(aggregate(line, 'Item'), 'StandardItemIdentification'), 'ID');
      const scheme = identifier?.getAttribute('schemeID')?.toUpperCase() ?? '';
      const quantity = basic(line, 'Quantity');
      return {
        number: value(basic(line, 'ID')),
        gtin: ['', '0160', 'GTIN'].includes(scheme) ? value(identifier) : '',
        quantity: value(quantity),
        unit: quantity?.getAttribute('unitCode') ?? '',
      };
    }),
  };
}

/** @param {string} source @returns {{ segments: string[][][], decimal: string }} */
function readSegments(source) {
  const hasAdvice = source.startsWith('UNA');
  const advice = hasAdvice ? source.slice(3, 9) : ":+.? '";
  const component = advice.charAt(0);
  const element = advice.charAt(1);
  const decimal = advice.charAt(2);
  const release = advice.charAt(3);
  const terminator = advice.charAt(5);
  if (advice.length !== 6 || new Set(advice).size !== 6 || !['.', ','].includes(decimal)) {
    throw new Error('The EDIFACT service characters are invalid.');
  }
  /** @type {string[][][]} */
  const segments = [];
  /** @type {string[][]} */
  let fields = [];
  /** @type {string[]} */
  let components = [];
  let field = '';
  let escaped = false;
  for (const character of (hasAdvice ? source.slice(9) : source)) {
    if (escaped) {
      field += character;
      escaped = false;
    } else if (character === release) {
      escaped = true;
    } else if (character === component) {
      components.push(field);
      field = '';
    } else if (character === element || character === terminator) {
      fields.push([...components, field.trim()]);
      components = [];
      field = '';
      if (character === terminator) {
        segments.push(fields);
        fields = [];
      }
    } else {
      field += character;
    }
  }
  if (escaped || fields.length || components.length || field.trim()) {
    throw new Error('The EDIFACT file ends before a segment terminator.');
  }
  return { segments, decimal };
}

/** @param {string[][]} segment */
function tag(segment) {
  return segment[0]?.[0];
}

/** @param {string[] | undefined} item */
function gtinFrom(item) {
  return item && (item[1] === 'SRV' || item[1] === 'EN') ? item[0] ?? '' : '';
}

/** @param {string} source @returns {SourceOrder} */
function parseEdifact(source) {
  const { segments, decimal } = readSegments(source);
  const header = segments.findIndex((segment) => tag(segment) === 'UNH');
  const trailer = segments.findIndex((segment) => tag(segment) === 'UNT');
  const message = segments[header];
  const end = segments[trailer];
  const singleMessage = (header === 0 && trailer === segments.length - 1) ||
    (header === 1 && trailer === segments.length - 2 && segments[0] && tag(segments[0]) === 'UNB' &&
      segments.at(-1)?.[0]?.[0] === 'UNZ' && segments.at(-1)?.[1]?.[0] === '1');
  if (!singleMessage || !message || !end || trailer <= header || message[2]?.[0] !== 'ORDERS' ||
      message[2]?.[1] !== 'D' || !['96A', '01B'].includes(message[2]?.[2] ?? '') ||
      message[2]?.[3] !== 'UN' || !message[1]?.[0] || end[2]?.[0] !== message[1][0] ||
      Number(end[1]?.[0]) !== trailer - header + 1) {
    throw new Error('Choose a file containing one complete EDIFACT ORDERS D.96A or D.01B message.');
  }

  /** @type {SourceOrder} */
  const order = { format: 'EDIFACT', reference: '', buyerName: '', buyerGln: '', organizationNumber: '', buyerReference: '', currency: '', lines: [] };
  /** @type {SourceLine | undefined} */
  let line;
  for (const segment of segments.slice(header + 1, trailer)) {
    const [kind, first, second, third] = segment;
    switch (kind?.[0]) {
      case 'BGM':
        if (order.reference || first?.[0] !== '220' || !['', '9'].includes(third?.[0] ?? '')) {
          throw new Error('Only original EDIFACT purchase orders are supported.');
        }
        order.reference = second?.[0] ?? '';
        break;
      case 'NAD':
        if (!line && first?.[0] === 'BY') {
          if (second?.[2] === '9') order.buyerGln = second[0] ?? '';
          order.buyerName = segment[4]?.[0] ?? '';
        }
        break;
      case 'CUX':
        if (!line && first?.[0] === '2') order.currency = first[1] ?? '';
        break;
      case 'LIN':
        if (second?.[0] || segment[4]?.some(Boolean)) {
          throw new Error('Use an EDIFACT order with standard lines and no line actions or sub-lines.');
        }
        line = { number: first?.[0] ?? '', gtin: gtinFrom(third), quantity: '', unit: '' };
        order.lines.push(line);
        break;
      case 'PIA':
        if (line) {
          const gtins = [...new Set(segment.slice(2).map(gtinFrom).filter(Boolean))];
          if (gtins.length > 1 || (line.gtin && gtins.some((gtin) => gtin !== line?.gtin))) {
            throw new Error('An EDIFACT line has conflicting product identifiers.');
          }
          line.gtin ||= gtins[0] ?? '';
        }
        break;
      case 'QTY':
        if (line && first?.[0] === '21') {
          if (line.quantity) throw new Error('An EDIFACT line has more than one ordered quantity.');
          line.quantity = (first[1] ?? '').replace(decimal, '.');
          line.unit = first[2] ?? '';
        }
        break;
      case 'UNS':
        line = undefined;
        break;
      case 'UNH':
      case 'UNT':
      case 'UNB':
      case 'UNZ':
        throw new Error('Upload just one EDIFACT order at a time.');
    }
  }
  return order;
}

/** @param {string} contents @returns {SourceOrder} */
export function parseOrder(contents) {
  const source = contents.trim();
  if (!source) throw new Error('Choose an order file first.');
  return source.startsWith('<') ? parseXml(source) : parseEdifact(source);
}
