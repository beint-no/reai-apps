// @ts-check
/** @typedef {{name:string, fields:{label:string,value:string}[]}} Block */

// Keep the file ASCII, including literal strings, so offsets match byte positions.
/** @param {string} value */
function normalize(value) {
  const western = value
    .replace(/[ΩΩ]/g, 'ohm')
    .replaceAll('≤', '<=')
    .replaceAll('≥', '>=')
    .replaceAll('–', '-')
    .replaceAll('—', '-')
    .replace(/[“”]/g, '"')
    .replace(/[’‘]/g, "'");
  if (/[^\x20-\x7e\xa0-\xff\n\r]/.test(western))
    throw new Error('PDF export supports Western European letters. Check special characters in your entries.');
  return western;
}
/** @param {string} value */
function literal(value) {
  const western = normalize(value);
  return (
    '(' +
    western.replace(/[()\\\n\r\xa0-\xff]/g, (ch) => '\\' + ch.charCodeAt(0).toString(8).padStart(3, '0')) +
    ')'
  );
}

/** @param {string} value @param {number} limit */
function lines(value, limit) {
  const result = [];
  for (let part of value.split('\n')) {
    while (part.length > limit) {
      const space = part.lastIndexOf(' ', limit);
      const cut = space > 0 ? space : limit;
      result.push(part.slice(0, cut));
      part = part.slice(cut + Number(space > 0));
    }
    result.push(part);
  }
  return result;
}

/** @typedef {{x:number,y:number,w:number,h:number,group:string,label:string,value:string,rows:string[]}} Cell */
/** @typedef {{name:string,y:number}} Band */
/** @typedef {{bands:Band[],cells:Cell[],sign:boolean}} Page */
/** @typedef {{jpeg:string, image:HTMLCanvasElement}} Logo */
/** @param {Block[]} blocks @param {boolean} sign */
function paginate(blocks, sign) {
  /** @type {Page[]} */
  const pages = [];
  function next() {
    /** @type {Page} */
    const page = { bands: [], cells: [], sign: false };
    pages.push(page);
    return page;
  }
  let page = next(),
    y = 74;
  for (const block of blocks) {
    let header = true;
    for (let i = 0; i < block.fields.length;) {
      const first = block.fields[i];
      if (!first) break;
      const checks = block.fields.some((f) => f.label === 'Kommentar' || f.label === 'Comment');
      const full = first.value.length > 80 || first.value.includes('\n');
      const pair = block.fields[i + 1];
      const single = full || !pair || pair.value.length > 80 || pair.value.includes('\n');
      const triple =
        !checks &&
        !single &&
        block.fields.length - i >= 3 &&
        block.fields.length - i !== 4 &&
        block.fields
          .slice(i, i + 3)
          .every((f) => f.value.length < 45 && !f.value.includes('\n') && f.label.length < 35);
      const w = single ? 539 : triple ? 173 : 264;
      const cells = block.fields.slice(i, i + (single ? 1 : triple ? 3 : 2)).map((field, j) => ({
        ...field,
        group: block.name,
        x: 28 + j * (triple ? 183 : 275),
        w,
        rows: lines(
          normalize(field.value),
          Math.floor((w - 12) / (/[mwMWÆØÅ@%]|[A-Z]{4}/.test(field.value) ? 9.5 : 7.3)),
        ),
      }));
      const h = Math.max(21, ...cells.map((c) => c.rows.length * 12 + 9));
      if (h > 650) throw Error('Too many lines');
      const labels = Math.max(...cells.map((c) => lines(c.label, Math.floor(w / 6.6)).length));
      const limit = sign && block === blocks.at(-1) && i + cells.length === block.fields.length ? 729 : 793;
      if (y + (header ? 30 : 0) + labels * 11 + h + 8 > limit && y > 74) {
        page = next();
        y = 74;
        header = true;
      }
      if (header) {
        page.bands.push({ name: block.name, y });
        y += 30;
        header = false;
      }
      y += labels * 11 + 2;
      for (const cell of cells) page.cells.push({ ...cell, y, h });
      y += h + 8;
      i += cells.length;
    }
    y += 4;
  }
  if (sign) {
    if (y > 740) page = next();
    page.sign = true;
  }
  return pages;
}

