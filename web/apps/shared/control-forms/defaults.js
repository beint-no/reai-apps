// @ts-check
// Stable v1 field order. 1 = yes, 2 = no, 3 = not applicable.
// These are editable suggestions for a typical residential job, never evidence.
/** @type {Record<string, number[][]>} */
const patterns = {
  risk: [
    [2, 1, 3, 1, 1, 1, 1, 1, 1],
    [1, 1, 1, 1, 1, 1, 3, 3, 3, 1],
  ],
  inspection: [
    [1, 1, 1, 3, 3, 1, 1, 1, 3, 1, 1, 3, 1, 1],
    [1, 1, 1, 3, 1, 1, 1, 3, 1, 1, 3],
  ],
  declaration: [[1, 1, 1, 1, 1]],
};
patterns['low-risk'] = [...(patterns.risk ?? []), ...(patterns.inspection ?? [])];
/** @param {string} type @param {number} group @param {number} index @param {number[]} history */
export function likelyAnswer(type, group, index, history) {
  const fallback = patterns[type]?.[group]?.[index] ?? 0;
  const valid = history.filter((value) => [1, 2, 3].includes(value));
  if (valid.length >= 3) {
    for (const answer of [1, 2, 3]) {
      if (valid.filter((v) => v === answer).length > valid.length / 2) return answer;
    }
  }
  return fallback;
}
export function today() {
  const date = new Date();
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}
/** @param {string} type @param {boolean} no */
export function example(type, no) {
  const project = [
    ['DEMO-101', 'Eksempelveien 8, Oslo', 'Kari Eksempel', 'Eksempel Elektro AS', 'Ola Eksempel', today()],
  ];
  const customer = [
    ['kari@example.invalid', '', 'Eksempelgata 3, Oslo', '', 'Ola Eksempel', 'post@example.invalid'],
  ];
  const job = [
    [
      no ? 'Prosjektering og utførelse' : 'Design and installation',
      no ? 'Ombygging' : 'Remodelling',
      no ? 'Oppussing av kjøkken' : 'Kitchen renovation',
      no ? 'Leilighet' : 'Apartment',
      '',
      '',
      '',
      today(),
      '',
      '',
      '',
    ],
  ];
  return ['circuits', 'cable', 'film'].includes(type) ? [project, customer] : [project, customer, job];
}
