const MAX_ENTRIES = 65_535;
const MAX_BYTES = 0xffff_ffff;
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  for (let bit = 0; bit < 8; bit++) {
    index = index & 1 ? 0xedb88320 ^ (index >>> 1) : index >>> 1;
  }
  return index >>> 0;
});

function crc32(bytes) {
  let crc = 0xffff_ffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffff_ffff) >>> 0;
}

function header(length) {
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  return {
    bytes,
    u16: (offset, value) => view.setUint16(offset, value, true),
    u32: (offset, value) => view.setUint32(offset, value, true),
  };
}

export function makeNamesUnique(items) {
  const used = new Set();
  for (const item of items) {
    const base = item.name.slice(0, -4);
    let number = 2;
    while (used.has(item.name.toLowerCase())) {
      item.name = base + '_' + number++ + '.jpg';
    }
    used.add(item.name.toLowerCase());
  }
}

// JPEGs are already compressed, so write ZIP entries with the store method.
export async function createZip(items) {
  if (items.length >= MAX_ENTRIES) throw new Error('ZIPのファイル数上限を超えました。');
  const encoder = new TextEncoder();
  const body = [];
  const directory = [];
  const now = new Date();
  const year = Math.max(1980, Math.min(2107, now.getFullYear()));
  const date = ((year - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  let offset = 0;
  let directorySize = 0;

  for (const { blob, name } of items) {
    const filename = encoder.encode(name);
    const size = blob.size;
    const nextOffset = offset + 30 + filename.length + size;
    directorySize += 46 + filename.length;
    if (filename.length > MAX_ENTRIES || nextOffset + directorySize + 22 >= MAX_BYTES) {
      throw new Error('ZIPのサイズ上限を超えました。');
    }

    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    const local = header(30);
    local.u32(0, 0x04034b50);
    local.u16(4, 20);
    local.u16(6, 0x0800); // UTF-8 filenames
    local.u16(10, time);
    local.u16(12, date);
    local.u32(14, crc);
    local.u32(18, size);
    local.u32(22, size);
    local.u16(26, filename.length);
    body.push(local.bytes, filename, blob);

    const central = header(46);
    central.u32(0, 0x02014b50);
    central.u16(4, 20);
    central.u16(6, 20);
    central.u16(8, 0x0800);
    central.u16(12, time);
    central.u16(14, date);
    central.u32(16, crc);
    central.u32(20, size);
    central.u32(24, size);
    central.u16(28, filename.length);
    central.u32(42, offset);
    directory.push(central.bytes, filename);
    offset = nextOffset;
  }

  const end = header(22);
  end.u32(0, 0x06054b50);
  end.u16(8, items.length);
  end.u16(10, items.length);
  end.u32(12, directorySize);
  end.u32(16, offset);
  return new Blob([...body, ...directory, end.bytes], { type: 'application/zip' });
}
