// The phone home's own arrangement: with nothing saved it is exactly the role's standard screen; tiles can be moved,
// taken off and added; Add only ever offers what the person may use; a locked tile stays; a permission taken away hides the tile.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getRoleHome, visibleActions } from "../src/mobile/roleHomes.js";
import { addableTiles, addTile, LOCKED_TILES, moveTiles, normalisePhoneTiles, phoneTiles, removeTile, TILE_CATALOGUE } from "../src/mobile/phoneTiles.js";
import { ROLE_TEMPLATES } from "../src/core/identity/capabilities.js";

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`ok  ${name}`); };
const keys = (tiles) => tiles.map((x) => x.key);
const ROLES = ["System Admin", "Practice Manager", "Nurse", "HCA", "Reception", "Caretaker", "Partner", "User"];
const caretakerCaps = ROLE_TEMPLATES.Caretaker;
const caretaker = getRoleHome("Caretaker", caretakerCaps);

t("with nothing saved, every role sees exactly the tiles it saw before, in the same order", () => {
  for (const role of ROLES) {
    const caps = ROLE_TEMPLATES[role];
    const home = getRoleHome(role, caps);
    for (const flags of [{}, { hasLaptop: true, hasRota: true, hasChase: true }]) {
      for (const saved of [null, undefined, {}, "nonsense", { order: [], hidden: [], added: [] }]) {
        assert.deepEqual(keys(phoneTiles(home, caps, flags, saved)), keys(visibleActions(home, caps, flags)), role);
      }
    }
  }
});

t("tiles can be moved, and the new order is kept", () => {
  const before = keys(phoneTiles(caretaker, caretakerCaps));
  const moved = [before[2], before[0], before[1], ...before.slice(3)];
  const saved = moveTiles(null, moved);
  assert.deepEqual(keys(phoneTiles(caretaker, caretakerCaps, {}, saved)), moved);
});

t("a tile that was not there when the order was saved goes at the end, and one still loading keeps its place for later", () => {
  const first = keys(phoneTiles(caretaker, caretakerCaps, { hasLaptop: true }));
  assert.ok(first.includes("my-laptop"));
  const saved = moveTiles(null, ["my-laptop", ...first.filter((k) => k !== "my-laptop")]);
  const withoutLaptopYet = keys(phoneTiles(caretaker, caretakerCaps, {}, saved));
  assert.ok(!withoutLaptopYet.includes("my-laptop"));
  const movedMeanwhile = moveTiles(saved, withoutLaptopYet.slice().reverse());
  assert.ok(movedMeanwhile.order.includes("my-laptop"));
  const rota = keys(phoneTiles(caretaker, caretakerCaps, { hasRota: true }, saved));
  assert.equal(rota.at(-1), "my-rota", "a new tile is added at the end");
});

t("a tile can be taken off and put back, and nothing else changes", () => {
  const before = keys(phoneTiles(caretaker, caretakerCaps));
  const off = removeTile(null, "messages", caretaker);
  assert.deepEqual(keys(phoneTiles(caretaker, caretakerCaps, {}, off)), before.filter((k) => k !== "messages"));
  assert.ok(keys(addableTiles(caretaker, caretakerCaps, {}, off)).includes("messages"));
  const back = addTile(off, "messages", keys(phoneTiles(caretaker, caretakerCaps, {}, off)), caretaker, caretakerCaps);
  assert.deepEqual(back.hidden, []);
  assert.deepEqual(back.added, [], "one of the role's own tiles is not recorded as an extra");
  assert.equal(keys(phoneTiles(caretaker, caretakerCaps, {}, back)).at(-1), "messages");
});

