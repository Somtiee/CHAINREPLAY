// Prints an MP4's structure summary: tracks, timescales, sample counts and total duration per track (handles fragmented MP4).
import { readFileSync } from "node:fs";
const b = readFileSync(process.argv[2]);
const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "moof", "traf", "mvex", "edts", "dinf"]);
const tracks = {}; const info = { mvhd: null, fragments: 0 };
let curTraf = null;
function walk(s, e, path) {
  let i = s;
  while (i + 8 <= e) {
    let size = b.readUInt32BE(i); const type = b.toString("ascii", i + 4, i + 8); let hdr = 8;
    if (size === 1) { size = Number(b.readBigUInt64BE(i + 8)); hdr = 16; }
    if (size === 0) size = e - i;
    const body = i + hdr;
    if (type === "mvhd") { const v = b[body]; info.mvhd = v === 1 ? { ts: b.readUInt32BE(body + 20), dur: Number(b.readBigUInt64BE(body + 24)) } : { ts: b.readUInt32BE(body + 12), dur: b.readUInt32BE(body + 16) }; }
    if (type === "tkhd") { const v = b[body]; const id = v === 1 ? b.readUInt32BE(body + 20) : b.readUInt32BE(body + 12); tracks[id] ??= { id, samples: 0, dur: 0 }; curTraf = tracks[id]; }
    if (type === "mdhd") { const v = b[body]; curTraf.ts = v === 1 ? b.readUInt32BE(body + 20) : b.readUInt32BE(body + 12); curTraf.mdhdDur = v === 1 ? Number(b.readBigUInt64BE(body + 24)) : b.readUInt32BE(body + 16); }
    if (type === "hdlr") curTraf.kind = b.toString("ascii", body + 8, body + 12);
    if (type === "trex") { const id = b.readUInt32BE(body + 4); tracks[id].defDur = b.readUInt32BE(body + 12); }
    if (type === "moof") info.fragments++;
    if (type === "tfhd") { const flags = b.readUInt32BE(body) & 0xffffff; const id = b.readUInt32BE(body + 4); curTraf = tracks[id]; let o = body + 8; if (flags & 1) o += 8; if (flags & 2) o += 4; curTraf.fragDefDur = flags & 8 ? b.readUInt32BE(o) : curTraf.defDur; }
    if (type === "trun") { const flags = b.readUInt32BE(body) & 0xffffff; const n = b.readUInt32BE(body + 4); let o = body + 8; if (flags & 1) o += 4; if (flags & 4) o += 4; let d = 0; for (let k = 0; k < n; k++) { if (flags & 0x100) { d += b.readUInt32BE(o); o += 4; } else d += curTraf.fragDefDur ?? 0; if (flags & 0x200) o += 4; if (flags & 0x400) o += 4; if (flags & 0x800) o += 4; } curTraf.samples += n; curTraf.dur += d; }
    if (type === "stts") { const n = b.readUInt32BE(body + 4); for (let k = 0; k < n; k++) { const c = b.readUInt32BE(body + 8 + k * 8), d = b.readUInt32BE(body + 12 + k * 8); curTraf.samples += c; curTraf.dur += c * d; } }
    if (CONTAINERS.has(type)) walk(body, i + size, path + "/" + type);
    i += size;
  }
}
walk(0, b.length, "");
const out = { bytes: b.length, mvhd: info.mvhd && { ...info.mvhd, seconds: info.mvhd.dur / info.mvhd.ts }, fragments: info.fragments, tracks: Object.values(tracks).map((t) => ({ id: t.id, kind: t.kind, timescale: t.ts, samples: t.samples, seconds: t.ts ? Number((t.dur / t.ts).toFixed(3)) : null, mdhdSeconds: t.ts ? t.mdhdDur / t.ts : null })) };
console.log(JSON.stringify(out, null, 1));
