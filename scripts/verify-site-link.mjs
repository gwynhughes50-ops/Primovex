// Covers linking the Space Registry's sites to Practice Admin's
// (src/modules/sense/services/siteLink.js).
import assert from "node:assert/strict";
import { createLinkedSite, linkSite, planSiteLinks, reconcileLinkedNames, roomsOfPractice, spaceNamesForSite, BOTH_SITES, isBothSites } from "../src/modules/sense/services/siteLink.js";

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok  " + name); };

const registry = () => ({
  sites: [{ id: "SITE-MAIN", name: "Main Surgery", status: "active" }],
  floors: [{ id: "FLOOR-GROUND", siteId: "SITE-MAIN", name: "Ground Floor", order: 0 }],
  zones: [{ id: "ZONE-CLINICAL", siteId: "SITE-MAIN", name: "Clinical" }],
  spaces: [
    { id: "SP-1", name: "Treatment Room 1", siteId: "SITE-MAIN", site: "Main Surgery", status: "ready" },
    { id: "SP-2", name: "Store Room", siteId: "SITE-MAIN", site: "Main Surgery", status: "ready" },
    { id: "SP-3", name: "Old Cupboard", siteId: "SITE-MAIN", status: "archived" },
  ],
});
const main = { id: "ps-main", name: "Main Surgery" };
const branch = { id: "ps-branch", name: "Branch Surgery" };

t("planSiteLinks: a same-named site is suggested, never auto-applied", () => {
  const plan = planSiteLinks(registry().sites, [main, branch]);
  assert.equal(plan.rows[0].suggested.id, "SITE-MAIN");
  assert.equal(plan.rows[0].linked, null);
  assert.equal(plan.rows[1].suggested, null);
  assert.equal(plan.unlinked.length, 1);
});
t("planSiteLinks: names match ignoring case and punctuation", () => {
  assert.equal(planSiteLinks([{ id: "S", name: "main  surgery!" }], [main]).rows[0].suggested.id, "S");
});

t("linkSite: links, renames, and updates the name stored on its spaces", () => {
  const next = linkSite(registry(), "SITE-MAIN", { id: "ps-main", name: "Main Site" });
  assert.equal(next.sites[0].practiceSiteId, "ps-main");
  assert.equal(next.sites[0].name, "Main Site");
  assert.equal(next.sites[0].id, "SITE-MAIN"); // ids never change
  assert.equal(next.spaces[0].siteName, "Main Site");
  assert.equal(next.spaces[0].siteId, "SITE-MAIN");
});

t("createLinkedSite: new linked site with a ground floor and the standard zones", () => {
  const next = createLinkedSite(registry(), branch);
  const site = next.sites.find((s) => s.practiceSiteId === "ps-branch");
  assert.ok(site && site.name === "Branch Surgery");
  assert.equal(next.floors.filter((f) => f.siteId === site.id).length, 1);
  assert.ok(next.zones.filter((z) => z.siteId === site.id).length >= 4);
  assert.equal(new Set(next.zones.map((z) => z.id)).size, next.zones.length); // ids unique
  assert.equal(next.sites.length, 2);
});
t("createLinkedSite: doing it twice doesn't duplicate", () => {
  const once = createLinkedSite(registry(), branch);
  assert.equal(createLinkedSite(once, branch).sites.length, 2);
});

t("reconcileLinkedNames: a rename in Practice Admin reaches the registry", () => {
  const linked = linkSite(registry(), "SITE-MAIN", main);
  const next = reconcileLinkedNames(linked, [{ id: "ps-main", name: "Main Site" }]);
  assert.equal(next.sites[0].name, "Main Site");
  assert.equal(next.spaces[0].siteName, "Main Site");
});
t("reconcileLinkedNames: nothing to change returns the same object", () => {
  const linked = linkSite(registry(), "SITE-MAIN", main);
  assert.equal(reconcileLinkedNames(linked, [main]), linked);
  assert.equal(reconcileLinkedNames(registry(), [main]).sites[0].practiceSiteId, undefined); // unlinked untouched
});

