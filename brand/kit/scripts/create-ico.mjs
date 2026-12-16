import fs from "node:fs";

const [, , outputPath, ...inputPaths] = process.argv;
if (!outputPath || inputPaths.length === 0) {
  throw new Error("Usage: node create-ico.mjs OUTPUT.ico INPUT.png [...]");
}

const images = inputPaths.map((filePath) => {
  const data = fs.readFileSync(filePath);
  if (data.readUInt32BE(0) !== 0x89504e47) {
    throw new Error(`${filePath} is not a PNG file`);
  }
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  if (width !== height || width > 256) {
    throw new Error(`${filePath} must be square and no larger than 256px`);
  }
  return { data, width, height };
});

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);

let offset = 6 + images.length * 16;
const entries = images.map(({ data, width, height }) => {
  const entry = Buffer.alloc(16);
  entry.writeUInt8(width === 256 ? 0 : width, 0);
  entry.writeUInt8(height === 256 ? 0 : height, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(data.length, 8);
  entry.writeUInt32LE(offset, 12);
  offset += data.length;
  return entry;
});

fs.writeFileSync(outputPath, Buffer.concat([header, ...entries, ...images.map(({ data }) => data)]));
