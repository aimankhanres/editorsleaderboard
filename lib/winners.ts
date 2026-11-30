/**
 * Winners (Aiman / Farwa, Nov 30 2026): counted per BRIEF. A brief whose ads add up to $30K+ in the period
 * (WINNER_SPEND) is a winner, $75K+ (SUPER_WINNER_SPEND) a super winner. Every ad of the brief counts (all hooks,
 * versions, copies; Meta + Google); an ad with two brief IDs gives each brief half. Ads with no brief ID fall back to
 * their ad name (all copies of the same name added together).
 */
export function creativeKey(adName: string): string {
  return adName.toLowerCase().replace(/\.(mp4|mov|m4v|webm|jpe?g|png|gif)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Spend per winner unit: `b:<briefId>` for each brief, `c:<ad name>` for ads with no brief ID */
export function winnerTotals(ads: { adName: string; spend: number; briefIds: string[] }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const ad of ads) {
    const keys = ad.briefIds.length ? ad.briefIds.map(id => `b:${id}`) : [`c:${creativeKey(ad.adName)}`];
    for (const k of keys) m.set(k, (m.get(k) ?? 0) + ad.spend / keys.length);
  }
  return m;
}
