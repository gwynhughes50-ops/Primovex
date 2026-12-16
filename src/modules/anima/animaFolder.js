// The Send to Anima folder on this computer, as the page sees it. The page can only ask the desktop app to save a PDF "into the Anima folder": it never names a path, so it cannot make the app write
// anywhere else (see anima_folder, choose_anima_folder and save_anima_pdf in src-tauri/src/lib.rs). Only the Windows desktop app has one; a phone or a browser has no folder to save into.
export const folderAvailable = () => Boolean(globalThis.__TAURI_INTERNALS__);
const call = async (command, args) => { const { invoke } = await import("@tauri-apps/api/core"); return invoke(command, args); };

export const animaFolder = {
  get: async () => (folderAvailable() ? call("anima_folder") : { path: "", exists: false }),
  choose: async () => (await call("choose_anima_folder")) || "",
  forget: () => call("forget_anima_folder"),
  save: (name, bytes) => call("save_anima_pdf", { fileName: name, bytes: Array.from(bytes) }),
};