t("the caretaker's fire and water checks can be moved but not taken off, even by a tampered record", () => {
  assert.deepEqual(LOCKED_TILES.caretaker, ["checks"]);
  assert.deepEqual(removeTile(null, "checks", caretaker).hidden, []);
  const tampered = { hidden: ["checks"] };
  const tiles = phoneTiles(caretaker, caretakerCaps, {}, tampered);
  assert.equal(tiles.find((x) => x.key === "checks")?.locked, true);
  assert.equal(tiles.filter((x) => x.locked).length, 1);
  const nurse = getRoleHome("Nurse", ROLE_TEMPLATES.Nurse);
  assert.ok(phoneTiles(nurse, ROLE_TEMPLATES.Nurse).every((x) => !x.locked), "nobody else has a locked tile");
});

t("Add offers only what the person may use", () => {
  const offered = keys(addableTiles(caretaker, caretakerCaps));
  for (const key of ["temperature", "fridge-check", "significant-events", "briefing", "orb"]) assert.ok(offered.includes(key), key);
  for (const key of ["stock", "sars", "concerns", "kits", "training", "orb-voice"]) assert.ok(!offered.includes(key), key);
  const hcaHome = getRoleHome("HCA", ROLE_TEMPLATES.HCA);
  const hca = keys(addableTiles(hcaHome, ROLE_TEMPLATES.HCA));
  assert.ok(!hca.includes("sars") && !hca.includes("coshh"));
  const nobody = keys(addableTiles(getRoleHome("Someone", []), []));
  for (const tile of nobody) assert.ok(TILE_CATALOGUE.find((x) => x.key === tile)?.allowed([]), tile);
  for (const role of ROLES) {
    const caps = ROLE_TEMPLATES[role];
    const home = getRoleHome(role, caps);
    const all = [...keys(phoneTiles(home, caps)), ...keys(addableTiles(home, caps))];
    assert.equal(new Set(all).size, all.length, `${role}: a tile is never offered while it is on the screen, or offered twice`);
  }
});

t("an added tile shows, and goes again if the permission is taken away (and comes back with it)", () => {
  const caps = [...caretakerCaps, "governance.read"];
  const saved = addTile(null, "sars", keys(phoneTiles(caretaker, caps)), caretaker, caps);
  assert.deepEqual(saved.added, ["sars"]);
  assert.equal(keys(phoneTiles(caretaker, caps, {}, saved)).at(-1), "sars");
  assert.ok(!keys(phoneTiles(caretaker, caretakerCaps, {}, saved)).includes("sars"), "no permission, no tile");
  assert.ok(!keys(addableTiles(caretaker, caretakerCaps, {}, saved)).includes("sars"));
  assert.ok(keys(phoneTiles(caretaker, caps, {}, saved)).includes("sars"));
  const off = removeTile(saved, "sars", caretaker);
  assert.deepEqual(off.added, []);
  assert.ok(!keys(phoneTiles(caretaker, caps, {}, off)).includes("sars"));
});

t("a record with nonsense in it is read safely", () => {
  assert.deepEqual(normalisePhoneTiles({ order: "x", hidden: [1, null, "stock", "stock", "y".repeat(80)], added: {} }), { order: [], hidden: ["stock"], added: [] });
  assert.ok(keys(phoneTiles(caretaker, caretakerCaps, {}, { added: ["no-such-tile"], order: ["also-not"] })).length > 0);
});

t("every tile that can be added opens something on the phone", () => {
  const layout = readFileSync(new URL("../src/mobile/MobileLayout.jsx", import.meta.url), "utf8");
  for (const tile of TILE_CATALOGUE) assert.ok(layout.includes(`case "${tile.key}":`), `${tile.key} has no action`);
});

t("the arrangement is saved on the person's own record, and a preview of another role saves nothing", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  assert.match(read("../src/mobile/phoneTilesStore.js"), /doc\(db, "users", uid\)/);
  const home = read("../src/mobile/RoleAdaptiveMobileHome.jsx");
  assert.match(home, /const saved = viewingAs \? null : profile\?\.phoneHome/);
  assert.match(home, /if \(viewingAs\) return;\s+savePhoneTiles/);
});

console.log(`\n${n} checks passed`);
