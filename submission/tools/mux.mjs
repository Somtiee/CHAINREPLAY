// Minimal MP4 (ISO BMFF) muxer for one H.264 video track and one AAC audio track, "faststart" layout
// (ftyp, moov, mdat). Input: encoded chunks from WebCodecs (AVC format + avcC description, raw AAC + AudioSpecificConfig).
// Submission tooling only; no dependencies.
import { openSync, writeSync, closeSync } from "node:fs";

const u8 = (n) => Buffer.from([n & 0xff]);
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const str = (s) => Buffer.from(s, "ascii");
const box = (type, ...parts) => { const body = Buffer.concat(parts.flat()); return Buffer.concat([u32(body.length + 8), str(type), body]); };
const full = (type, version, flags, ...parts) => box(type, u8(version), Buffer.from([(flags >> 16) & 255, (flags >> 8) & 255, flags & 255]), ...parts);
const MATRIX = Buffer.concat([u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000)]);

function descLen(n) { // MPEG-4 descriptor length, 4-byte form
  return Buffer.from([0x80 | ((n >> 21) & 0x7f), 0x80 | ((n >> 14) & 0x7f), 0x80 | ((n >> 7) & 0x7f), n & 0x7f]);
}
function esds(asc, bitrate) {
  const dsi = Buffer.concat([u8(0x05), descLen(asc.length), asc]);
  const dcd = Buffer.concat([u8(0x04), descLen(13 + dsi.length), u8(0x40), u8(0x15), Buffer.from([0, 0, 0]), u32(bitrate), u32(bitrate), dsi]);
  const sl = Buffer.concat([u8(0x06), descLen(1), u8(0x02)]);
  const es = Buffer.concat([u8(0x03), descLen(3 + dcd.length + sl.length), u16(1), u8(0), dcd, sl]);
  return full("esds", 0, 0, es);
}

function stbl(t, offsets) {
  // stts (run-length of durations)
  const runs = [];
  for (const s of t.samples) { const last = runs.at(-1); if (last && last[1] === s.dur) last[0]++; else runs.push([1, s.dur]); }
  const stts = full("stts", 0, 0, u32(runs.length), ...runs.map(([c, d]) => Buffer.concat([u32(c), u32(d)])));
  const stsc = full("stsc", 0, 0, u32(1), u32(1), u32(1), u32(1)); // one sample per chunk
  const stsz = full("stsz", 0, 0, u32(0), u32(t.samples.length), ...t.samples.map((s) => u32(s.size)));
  const stco = full("stco", 0, 0, u32(offsets.length), ...offsets.map((o) => u32(o)));
  const parts = [t.stsd, stts];
  if (t.kind === "vide") { const keys = t.samples.map((s, i) => (s.key ? i + 1 : 0)).filter(Boolean); parts.push(full("stss", 0, 0, u32(keys.length), ...keys.map((k) => u32(k)))); }
  parts.push(stsc, stsz, stco);
  return box("stbl", ...parts);
}

function trak(t, id, offsets, movieDurMs) {
  const mediaDur = t.samples.reduce((a, s) => a + s.dur, 0);
  const tkhd = full("tkhd", 0, 3, u32(0), u32(0), u32(id), u32(0), u32(movieDurMs), Buffer.alloc(8), u16(0), u16(t.kind === "soun" ? 1 : 0), u16(t.kind === "soun" ? 0x0100 : 0), u16(0), MATRIX, u32((t.width ?? 0) << 16), u32((t.height ?? 0) << 16));
  const mdhd = full("mdhd", 0, 0, u32(0), u32(0), u32(t.timescale), u32(mediaDur), u16(0x55c4), u16(0)); // language "und"
  const hdlr = full("hdlr", 0, 0, u32(0), str(t.kind), Buffer.alloc(12), str(t.kind === "vide" ? "VideoHandler\0" : "SoundHandler\0"));
  const xmhd = t.kind === "vide" ? full("vmhd", 0, 1, Buffer.alloc(8)) : full("smhd", 0, 0, Buffer.alloc(4));
  const dinf = box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1)));
  return box("trak", tkhd, box("mdia", mdhd, hdlr, box("minf", xmhd, dinf, stbl(t, offsets))));
}

