// The work PC's side of Send to Anima: take each waiting letter from Primovex, save it into the Anima folder, and only then tell Primovex it is done (which deletes the held copy). Pure: the
// calls are passed in, so the order of things can be tested.
//
// A letter that was saved but whose "done" message did not get through (the network dropped) is remembered by its id, so the next time round it is NOT saved into the folder a second time (Anima
// would read it twice): the app only repeats the message that it is done.
export const codeOf = (error) => { const m = /^([a-z]+(?:-[a-z]+)*):/.exec(String(error?.message || error || "")); return m ? m[1] : "other"; };

const MAX_PER_ROUND = 10;

// api: { waiting(): Promise<rows[]>, fetch(id): Promise<{ name, base64 }>, delivered(id, ok, problem): Promise }
// save(name, bytes): Promise<path>   saved: { has(id), add(id), remove(id) }
export async function pickupOnce({ api, save, saved }) {
  const result = { waiting: 0, delivered: 0, problem: "", stoppedFor: "" };
  const rows = await api.waiting();
  result.waiting = rows.length;
  for (const row of rows.slice(0, MAX_PER_ROUND)) {
    if (!saved.has(row.id)) {
      const letter = await api.fetch(row.id);
      let bytes;
      try { bytes = Uint8Array.from(atob(letter.base64), (c) => c.charCodeAt(0)); } catch { await api.delivered(row.id, false, "other"); result.problem = "other"; continue; }
      try {
        await save(letter.name, bytes);
      } catch (error) {
        const code = codeOf(error);
        await api.delivered(row.id, false, code);
        result.problem = code;
        result.stoppedFor = row.id;
        break; // the folder is the problem, not this letter: do not try the rest and use up their tries
      }
      saved.add(row.id);
    }
    await api.delivered(row.id, true, "");
    saved.remove(row.id);
    result.delivered += 1;
  }
  return result;
}

// the saved-but-not-yet-confirmed ids, kept in this computer's own storage so a restart does not forget them
export function savedStore(storage = globalThis.localStorage) {
  const KEY = "primovex.anima.saved.v1";
  const read = () => { try { return new Set(JSON.parse(storage?.getItem(KEY) || "[]")); } catch { return new Set(); } };
  const write = (set) => { try { storage?.setItem(KEY, JSON.stringify([...set].slice(-200))); } catch { /* storage full or blocked: the worst case is a letter saved twice after a restart */ } };
  return { has: (id) => read().has(id), add: (id) => { const s = read(); s.add(id); write(s); }, remove: (id) => { const s = read(); s.delete(id); write(s); } };
}

// What the person is told about the last round
export function pickupWords(status) {
  if (!status) return "";
  if (status.problem === "folder-not-set") return "Choose the Send to Anima folder on this computer so letters can be saved into it.";
  if (status.problem === "folder-missing") return "The Send to Anima folder cannot be reached. Check the shared drive is connected, then choose the folder again if it has moved.";
  if (status.problem) return "A letter could not be saved into the folder. It will be tried again.";
  if (status.waiting === 0) return "Nothing is waiting.";
  return `${status.delivered} of ${status.waiting} saved into the folder.`;
}
