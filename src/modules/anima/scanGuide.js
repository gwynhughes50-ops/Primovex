// The guide on the camera screen, like the frame a banking app shows for a cheque: a page-shaped box to fit the letter inside, and the working-out that keeps only what is inside it.
// Pure geometry and a light check, with no camera, so it can be tested.

// A4 is 1 : 1.414. The frame is as large as fits the camera view with a margin, leaving room above it for the instruction.
export const A4 = Math.SQRT2;

// The guide frame inside a box (the camera view on screen), in the box's own pixels. landscape: a letter that is wider than it is tall.
export function guideFrame({ boxW, boxH, landscape = false, margin = 18, topRoom = 56, bottomRoom = 24 } = {}) {
  const ratio = landscape ? A4 : 1 / A4; // width / height
  const availW = Math.max(40, boxW - 2 * margin);
  const availH = Math.max(40, boxH - 2 * margin - topRoom - bottomRoom);
  let w = availW;
  let h = w / ratio;
  if (h > availH) { h = availH; w = h * ratio; }
  const x = (boxW - w) / 2;
  const y = margin + topRoom + (availH - h) / 2;
  return { x, y, w, h };
}

// Where the guide frame lies in the video's own pixels. The video fills the box with object-fit: cover (it is scaled up until it covers the box, and the overflow is cut off evenly), so a point in the
// box maps back to the video by that one scale and offset. Returns { sx, sy, sw, sh } clipped to the video.
export function cropInVideo({ videoW, videoH, boxW, boxH, frame, pad = 0.015 }) {
  const scale = Math.max(boxW / videoW, boxH / videoH);
  const shownW = videoW * scale;
  const shownH = videoH * scale;
  const offsetX = (shownW - boxW) / 2;
  const offsetY = (shownH - boxH) / 2;
  // a hair inside the lines, so the lines themselves (and the table beyond them) are not in the picture
  const padX = frame.w * pad;
  const padY = frame.h * pad;
  let sx = (frame.x + padX + offsetX) / scale;
  let sy = (frame.y + padY + offsetY) / scale;
  let sw = (frame.w - 2 * padX) / scale;
  let sh = (frame.h - 2 * padY) / scale;
  sx = Math.max(0, sx); sy = Math.max(0, sy);
  sw = Math.min(videoW - sx, sw); sh = Math.min(videoH - sy, sh);
  return { sx: Math.round(sx), sy: Math.round(sy), sw: Math.max(1, Math.round(sw)), sh: Math.max(1, Math.round(sh)) };
}

// The picture's average brightness (0 to 255) from RGBA pixel data, sampled so it is quick. A letter should be light paper: very dark means a bad light or a covered lens.
export function averageBrightness(rgba, step = 16) {
  if (!rgba?.length) return 0;
  let total = 0;
  let count = 0;
  for (let i = 0; i + 2 < rgba.length; i += 4 * step) { total += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]; count += 1; }
  return count ? total / count : 0;
}

// One sentence about a photo just taken, or "" when it looks fine. Only brightness is judged: it cannot tell blur from a plain page, so the person still looks at the preview before keeping it.
export function lightAdvice(brightness) {
  if (brightness < 70) return "It looks dark. Move to a brighter light, or turn the lights on, and take it again.";
  if (brightness > 245) return "It looks washed out. Move away from the glare, or tilt the page, and take it again.";
  return "";
}

// The instruction under the frame
export const GUIDE_TEXT = "Lay the letter flat. Fit all four corners inside the lines. Good light, no shadow.";
