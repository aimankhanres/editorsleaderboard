/**
 * Winner ads (Aiman, Nov 30 2026). A winner is a creative, not a single ad copy: every copy with the same ad name
 * (case, spacing, punctuation and a file extension ignored; Meta + Google, any ad set) is added together.
 * Winner = $30K+ in the period (WINNER_SPEND), super winner = $75K+ (SUPER_WINNER_SPEND).
 */
export function creativeKey(adName: string): string {
  return adName.toLowerCase().replace(/\.(mp4|mov|m4v|webm|jpe?g|png|gif)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}