/** @param {string} title @param {Block[]} blocks @param {boolean} [no] @param {boolean} [complete]
 * @param {{logo?:Logo|undefined,preview?:HTMLElement|undefined,sign?:boolean}} [options] */
export function pdf(title, blocks, no = false, complete = false, options = {}) {
  const objects = [
    '',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];
  const fonts = '/Font << /Helv 3 0 R /Bold 4 0 R >>';
  /** @type {string[]} */
  const fields = [];
  /** @type {string[]} */
  const pages = [];
  /** @param {string} commands @param {string} [extra] */
  function stream(commands, extra = '') {
    return objects.push(
      '<< ' + extra + ' /Length ' + commands.length + ' >>\nstream\n' + commands + 'endstream',
    );
  }
  const logo = options.logo;
  const imageRef = logo
    ? stream(
        logo.jpeg + '>\n',
        '/Type /XObject /Subtype /Image /Width 480 /Height 180 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode]',
      )
    : 0;
  const resources = fonts + (imageRef ? ' /XObject << /Logo ' + imageRef + ' 0 R >>' : '');
  const layout = paginate(blocks, !!options.sign);
  const ink = '0.06 0.16 0.27',
    blue = '0.02 0.43 0.63',
    pale = '0.91 0.95 0.99',
    muted = '0.26 0.34 0.44';
  /** @param {string} color */
  const css = (color) =>
    'rgb(' +
    color
      .split(' ')
      .map((n) => Math.round(Number(n) * 255))
      .join(',') +
    ')';
  /** @param {string} text @param {number} x @param {number} y @param {number} size @param {string} [color] @param {boolean} [bold] */
  const textOp = (text, x, y, size, color = ink, bold = false) =>
    color +
    ' rg BT /' +
    (bold ? 'Bold' : 'Helv') +
    ' ' +
    size +
    ' Tf ' +
    x +
    ' ' +
    y +
    ' Td ' +
    literal(text) +
    ' Tj ET\n';
  for (const [index, sheet] of layout.entries()) {
    const page = objects.push('');
    pages.push(page + ' 0 R');
    const annotations = [];
    let drawing = '';
    const canvas = options.preview ? document.createElement('canvas') : null;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      canvas.width = 1190;
      canvas.height = 1684;
      ctx.scale(2, 2);
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, 595, 842);
      canvas.setAttribute('aria-label', title + ' · ' + (index + 1) + ' / ' + layout.length);
      options.preview?.appendChild(canvas);
    }
    /** @param {string} text @param {number} x @param {number} top @param {number} size @param {string} [color] @param {boolean} [bold] @param {boolean} [widget] */
    function write(text, x, top, size, color = ink, bold = false, widget = false) {
      if (!widget) drawing += textOp(text, x, 842 - top, size, color, bold);
      if (ctx) {
        ctx.fillStyle = css(color);
        ctx.font = (bold ? 'bold ' : '') + size + 'px Arial, sans-serif';
        ctx.fillText(normalize(text), x, top);
      }
    }
    /** @param {number} x @param {number} y @param {number} w @param {number} h @param {string} color @param {boolean} [widget] */
    function rect(x, y, w, h, color, widget = false) {
      if (!widget) drawing += color + ' rg ' + x + ' ' + (842 - y - h) + ' ' + w + ' ' + h + ' re f\n';
      if (ctx) {
        ctx.fillStyle = css(color);
        ctx.fillRect(x, y, w, h);
      }
    }
    if (logo) {
      drawing += 'q 88 0 0 33 28 785 cm /Logo Do Q\n';
      ctx?.drawImage(logo.image, 28, 24, 88, 33);
    } else write('ReAI', 28, 47, 21, blue, true);
    const heading = lines(title, 43);
    heading.forEach((s, i) =>
      write(s, 123, heading.length > 1 ? 36 + i * 16 : 46, heading.length > 1 ? 13 : 14, ink, true),
    );
    write(complete ? (no ? 'Ferdigstilt' : 'Completed') : no ? 'Utkast' : 'Draft', 507, 45, 9, muted, true);
    rect(28, 62, 539, 1, pale);
    for (const band of sheet.bands) {
      rect(28, band.y, 539, 23, blue);
      write(band.name, 36, band.y + 16, 11.5, '1 1 1', true);
    }
    for (const cell of sheet.cells) {
      const { x, y, w, h, label, group, rows, value } = cell;
      const labels = lines(label, Math.floor(w / 6.6));
      labels.forEach((s, i) => write(s, x, y - 4 - 11 * (labels.length - i - 1), 9, ink, true));
      rect(x, y, w, h, pale, true);
      rows.forEach((s, i) => write(s, x + 6, y + 14 + i * 12, 9.5, ink, false, true));
      const appearance =
        pale +
        ' rg 0 0 ' +
        w +
        ' ' +
        h +
        ' re f\n' +
        rows.map((s, i) => textOp(s, 6, h - 14 - i * 12, 9.5)).join('');
      const ap = stream(
        appearance,
        '/Type /XObject /Subtype /Form /BBox [0 0 ' + w + ' ' + h + '] /Resources << ' + fonts + ' >>',
      );
      const ref =
        objects.push(
          '<< /Type /Annot /Subtype /Widget /FT /Tx /F 4 /Ff ' +
            (complete ? 4097 : 4096) +
            ' /T (field' +
            fields.length +
            ') /TU ' +
            literal(group + ' - ' + label) +
            ' /V ' +
            literal(value) +
            ' /P ' +
            page +
            ' 0 R /Rect [' +
            [x, 842 - y - h, x + w, 842 - y].join(' ') +
            '] /AP << /N ' +
            ap +
            ' 0 R >> >>',
        ) + ' 0 R';
      annotations.push(ref);
      fields.push(ref);
    }
    if (sheet.sign) {
      rect(28, 777, 170, 0.7, muted);
      rect(213, 777, 354, 0.7, muted);
      write(no ? 'Sted og dato' : 'Place and date', 28, 790, 9, muted);
      write(no ? 'Underskrift av ansvarlig person' : 'Signature of responsible person', 213, 790, 9, muted);
    }
    rect(28, 803, 539, 1, blue);
    write('ReAI', 28, 820, 11, blue, true);
    write(
      no ? 'Kontrollskjemaer   /   Ikke elektronisk signert' : 'Control forms   /   Not electronically signed',
      86,
      820,
      9,
      muted,
    );
    write(index + 1 + ' / ' + layout.length, 519, 820, 9, ink, true);
    const contents = stream(drawing);
    objects[page - 1] =
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << ' +
      resources +
      ' >> /Contents ' +
      contents +
      ' 0 R /Annots [' +
      annotations.join(' ') +
      '] >>';
  }

  objects[0] =
    '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [' +
    fields.join(' ') +
    '] /DR << ' +
    fonts +
    ' >> /DA (/Helv 0 Tf 0 g) >> >>';
  objects[1] = '<< /Type /Pages /Kids [' + pages.join(' ') + '] /Count ' + pages.length + ' >>';
  let file = '%PDF-1.7\n';
  let offsets = '0000000000 65535 f \n';
  objects.forEach((body, i) => {
    offsets += String(file.length).padStart(10, '0') + ' 00000 n \n';
    file += i + 1 + ' 0 obj\n' + body + '\nendobj\n';
  });
  const size = objects.length + 1;
  return (
    file +
    'xref\n0 ' +
    size +
    '\n' +
    offsets +
    'trailer\n<< /Size ' +
    size +
    ' /Root 1 0 R >>\nstartxref\n' +
    file.length +
    '\n%%EOF\n'
  );
}
