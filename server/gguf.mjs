import { openSync, readSync, closeSync, statSync } from 'node:fs';

// Clean-room binary GGUF v2/v3 header, metadata KV, and tensor directory parser.
const GGUF_MAGIC = 0x46554747; // "GGUF" little-endian

const GGML_TYPES = {
  0: 'F32', 1: 'F16', 2: 'Q4_0', 3: 'Q4_1', 6: 'Q5_0', 7: 'Q5_1',
  8: 'Q8_0', 9: 'Q8_1', 10: 'Q2_K', 11: 'Q3_K', 12: 'Q4_K', 13: 'Q5_K',
  14: 'Q6_K', 15: 'Q8_K', 16: 'IQ2_XXS', 17: 'IQ2_XS', 18: 'IQ3_XXS',
  19: 'IQ1_S', 20: 'IQ4_NL', 21: 'IQ3_S', 22: 'IQ2_S', 23: 'IQ4_XS',
  24: 'I8', 25: 'I16', 26: 'I32', 27: 'I64', 28: 'F64', 29: 'IQ1_M', 30: 'BF16',
};

const FILE_TYPES = {
  0: 'ALL_F32', 1: 'MOSTLY_F16', 2: 'MOSTLY_Q4_0', 3: 'MOSTLY_Q4_1',
  7: 'MOSTLY_Q8_0', 8: 'MOSTLY_Q5_0', 9: 'MOSTLY_Q5_1', 10: 'MOSTLY_Q2_K',
  11: 'MOSTLY_Q3_K_S', 12: 'MOSTLY_Q3_K_M', 13: 'MOSTLY_Q3_K_L',
  14: 'MOSTLY_Q4_K_S', 15: 'MOSTLY_Q4_K_M', 16: 'MOSTLY_Q5_K_S',
  17: 'MOSTLY_Q5_K_M', 18: 'MOSTLY_Q6_K', 19: 'MOSTLY_IQ2_XXS',
};

class BufReader {
  constructor(buf) {
    this.buf = buf;
    this.off = 0;
  }
  ensure(n) {
    if (this.off + n > this.buf.length) throw new Error('Unexpected EOF in GGUF header');
  }
  u8() { this.ensure(1); return this.buf.readUInt8(this.off++); }
  i8() { this.ensure(1); return this.buf.readInt8(this.off++); }
  u16() { this.ensure(2); const v = this.buf.readUInt16LE(this.off); this.off += 2; return v; }
  i16() { this.ensure(2); const v = this.buf.readInt16LE(this.off); this.off += 2; return v; }
  u32() { this.ensure(4); const v = this.buf.readUInt32LE(this.off); this.off += 4; return v; }
  i32() { this.ensure(4); const v = this.buf.readInt32LE(this.off); this.off += 4; return v; }
  f32() { this.ensure(4); const v = this.buf.readFloatLE(this.off); this.off += 4; return v; }
  u64() { this.ensure(8); const v = this.buf.readBigUInt64LE(this.off); this.off += 8; return v; }
  i64() { this.ensure(8); const v = this.buf.readBigInt64LE(this.off); this.off += 8; return v; }
  f64() { this.ensure(8); const v = this.buf.readDoubleLE(this.off); this.off += 8; return v; }
  bool() { return this.u8() !== 0; }
  str() {
    const len = Number(this.u64());
    if (len < 0 || len > 1024 * 1024) throw new Error(`Invalid GGUF string length: ${len}`);
    this.ensure(len);
    const s = this.buf.toString('utf8', this.off, this.off + len);
    this.off += len;
    return s;
  }
  readVal(type) {
    switch (type) {
      case 0: return this.u8();
      case 1: return this.i8();
      case 2: return this.u16();
      case 3: return this.i16();
      case 4: return this.u32();
      case 5: return this.i32();
      case 6: return this.f32();
      case 7: return this.bool();
      case 8: return this.str();
      case 9: {
        const elemType = this.u32();
        const count = Number(this.u64());
        // Skip huge tokenizer vocab arrays quickly while keeping metadata summary
        if (count > 64) {
          for (let i = 0; i < count; i++) this.readVal(elemType);
          return `[array:${count}]`;
        }
        const arr = [];
        for (let i = 0; i < count; i++) arr.push(this.readVal(elemType));
        return arr;
      }
      case 10: return Number(this.u64());
      case 11: return Number(this.i64());
      case 12: return this.f64();
      default:
        throw new Error(`Unknown GGUF metadata value type: ${type}`);
    }
  }
}

export function parseGgufFile(filePath, maxHeaderBytes = 16 * 1024 * 1024) {
  const st = statSync(filePath);
  const readSize = Math.min(st.size, maxHeaderBytes);
  const buf = Buffer.allocUnsafe(readSize);
  const fd = openSync(filePath, 'r');
  try {
    readSync(fd, buf, 0, readSize, 0);
  } finally {
    closeSync(fd);
  }

  const r = new BufReader(buf);
  const magic = r.u32();
  if (magic !== GGUF_MAGIC) {
    throw new Error(`Invalid GGUF magic: 0x${magic.toString(16)}`);
  }
  const version = r.u32();
  if (version < 2 || version > 3) {
    throw new Error(`Unsupported GGUF version: ${version}`);
  }
  const tensorCount = Number(r.u64());
  const kvCount = Number(r.u64());

  const metadata = {};
  for (let i = 0; i < kvCount; i++) {
    const key = r.str();
    const type = r.u32();
    metadata[key] = r.readVal(type);
  }

  const arch = metadata['general.architecture'] || 'unknown';
  const fileTypeId = metadata['general.file_type'];
  const name = metadata['general.name'] || filePath.split('/').pop();
  const isLfm = arch === 'lfm' || arch === 'lfm2' || arch === 'lfm3' || arch === 'lfm3_omni';
  const isMmproj = arch === 'clip' || String(name).toLowerCase().includes('mmproj') || filePath.toLowerCase().includes('mmproj');
  return {
    path: filePath,
    sizeBytes: st.size,
    version,
    tensorCount,
    kvCount,
    architecture: arch,
    name,
    isLfm,
    isMmproj,
    visionLayers: metadata['clip.vision.block_count'] || null,
    visionDim: metadata['clip.vision.embedding_length'] || null,
    imageSize: metadata['clip.vision.image_size'] || null,
    patchSize: metadata['clip.vision.patch_size'] || null,
    ropeFreqBase: metadata[`${arch}.rope.freq_base`] || null,
    quantization: FILE_TYPES[fileTypeId] || metadata['general.quantization_version'] || 'unknown',
    contextLength: metadata[`${arch}.context_length`] || null,
    embeddingLength: metadata[`${arch}.embedding_length`] || null,
    blockCount: metadata[`${arch}.block_count`] || null,
    headCount: metadata[`${arch}.attention.head_count`] || null,
    hasChatTemplate: Boolean(metadata['tokenizer.chat_template']),
    metadataSample: Object.fromEntries(
      Object.entries(metadata).filter(([k, v]) => typeof v !== 'string' || (!v.startsWith('[array:') && k !== 'tokenizer.chat_template')).slice(0, 24)
    ),
    ggmlTypesKnown: Object.keys(GGML_TYPES).length,
  };
}
