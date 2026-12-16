import { averageBrightness } from "./scanGuide";

// Turning what the camera sees (or a photo chosen from the phone) into a page: a JPEG no bigger than it needs to be to read a letter. Browser only (canvas); the geometry lives in scanGuide.js.
const LONGEST = 2000;
const QUALITY = 0.78;

const blobOf = (canvas, quality) => new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));

// Draws a region of a picture source (a video frame or an image) onto a white canvas no larger than LONGEST, and returns the page: { jpeg, width, height, url, brightness }.
export async function pageFromSource(source, region) {
  const { sx, sy, sw, sh } = region;
  const scale = Math.min(1, LONGEST / Math.max(sw, sh));
  const width = Math.max(1, Math.round(sw * scale));
  const height = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(source, sx, sy, sw, sh, 0, 0, width, height);
  // how light the page is, from a small sample
  const small = context.getImageData(0, 0, width, height, { colorSpace: "srgb" });
  const brightness = averageBrightness(small.data, Math.max(1, Math.round((width * height) / 20000)));
  let blob = await blobOf(canvas, QUALITY);
  if (!blob) throw new Error("That photo could not be read. Take it again.");
  if (blob.size > 900 * 1024) blob = (await blobOf(canvas, 0.62)) || blob; // a very detailed photo is made a little smaller so a long letter still fits in one go
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), width, height, url: URL.createObjectURL(blob), brightness };
}

// A photo chosen or taken with the phone's own camera (no guide lines), used when the live camera cannot be opened.
export async function pageFromFile(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try { return await pageFromSource(bitmap, { sx: 0, sy: 0, sw: bitmap.width, sh: bitmap.height }); } finally { bitmap.close?.(); }
}
