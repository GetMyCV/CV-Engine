/**
 * A tiny ZIP writer.
 *
 * Only what a download of finished documents needs: every entry is stored
 * uncompressed (method 0). The files going in are .docx (already a compressed
 * archive) and PNGs (already compressed), so deflating them again would cost
 * CPU and save almost nothing; the plain text and JSON that would compress are
 * small. Storing means no dependency and no worker, and every unzip tool —
 * Windows Explorer, macOS Archive Utility, unzip, Python — reads it.
 *
 * Names are written as UTF-8 with the language-encoding flag set, so a client
 * whose name is not ASCII still unzips to the right filename.
 */

export type ZipEntry = { name: string; data: Uint8Array | string };

/** CRC-32 (IEEE 802.3), the checksum every ZIP entry carries. */
const TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** MS-DOS date and time, which is what a ZIP header stores. */
function dosStamp(d: Date) {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (Math.floor(d.getSeconds() / 2) & 0x1f),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

const utf8 = new TextEncoder();

/**
 * Builds the archive. Entry names may contain folders ("Letters/x.docx").
 * Later entries with a name already used are given a " (2)" suffix before the
 * extension, because two files cannot share a name inside one archive.
 */
export function makeZip(entries: ZipEntry[], now = new Date()): Blob {
  const { time, date } = dosStamp(now);
  const parts: BlobPart[] = [];
  const central: Uint8Array[] = [];
  const used = new Set<string>();
  let offset = 0;

  for (const entry of entries) {
    const name = uniqueName(entry.name, used);
    const nameBytes = utf8.encode(name);
    const data = typeof entry.data === 'string' ? utf8.encode(entry.data) : entry.data;
    const sum = crc32(data);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); // local file header
    local.setUint16(4, 20, true); // version needed: 2.0
    local.setUint16(6, 0x0800, true); // bit 11: the name is UTF-8
    local.setUint16(8, 0, true); // method 0: stored
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, sum, true);
    local.setUint32(18, data.length, true); // compressed size
    local.setUint32(22, data.length, true); // uncompressed size
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true); // no extra field
    parts.push(local.buffer, nameBytes, data);

    const entryHeader = new Uint8Array(46 + nameBytes.length);
    const view = new DataView(entryHeader.buffer);
    view.setUint32(0, 0x02014b50, true); // central directory header
    view.setUint16(4, 20, true); // version made by
    view.setUint16(6, 20, true); // version needed
    view.setUint16(8, 0x0800, true);
    view.setUint16(10, 0, true);
    view.setUint16(12, time, true);
    view.setUint16(14, date, true);
    view.setUint32(16, sum, true);
    view.setUint32(20, data.length, true);
    view.setUint32(24, data.length, true);
    view.setUint16(28, nameBytes.length, true);
    view.setUint32(42, offset, true); // where its local header starts
    entryHeader.set(nameBytes, 46);
    central.push(entryHeader);

    offset += 30 + nameBytes.length + data.length;
  }

  const directorySize = central.reduce((sum, c) => sum + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); // end of central directory
  end.setUint16(8, central.length, true); // entries on this disk
  end.setUint16(10, central.length, true); // entries in total
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true); // where the directory starts

  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

/** "CV.docx" a second time becomes "CV (2).docx". */
function uniqueName(name: string, used: Set<string>) {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; ; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
}
