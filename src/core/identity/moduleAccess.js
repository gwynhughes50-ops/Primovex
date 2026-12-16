// Which modules are switched off for the signed-in person (Practice Admin > Module Access, stored in
// practice_config/main.moduleToggles). A module that is switched off disappears from the menus and its screens for
// everyone except the people on its allow-list (the administrator who switched it off).
//
// ClinFlow is OFF BY DEFAULT: until someone has deliberately set it, it is treated as switched off for everyone, so a
// practice that has never touched the setting does not show it to staff. It is real-document software that uses an
// outside processor (Azure), so it only ever appears when the practice has chosen to turn it on. Demo and training
// mode use synthetic data only, so they are exempt.
//
// This is the same rule the Firestore rules and the Cloud Functions apply (functions/services/moduleAccess.js), so
// hiding it on screen is never the only thing keeping it away from staff.

// documents: the AI that reads certificates and safety data sheets dropped into Primovex. It uses an outside processor (Azure), so like ClinFlow it is off until the practice has chosen to turn it on.
// statements: clinician statements for a concern, written from a link by people who may not be signed in, and kept on the case. Off until the data protection paperwork is agreed.
// anima: Send to Anima, scanned letters held briefly in Primovex and saved by a work PC into the folder Anima watches. Off until the data protection paperwork is agreed.
export const OFF_BY_DEFAULT = ["clinflow", "documents", "statements", "anima"];

// A module is on only when explicitly set { disabled: false }; a module that is off by default and has never been
// set is off. Anything else is on unless { disabled: true }.
function isSwitchedOff(domain, toggle) {
  if (OFF_BY_DEFAULT.includes(domain)) return !toggle || toggle.disabled !== false;
  return Boolean(toggle?.disabled);
}

// Who a module is on for, as Practice Admin shows it: "everyone" (everyone with the permission), "me" (only the people on its allow-list,
// this person among them) or "off" (nobody, this person included). A module never set, and off by default, is "off".
export function moduleMode(domain, toggle, uid) {
  if (!isSwitchedOff(domain, toggle)) return "everyone";
  return Boolean(uid) && Array.isArray(toggle?.allowUids) && toggle.allowUids.includes(uid) ? "me" : "off";
}

// The setting that gives a module that mode. "me" keeps anyone already on the allow-list and adds this person.
export function moduleToggleFor(mode, uid, existing) {
  if (mode === "everyone") return { disabled: false, allowUids: [] };
  if (mode === "me") return { disabled: true, allowUids: [...new Set([...(Array.isArray(existing?.allowUids) ? existing.allowUids : []), uid].filter(Boolean))] };
  return { disabled: true, allowUids: [] };
}

// The domains (the part of a capability before the dot) that this person must not see.
//   viewingAs: a System Admin looking at the app as another role: the allow-list is about the real person, so it
//   does not apply to the role being viewed, who would not be on it.
export function blockedModuleDomains({ toggles, uid, viewingAs = false, synthetic = false } = {}) {
  const domains = new Set([...Object.keys(toggles || {}), ...(synthetic ? [] : OFF_BY_DEFAULT)]);
  return [...domains].filter((domain) => {
    if (synthetic && OFF_BY_DEFAULT.includes(domain)) return false;
    const toggle = toggles?.[domain];
    if (!isSwitchedOff(domain, toggle)) return false;
    const allowed = !viewingAs && Boolean(uid) && Array.isArray(toggle?.allowUids) && toggle.allowUids.includes(uid);
    return !allowed;
  });
}

// Should this device's ClinFlow data (the documents, original PDFs and finished packs it keeps locally) be wiped now?
// Yes when ClinFlow is off for the person signed in. Not until the practice's switch has actually been read (an
// unread switch would wipe a developer's cache every time the app starts), not while an administrator is only
// viewing as another role (the data is theirs), and not in demo or training mode.
export function shouldPurgeClinFlowLocalData({ switchLoaded, blockedDomains = [], viewingAs = false, signedIn = false, synthetic = false } = {}) {
  return Boolean(switchLoaded && signedIn && !viewingAs && !synthetic && blockedDomains.includes("clinflow"));
}