t("spaceNamesForSite: only that site's rooms, archived excluded, sorted", () => {
  let state = linkSite(registry(), "SITE-MAIN", main);
  state = createLinkedSite(state, branch);
  state = { ...state, spaces: [...state.spaces, { id: "SP-9", name: "Branch Store", siteId: state.sites[1].id, status: "ready" }] };
  assert.deepEqual(spaceNamesForSite(state, [main, branch], "Main Surgery"), ["Store Room", "Treatment Room 1"]);
  assert.deepEqual(spaceNamesForSite(state, [main, branch], "Branch Surgery"), ["Branch Store"]);
});
t("spaceNamesForSite: a site that isn't linked yet offers every room, not none", () => {
  assert.deepEqual(spaceNamesForSite(registry(), [main], "Main Surgery"), ["Store Room", "Treatment Room 1"]);
  assert.deepEqual(spaceNamesForSite(registry(), [main], "Something else"), ["Store Room", "Treatment Room 1"]);
  assert.deepEqual(spaceNamesForSite(registry(), [main], ""), ["Store Room", "Treatment Room 1"]);
});

t("every set-up room is listed with its site, so a room with no stock can still be counted", () => {
  const registry = {
    sites: [{ id: "SITE-MAIN", name: "Main", practiceSiteId: "p1" }, { id: "SITE-B", name: "Branch Site" }],
    spaces: [
      { id: "s1", name: "D95", siteId: "SITE-MAIN" },
      { id: "s2", name: "Store Room", siteId: "SITE-MAIN" },
      { id: "s3", name: "Dispensary", siteId: "SITE-B" },
      { id: "s4", name: "Old Room", siteId: "SITE-MAIN", status: "archived" },
      { id: "s5", name: "D95", siteId: "SITE-MAIN" },
      { id: "s6", name: "Loose room", siteId: "SITE-GONE" },
    ],
  };
  const rooms = roomsOfPractice(registry, [{ id: "p1", name: "Main Surgery" }]);
  assert.deepEqual(rooms, [
    { site: "", name: "Loose room" },
    { site: "Branch Site", name: "Dispensary" },
    { site: "Main Surgery", name: "D95" },
    { site: "Main Surgery", name: "Store Room" },
  ]);
  assert.deepEqual(roomsOfPractice(null), []);
});

t("Both sites offers every room of every site, and a new site with no rooms yet is not left with an empty list", () => {
  let state = linkSite(registry(), "SITE-MAIN", main);
  state = createLinkedSite(state, branch); // a new building: linked, but no rooms of its own yet
  assert.equal(BOTH_SITES, "Both sites"); assert.equal(isBothSites("both sites"), true); assert.equal(isBothSites(" Both  Sites "), true); assert.equal(isBothSites("Main Surgery"), false);
  assert.deepEqual(spaceNamesForSite(state, [main, branch], "Both sites"), ["Store Room", "Treatment Room 1"], "every room, even though the new site has none");
  assert.deepEqual(spaceNamesForSite(state, [main, branch], "Branch Surgery"), ["Store Room", "Treatment Room 1"], "the new site has no rooms yet, so all of them are offered rather than none");
  state = { ...state, spaces: [...state.spaces, { id: "SP-9", name: "Branch Store", siteId: state.sites[1].id, status: "ready" }] };
  assert.deepEqual(spaceNamesForSite(state, [main, branch], "Both sites"), ["Branch Store", "Store Room", "Treatment Room 1"], "rooms of both");
  assert.deepEqual(spaceNamesForSite(state, [main, branch], "Branch Surgery"), ["Branch Store"], "once it has its own rooms, only those");
});

t("the site boxes offer Both sites (once there are two sites), and the stock dialog no longer refuses it", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  assert.match(read("src/hooks/useSiteSpaceNames.js"), /siteNames\.length > 1 \? \[\.\.\.siteNames, BOTH_SITES\] : siteNames/);
  for (const path of ["src/components/stock/StockItemEditDialog.jsx", "src/components/stock/ManualAddItemDialog.jsx", "src/components/compliance/CoshhRegister.jsx", "src/components/compliance/CertificatesRegister.jsx"]) assert.match(read(path), /siteChoices/, `${path} offers Both sites`);
  assert.doesNotMatch(read("src/components/stock/StockItemEditDialog.jsx"), /a single building, not/);
});

console.log(`\n${n} passed`);
