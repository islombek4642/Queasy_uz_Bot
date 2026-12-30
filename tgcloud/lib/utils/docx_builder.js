// tgcloud/lib/utils/docx_builder.js
// Minimal, zero-dependency OOXML (.docx) generator using uncompressed ZIP (STORE)

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function utf8(str) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(String(str || ''));
  }
  const s = unescape(encodeURIComponent(String(str || '')));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

function xmlEscape(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function buildZipStore(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = utf8(entry.name);
    const dataBytes = entry.data;
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    localParts.push(local, dataBytes);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    centralParts.push(central);
    offset += local.length + dataBytes.length;
  }

  let centralSize = 0;
  for (const c of centralParts) centralSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

function base64ToBytes(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '').replace(/=+$/, '');
  const lookup = new Int16Array(256).fill(-1);
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < chars.length; i++) lookup[chars.charCodeAt(i)] = i;
  const len = clean.length;
  const outLen = Math.floor((len * 3) / 4);
  const bytes = new Uint8Array(outLen);
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const c0 = lookup[clean.charCodeAt(i) & 0xff];
    const c1 = i + 1 < len ? lookup[clean.charCodeAt(i + 1) & 0xff] : 0;
    const c2 = i + 2 < len ? lookup[clean.charCodeAt(i + 2) & 0xff] : 0;
    const c3 = i + 3 < len ? lookup[clean.charCodeAt(i + 3) & 0xff] : 0;
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) return new Uint8Array(0);
    bytes[p++] = (c0 << 2) | (c1 >> 4);
    if (i + 2 < len && p < outLen) bytes[p++] = ((c1 & 15) << 4) | (c2 >> 2);
    if (i + 3 < len && p < outLen) bytes[p++] = ((c2 & 3) << 6) | c3;
  }
  return bytes;
}

function parseDataImageUrl(src) {
  if (!src || typeof src !== 'string') return null;
  const m = src.trim().match(/^data:image\/(png|jpe?g|gif|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) return null;
  const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
  const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
  const data = base64ToBytes(m[2]);
  if (!data || data.length === 0) return null;
  return { ext, mime, data };
}

function buildDrawingParagraphXml(rId, docPrId, name) {
  const cx = 3657600; // ~4 inches
  const cy = 1882140; // ~2.06 inches (matches 204x105 aspect ratio)
  return (
    `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${docPrId}" name="${xmlEscape(name)}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${xmlEscape(name)}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rId}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
  );
}

export function buildDocxFromQuestions(questions = [], { showAnswers = true } = {}) {
  const mediaEntries = [];
  const mediaRels = [];
  const extMimeMap = new Map();
  const paragraphs = [];
  let imgCounter = 0;

  for (let idx = 0; idx < (questions || []).length; idx++) {
    const q = questions[idx];
    if (!q) continue;
    const rawQ = String(q.questionText ?? q.q ?? '');
    const imgTagMatch = rawQ.match(/<img[^>]*src=["']([^"']+)["'][^>]*>/i);
    const cleanQ = rawQ.replace(/<img[^>]*>/gi, '').replace(/\s+/g, ' ').trim();
    const rawOpts = Array.isArray(q.options) ? q.options : Array.isArray(q.o) ? q.o : [];
    const opts = rawOpts
      .map((o) => String(o && typeof o === 'object' ? o.text ?? '' : o ?? '').replace(/<img[^>]*>/gi, '').trim())
      .filter(Boolean);

    const imgSrc = q.photoFileId || q.imageUrl || (imgTagMatch ? imgTagMatch[1] : null);
    const parsedImg = parseDataImageUrl(imgSrc);
    if ((!cleanQ && !parsedImg) || opts.length < 2) continue;

    if (idx > 0 && paragraphs.length > 0) paragraphs.push('<w:p/>');
    paragraphs.push(`<w:p><w:r><w:t xml:space="preserve">${xmlEscape(`? ${cleanQ || '🖼️'}`)}</w:t></w:r></w:p>`);

    if (parsedImg) {
      imgCounter += 1;
      const rId = `rIdImg${imgCounter}`;
      const fileName = `image${imgCounter}.${parsedImg.ext}`;
      mediaEntries.push({ name: `word/media/${fileName}`, data: parsedImg.data });
      mediaRels.push(
        `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${fileName}"/>`
      );
      extMimeMap.set(parsedImg.ext, parsedImg.mime);
      paragraphs.push(buildDrawingParagraphXml(rId, imgCounter, fileName));
    }

    const correctIdx = Number.isInteger(q.correctOptionId) && q.correctOptionId >= 0 ? q.correctOptionId : 0;
    for (let i = 0; i < opts.length; i++) {
      const prefix = showAnswers && i === correctIdx ? '+' : '=';
      paragraphs.push(`<w:p><w:r><w:t xml:space="preserve">${xmlEscape(`${prefix} ${opts[i]}`)}</w:t></w:r></w:p>`);
    }
  }

  const extraContentTypes = [...extMimeMap.entries()]
    .map(([ext, mime]) => `<Default Extension="${ext}" ContentType="${mime}"/>`)
    .join('');

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    extraContentTypes +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  const docRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${mediaRels.join('')}</Relationships>`;

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<w:body>${paragraphs.join('')}<w:sectPr/></w:body>` +
    '</w:document>';

  return buildZipStore([
    { name: '[Content_Types].xml', data: utf8(contentTypes) },
    { name: '_rels/.rels', data: utf8(rootRels) },
    { name: 'word/_rels/document.xml.rels', data: utf8(docRels) },
    { name: 'word/document.xml', data: utf8(documentXml) },
    ...mediaEntries,
  ]);
}

export function buildDocxFromLines(lines = []) {
  const safeLines = Array.isArray(lines) ? lines : String(lines || '').split(/\r?\n/);
  const paragraphsXml = safeLines
    .map((line) => {
      const text = String(line ?? '');
      if (!text) return '<w:p/>';
      return `<w:p><w:r><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`;
    })
    .join('');

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  const docRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>';

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${paragraphsXml}<w:sectPr/></w:body>` +
    '</w:document>';

  return buildZipStore([
    { name: '[Content_Types].xml', data: utf8(contentTypes) },
    { name: '_rels/.rels', data: utf8(rootRels) },
    { name: 'word/_rels/document.xml.rels', data: utf8(docRels) },
    { name: 'word/document.xml', data: utf8(documentXml) },
  ]);
}

