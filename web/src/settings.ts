/** Starting values from the spec. Later tickets read these from the settings row instead. */
export const settings = {
  /** Points a stored stroke may hold before it splits. */
  splitPoints: 2000,
  /** A pause longer than this is stored as this. */
  maxDtMs: 30000,
  /** A removed point must lie within this many canvas units of the kept line. */
  simplifyUnits: 5,
  /** The kept points must reproduce each removed point's moment to within this many ms. */
  simplifyMs: 50,
  replayMaxGapMs: 300,
  replayMaxTotalMs: 15000,
};

// ?name=value overrides any of the above, so tests can force a split or a short replay.
for (const [k, v] of new URLSearchParams(location.search)) {
  const n = Number(v);
  if (k in settings && Number.isFinite(n) && n > 0) (settings as Record<string, number>)[k] = n;
}
