// Send to Anima: the multi-page PDF, the camera guide, the work PC's pickup, and the guarantees that keep it off and keep it inside its folder.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { imagesToPdf, MAX_PAGES } from "../src/modules/anima/animaPdf.js";
import { A4, GUIDE_TEXT, averageBrightness, cropInVideo, guideFrame, lightAdvice } from "../src/modules/anima/scanGuide.js";
import { codeOf, pickupOnce, pickupWords, savedStore } from "../src/modules/anima/pickup.js";
import { OFF_BY_DEFAULT, blockedModuleDomains, moduleMode } from "../src/core/identity/moduleAccess.js";
import { ROLE_TEMPLATES } from "../src/core/identity/capabilities.js";
import { countPages, decodePdf } from "../functions/services/animaService.js";

let n = 0;
const t = (name, fn) => Promise.resolve(fn()).then(() => { n += 1; console.log(`ok  ${name}`); });
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const jpeg = (size = 50) => { const b = new Uint8Array(size); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; return b; };

await t("several photos become one PDF, a page each, and the server accepts it and counts the same pages", () => {
  const pdf = imagesToPdf([{ jpeg: jpeg(), width: 1200, height: 1600 }, { jpeg: jpeg(), width: 1200, height: 1600 }, { jpeg: jpeg(), width: 1600, height: 1000 }]);
  const text = Buffer.from(pdf).toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4"));
  assert.match(text, /\/Count 3/);
  assert.equal((text.match(/\/Type \/Page /g) || []).length, 3);
  assert.match(text, /\/MediaBox \[0 0 842 595\]/, "a wide photo gets a wide page");
  assert.equal(countPages(Buffer.from(pdf)), 3, "the server counts the pages the phone made");
  assert.equal(decodePdf(Buffer.from(pdf).toString("base64")).length, pdf.length, "and takes the file");
  // the cross-reference table points at each object
  const xref = Number(/startxref\n(\d+)/.exec(text)[1]);
  assert.ok(text.slice(xref).startsWith("xref\n0 12"), "1 + catalog + pages + 3 per page");
  const entries = [...text.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
  entries.forEach((offset, i) => assert.ok(text.slice(offset).startsWith(`${i + 1} 0 obj`), `object ${i + 1} is where the table says`));
  assert.throws(() => imagesToPdf([]), /nothing to send/);
  assert.throws(() => imagesToPdf([{ jpeg: new Uint8Array(10), width: 10, height: 10 }]), /Page 1 is not a photo/);
  assert.throws(() => imagesToPdf(Array.from({ length: MAX_PAGES + 1 }, () => ({ jpeg: jpeg(), width: 10, height: 10 }))), /more than/);
});

await t("the guide frame is a page shape that fits the screen, clear of the shutter, and can turn on its side", () => {
  const tall = guideFrame({ boxW: 400, boxH: 800 });
  assert.ok(Math.abs(tall.h / tall.w - A4) < 0.01, "a tall page");
  assert.ok(tall.x >= 18 - 0.01 && tall.x + tall.w <= 400 - 18 + 0.01 && tall.y >= 56 && tall.y + tall.h <= 800, "inside the camera view with room above for the instruction");
  assert.ok(Math.abs(tall.x - (400 - tall.x - tall.w)) < 0.01, "centred across");
  const wide = guideFrame({ boxW: 400, boxH: 800, landscape: true });
  assert.ok(Math.abs(wide.w / wide.h - A4) < 0.01, "a wide page");
  assert.ok(wide.w <= 400 - 36 + 0.01);
  const small = guideFrame({ boxW: 300, boxH: 300 });
  assert.ok(small.w > 0 && small.h > 0 && small.y + small.h <= 300, "never negative on a tiny screen");
  assert.match(GUIDE_TEXT, /four corners inside the lines/);
});

await t("only what is inside the lines is kept: the frame maps back onto the camera picture", () => {
  const box = { boxW: 400, boxH: 800 };
  const video = { videoW: 1920, videoH: 1080 }; // a landscape camera in a tall box: the sides are cut off (object-fit: cover)
  const frame = guideFrame(box);
  const crop = cropInVideo({ ...video, ...box, frame, pad: 0 });
  const scale = Math.max(box.boxW / video.videoW, box.boxH / video.videoH);
  const offsetX = (video.videoW * scale - box.boxW) / 2;
  assert.ok(Math.abs(crop.sx * scale - offsetX - frame.x) < 1.5, "left edge");
  assert.ok(Math.abs((crop.sx + crop.sw) * scale - offsetX - (frame.x + frame.w)) < 1.5, "right edge");
  assert.ok(Math.abs(crop.sy * scale - frame.y) < 1.5, "top edge");
  assert.ok(Math.abs(crop.sw / crop.sh - frame.w / frame.h) < 0.01, "the same shape as the frame");
  assert.ok(crop.sx >= 0 && crop.sy >= 0 && crop.sx + crop.sw <= 1920 && crop.sy + crop.sh <= 1080, "inside the picture");
  const padded = cropInVideo({ ...video, ...box, frame, pad: 0.02 });
  assert.ok(padded.sw < crop.sw && padded.sx > crop.sx, "a hair inside the lines, so the lines themselves are not in the picture");
  // a camera that is taller than the box: the top and bottom are cut instead
  const tallVideo = cropInVideo({ videoW: 1080, videoH: 2400, boxW: 400, boxH: 800, frame, pad: 0 });
  assert.ok(tallVideo.sx >= 0 && tallVideo.sy >= 0 && tallVideo.sy + tallVideo.sh <= 2400);
});

await t("a dark or glary photo is flagged, a normal one is not", () => {
  const rgba = (v) => new Uint8ClampedArray(Array.from({ length: 4 * 400 }, (_, i) => (i % 4 === 3 ? 255 : v)));
  assert.ok(Math.abs(averageBrightness(rgba(200)) - 200) < 1);
  assert.match(lightAdvice(averageBrightness(rgba(40))), /dark/);
  assert.match(lightAdvice(averageBrightness(rgba(250))), /washed out/);
  assert.equal(lightAdvice(averageBrightness(rgba(190))), "");
  assert.equal(averageBrightness(new Uint8ClampedArray()), 0);
});

// ---- the work PC ----
const memory = () => { const set = new Set(); return { has: (id) => set.has(id), add: (id) => set.add(id), remove: (id) => set.delete(id), set }; };
const letterB64 = Buffer.from("%PDF-1.4 letter").toString("base64");
function fakeApi({ rows, doneFails = 0, saveFails = null }) {
  const calls = [];
  let doneFailures = doneFails;
  return {
    calls,
    api: {
      waiting: async () => rows.map((id) => ({ id })),
      fetch: async (id) => { calls.push(`fetch ${id}`); return { name: `Letter ${id}`, base64: letterB64 }; },
      delivered: async (id, ok, problem) => { calls.push(`done ${id} ${ok}${problem ? ` ${problem}` : ""}`); if (ok && doneFailures > 0) { doneFailures -= 1; throw new Error("network"); } },
    },
    save: async (name) => { calls.push(`save ${name}`); if (saveFails) throw new Error(saveFails); },
  };
}

await t("the work PC saves a letter into the folder first and only then says it is done", async () => {
  const f = fakeApi({ rows: ["a", "b"] });
  const result = await pickupOnce({ api: f.api, save: f.save, saved: memory() });
  assert.deepEqual(f.calls, ["fetch a", "save Letter a", "done a true", "fetch b", "save Letter b", "done b true"]);
  assert.equal(result.delivered, 2);
  assert.equal(pickupWords(result), "2 of 2 saved into the folder.");
  assert.equal(pickupWords({ waiting: 0, delivered: 0, problem: "" }), "Nothing is waiting.");
});

await t("a folder that cannot be written stops the round and reports a short code, without using up the other letters", async () => {
  const f = fakeApi({ rows: ["a", "b", "c"], saveFails: "folder-missing: The Send to Anima folder cannot be reached." });
  const result = await pickupOnce({ api: f.api, save: f.save, saved: memory() });
  assert.deepEqual(f.calls, ["fetch a", "save Letter a", "done a false folder-missing"]);
  assert.equal(result.problem, "folder-missing"); assert.equal(result.delivered, 0);
  assert.match(pickupWords(result), /cannot be reached/);
  assert.equal(codeOf(new Error("save-failed: no")), "save-failed"); assert.equal(codeOf(new Error("Something odd")), "other"); assert.equal(codeOf("too-large: big"), "too-large");
});

await t("a letter that was saved but whose 'done' message got lost is NOT saved into the folder twice", async () => {
  const saved = memory();
  const first = fakeApi({ rows: ["a"], doneFails: 1 });
  await assert.rejects(() => pickupOnce({ api: first.api, save: first.save, saved }), /network/);
  assert.deepEqual(first.calls, ["fetch a", "save Letter a", "done a true"]);
  assert.equal(saved.has("a"), true, "remembered as saved");
  const second = fakeApi({ rows: ["a"] });
  const result = await pickupOnce({ api: second.api, save: second.save, saved });
  assert.deepEqual(second.calls, ["done a true"], "only the message is repeated: no fetch, no second copy in the folder");
  assert.equal(result.delivered, 1); assert.equal(saved.has("a"), false);
});

await t("the remembered letters survive a restart (this computer's own storage)", () => {
  const data = {};
  const storage = { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
  savedStore(storage).add("x");
  assert.equal(savedStore(storage).has("x"), true);
  savedStore(storage).remove("x");
  assert.equal(savedStore(storage).has("x"), false);
  assert.equal(savedStore({ getItem: () => "not json", setItem: () => {} }).has("x"), false, "damaged storage is not fatal");
});

// ---- off, and kept in its place ----
await t("it is off until deliberately switched on, and only the Practice Manager has the permissions by default", () => {
  assert.ok(OFF_BY_DEFAULT.includes("anima"));
  assert.equal(moduleMode("anima", undefined, "u1"), "off");
  assert.ok(blockedModuleDomains({ toggles: {}, uid: "u1" }).includes("anima"), "its permissions are taken away while the switch is off");
  assert.ok(!blockedModuleDomains({ toggles: { anima: { disabled: true, allowUids: ["u1"] } }, uid: "u1" }).includes("anima"), "only me");
  assert.ok(ROLE_TEMPLATES["Practice Manager"].includes("anima.send") && ROLE_TEMPLATES["Practice Manager"].includes("anima.deliver"));
  for (const role of Object.keys(ROLE_TEMPLATES).filter((r) => r !== "Practice Manager" && r !== "System Admin")) {
    assert.ok(!ROLE_TEMPLATES[role].some((c) => c.startsWith("anima.")), `${role} has none`);
  }
});

await t("the desktop app can only save a PDF into the one chosen folder; the page never names a path", () => {
  const rust = read("src-tauri/src/lib.rs");
  const save = rust.slice(rust.indexOf("fn save_anima_pdf"), rust.indexOf("// The Incoming scans folder"));
  assert.match(save, /fn save_anima_pdf\(app: tauri::AppHandle, file_name: String, bytes: Vec<u8>\)/, "a file name and the bytes: no folder, no path");
  assert.match(save, /b"%PDF-"/); assert.match(save, /create_new\(true\)/, "never overwrites");
  assert.match(save, /if folder\.is_empty\(\)[\s\S]*folder-not-set/); assert.match(save, /!dir\.is_dir\(\)[\s\S]*folder-missing/);
  assert.match(rust, /anima-folder\.json/, "kept apart from the Docman folders");
  assert.match(rust, /if kind != "nfw" && kind != "action"/, "the Docman rule about two folders is untouched");
  for (const command of ["anima_folder", "choose_anima_folder", "forget_anima_folder", "save_anima_pdf"]) assert.match(rust, new RegExp(`#\\[cfg\\(desktop\\)\\]\\s+${command},`), `${command} is desktop only`);
  assert.ok(!/localStorage/.test(read("src/modules/anima/animaFolder.js")), "the folder is held by the app, not the web page");
});

await t("the screens: a guide camera, a confirm before sending, nothing kept on the phone, and the PC checks the folder first", () => {
  const camera = read("src/components/anima/ScanCamera.jsx");
  assert.match(camera, /facingMode: \{ ideal: "environment" \}/); assert.match(camera, /guideFrame\(/); assert.match(camera, /cropInVideo\(/); assert.match(camera, /GUIDE_TEXT/);
  assert.match(camera, /Retake/); assert.match(camera, /Use this page/); assert.match(camera, /capture="environment"/, "the phone's own camera when the live one cannot open");
  assert.match(camera, /getTracks\(\)\.forEach\(\(t\) => t\.stop\(\)\)/, "the camera is switched off when done");
  const phone = read("src/mobile/MobileSendToAnima.jsx");
  assert.ok(phone.indexOf("Yes, send it") > 0 && /onClick=\{send\}/.test(phone) && /setConfirming\(true\)/.test(phone), "sending is behind a confirm");
  assert.ok(!/localStorage|sessionStorage|indexedDB/.test(phone + camera + read("src/modules/anima/scanImage.js")), "pages are not stored on the phone");
  const host = read("src/desktop/anima/DesktopAnimaHost.jsx");
  assert.ok(host.indexOf("folder.exists") > 0 && host.indexOf("folder.exists") < host.indexOf("pickupOnce("), "the folder is checked before any letter is touched");
  assert.match(host, /can\("anima\.deliver"\)/); assert.match(host, /isSafeSyntheticMode\(\)/);
  const page = read("src/pages/SendToAnima.jsx");
  assert.match(page, /If Anima reads that folder, it will read the test page too/, "the test page warns that Anima would read it");
  assert.match(page, /confirmTest/);
  const server = read("functions/services/animaFunctions.js");
  assert.match(server, /animaEnabledFor\(config\.data\(\), request\.auth\.uid\)/, "the switch is checked on the server");
  assert.ok(!/nodemailer|sendgrid|smtp|mail\(/i.test(server), "nothing is emailed");
  assert.match(read("functions/index.js"), /animaFunctions\(\{ db, onCall, onSchedule/);
});

await t("Add a document on the phone scans several pages with the same guide camera and reads them as one PDF", () => {
  const scan = read("src/components/anima/ScanPages.jsx");
  assert.match(scan, /<ScanCamera /); assert.match(scan, /Scan another page/); assert.match(scan, /Remove page/); assert.match(scan, /URL\.revokeObjectURL/, "the thumbnails are let go");
  const intake = read("src/components/documents/DocumentIntakePanel.jsx");
  assert.match(intake, /<ScanPages pages=\{pages\} setPages=\{setPages\} max=\{10\}/);
  assert.match(intake, /imagesToPdf\(pages\)/); assert.match(intake, /bytes\.length > MAX_FILE_BYTES/, "the 10 MB limit applies to the whole scan");
  assert.match(intake, /type: "application\/pdf"/); assert.ok(!/capture="environment"/.test(intake), "no more one-photo-at-a-time input: the guide camera has its own fallback");
  assert.ok(intake.indexOf("<ScanPages") < intake.indexOf("onDragOver="), "the scan card comes before the choose-a-file box on the phone");
  assert.match(read("src/mobile/MobileSendToAnima.jsx"), /<ScanPages /, "Send to Anima uses the same scanner");
  const pdf = Buffer.from(imagesToPdf([{ jpeg: jpeg(), width: 1200, height: 1600 }, { jpeg: jpeg(), width: 1200, height: 1600 }])).toString("latin1");
  assert.match(pdf, /\/Count 2/, "two scanned pages are one two-page PDF, as the reader accepts any PDF");
});

console.log(`\n${n} passed`);