/**
 * video: { width, height, timescale, avcC: Buffer, samples: [{ data: Buffer, dur, key }] }
 * audio: { sampleRate, channels, asc: Buffer, bitrate, samples: [{ data: Buffer, dur }] }  (dur in sample-rate units)
 */
export function writeMp4(path, video, audio) {
  const vt = {
    kind: "vide", timescale: video.timescale, width: video.width, height: video.height,
    samples: video.samples.map((s) => ({ size: s.data.length, dur: s.dur, key: s.key, data: s.data })),
    stsd: full("stsd", 0, 0, u32(1), box("avc1", Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(video.width), u16(video.height), u32(0x00480000), u32(0x00480000), u32(0), u16(1), Buffer.alloc(32), u16(0x18), u16(0xffff), box("avcC", video.avcC), box("pasp", u32(1), u32(1))))
  };
  const at = {
    kind: "soun", timescale: audio.sampleRate,
    samples: audio.samples.map((s) => ({ size: s.data.length, dur: s.dur, data: s.data })),
    stsd: full("stsd", 0, 0, u32(1), box("mp4a", Buffer.alloc(6), u16(1), Buffer.alloc(8), u16(audio.channels), u16(16), u16(0), u16(0), u32(audio.sampleRate << 16), esds(audio.asc, audio.bitrate)))
  };
  const vDurMs = Math.round((vt.samples.reduce((a, s) => a + s.dur, 0) / vt.timescale) * 1000);
  const aDurMs = Math.round((at.samples.reduce((a, s) => a + s.dur, 0) / at.timescale) * 1000);
  const movieDurMs = Math.max(vDurMs, aDurMs);
  // Interleave samples by decode time.
  const order = [];
  let vi = 0, ai = 0, vT = 0, aT = 0;
  while (vi < vt.samples.length || ai < at.samples.length) {
    const vNext = vi < vt.samples.length ? vT / vt.timescale : Infinity;
    const aNext = ai < at.samples.length ? aT / at.timescale : Infinity;
    if (vNext <= aNext) { order.push(["v", vi]); vT += vt.samples[vi++].dur; } else { order.push(["a", ai]); aT += at.samples[ai++].dur; }
  }
  const ftyp = box("ftyp", str("isom"), u32(0x200), str("isom"), str("iso2"), str("avc1"), str("mp41"));
  const build = (vOff, aOff) => box("moov", full("mvhd", 0, 0, u32(0), u32(0), u32(1000), u32(movieDurMs), u32(0x10000), u16(0x0100), Buffer.alloc(10), MATRIX, Buffer.alloc(24), u32(3)), trak(vt, 1, vOff, movieDurMs), trak(at, 2, aOff, movieDurMs));
  const zeroV = vt.samples.map(() => 0), zeroA = at.samples.map(() => 0);
  const moovSize = build(zeroV, zeroA).length;
  let pos = ftyp.length + moovSize + 8; // mdat header
  const vOff = new Array(vt.samples.length), aOff = new Array(at.samples.length);
  for (const [k, i] of order) { const s = k === "v" ? vt.samples[i] : at.samples[i]; (k === "v" ? vOff : aOff)[i] = pos; pos += s.size; }
  const moov = build(vOff, aOff);
  if (moov.length !== moovSize) throw new Error("moov size changed");
  const mdatSize = pos - ftyp.length - moovSize;
  const fd = openSync(path, "w");
  writeSync(fd, ftyp); writeSync(fd, moov); writeSync(fd, Buffer.concat([u32(mdatSize), str("mdat")]));
  for (const [k, i] of order) writeSync(fd, (k === "v" ? vt.samples[i] : at.samples[i]).data);
  closeSync(fd);
  return { bytes: pos, durationMs: movieDurMs, videoSamples: vt.samples.length, audioSamples: at.samples.length, keyframes: vt.samples.filter((s) => s.key).length };
}
