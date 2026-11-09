import { storyToShipment, getStory, quoteFor, fxFromAssumptions, getCatalogRow, soloVsPooled, matchPool, pooledFreightShares, type PoolSpec } from "../src/engine/index";
import poolsJson from "../src/data/pools.json";

const sh = storyToShipment(getStory("hoodies")!);
const fx = fxFromAssumptions();

// solo quotes
for (const rid of ["cn-rail", "cn-truck"] as const) {
  const q = quoteFor(sh, rid, fx);
  console.log(rid, "shelf:", q.shelfCostPerUnit, "suggested:", q.suggestedPrice, "verdict:", q.verdict, "freight:", q.freightKzt, "lastMile:", q.lastMileKzt);
}

// pool 7KQ spec from json
const p = poolsJson.pools[0] as any;
const spec: PoolSpec = {
  code: p.code, origin: p.origin, cityRu: p.cityRu, readyWindowDays: p.readyWindowDays, routeId: p.routeId, demo: p.demo,
  members: p.members,
};
console.log("match 2026-11-11:", matchPool(sh, spec, "2026-11-11"));
const r = soloVsPooled(sh, spec, "Айгерим");
console.log("soloShelf:", r?.soloShelfKzt, "pooledShelf:", r?.pooledShelfKzt, "delta:", r?.deltaKzt, "members:", r?.memberCount);
console.log("freightSolo:", r?.freightSoloKzt, "freightShare:", r?.freightShareKzt, "lastMileSolo:", r?.lastMileSoloKzt, "lastMileShare:", r?.lastMileShareKzt);
console.log("sentence:", r?.sentenceRu);
const pooledSuggested = Math.round(r!.pooledShelfKzt * (1 + sh.targetMarginPct / 100));
console.log("pooledSuggested:", pooledSuggested, "ceiling:", sh.bazaarCeiling, "sells:", pooledSuggested <= (sh.bazaarCeiling ?? 0));

// shares table
const myCbm = sh.volumeM3 ?? sh.chargeableKg / 200;
const all = [
  ...spec.members.map((m) => ({ label: m.label, cbm: m.cbm, kg: m.kg, shipment: { ...sh, pieces: Math.max(1, Math.round(m.kg)), chargeableKg: m.kg, volumeM3: m.cbm } as any })),
  { label: "Айгерим", cbm: myCbm, kg: sh.chargeableKg, shipment: sh },
];
console.log(JSON.stringify(pooledFreightShares(all, "cn-rail"), null, 1));

// independent recompute check
const q2 = quoteFor(
  { ...sh, lastMileOverrideUsd: r!.lastMileShareKzt / fx.usdKzt },
  "cn-rail",
  fx,
  { freightOverrideUsd: r!.freightShareKzt / fx.usdKzt },
);
console.log("recompute shelf:", q2.shelfCostPerUnit, "equals pooled:", q2.shelfCostPerUnit === r!.pooledShelfKzt);

// other pools match
const m3f = poolsJson.pools[1] as any;
const x9t = poolsJson.pools[2] as any;
const specM3f: PoolSpec = { code: m3f.code, origin: m3f.origin, cityRu: m3f.cityRu, readyWindowDays: m3f.readyWindowDays, routeId: m3f.routeId, demo: m3f.demo, members: m3f.members };
const specX9t: PoolSpec = { code: x9t.code, origin: x9t.origin, cityRu: x9t.cityRu, readyWindowDays: x9t.readyWindowDays, routeId: x9t.routeId, demo: x9t.demo, members: x9t.members };
console.log("M3F @2026-11-11:", matchPool(sh, specM3f, "2026-11-11"));
console.log("M3F @2026-11-10:", matchPool(sh, specM3f, "2026-11-10"));
console.log("X9T @2026-11-11:", matchPool(sh, specX9t, "2026-11-11"));
console.log("catalog delayClass hoodie:", getCatalogRow(sh.catalogRowId).delayClass);
