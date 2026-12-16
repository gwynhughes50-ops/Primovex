// Several photographed pages as one PDF, a page for each photo, so a letter of three sheets goes to Anima as one file. Pure: bytes in, bytes out. Each photo (a JPEG) fills its page with a small margin
// and is not altered; a landscape photo gets a landscape page.
const enc = new TextEncoder();
const bytesOf = (text) => enc.encode(text);

export const MAX_PAGES = 30;

const isJpeg = (b) => b instanceof Uint8Array && b.length > 3 && b[0] === 0xff && b[1] === 0xd8;

// pages: [{ jpeg: Uint8Array, width, height }]
export function imagesToPdf(pages) {
  if (!Array.isArray(pages) || !pages.length) throw new Error("There is nothing to send yet. Take a photo of the first page.");
  if (pages.length > MAX_PAGES) throw new Error(`That is more than ${MAX_PAGES} pages. Send the letter in two parts.`);
  const parts = [];
  const offsets = [];
  let length = 0;
  const push = (chunk) => { const b = chunk instanceof Uint8Array ? chunk : bytesOf(chunk); parts.push(b); length += b.length; };
  const object = (n, head, stream) => {
    offsets[n] = length;
    push(`${n} 0 obj\n${head}\n`);
    if (stream) { push("stream\n"); push(stream); push("\nendstream\n"); }
    push("endobj\n");
  };

  push("%PDF-1.4\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ");
  object(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);

  pages.forEach((page, i) => {
    const w = Math.max(1, Math.floor(Number(page.width) || 0));
    const h = Math.max(1, Math.floor(Number(page.height) || 0));
    if (!isJpeg(page.jpeg)) throw new Error(`Page ${i + 1} is not a photo that can be sent. Take it again.`);
    const landscape = w > h;
    const PAGE_W = landscape ? 842 : 595;
    const PAGE_H = landscape ? 595 : 842;
    const MARGIN = 18;
    const scale = Math.min((PAGE_W - 2 * MARGIN) / w, (PAGE_H - 2 * MARGIN) / h);
    const drawW = +(w * scale).toFixed(2);
    const drawH = +(h * scale).toFixed(2);
    const x = +((PAGE_W - drawW) / 2).toFixed(2);
    const y = +((PAGE_H - drawH) / 2).toFixed(2);
    const content = bytesOf(`q ${drawW} 0 0 ${drawH} ${x} ${y} cm /Im0 Do Q`);
    const base = 3 + i * 3;
    object(base, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /XObject << /Im0 ${base + 1} 0 R >> >> /Contents ${base + 2} 0 R >>`);
    object(base + 1, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>`, page.jpeg);
    object(base + 2, `<< /Length ${content.length} >>`, content);
  });

  const count = 3 + pages.length * 3;
  const xref = length;
  push(`xref\n0 ${count}\n0000000000 65535 f \n${Array.from({ length: count - 1 }, (_, k) => `${String(offsets[k + 1]).padStart(10, "0")} 00000 n \n`).join("")}`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
