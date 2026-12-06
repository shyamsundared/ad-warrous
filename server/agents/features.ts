// Detects measurable copy features. The simulator scores ads on these and the
// optimizer learns which ones move cost per lead.

import type { Audience, CopyFeature, CreativeCopy, InventoryItem } from "../../shared/types";

export const shortName = (model: string) => model.split(" ").slice(1).join(" ");

export const copyText = (c: Pick<CreativeCopy, "headline" | "primaryText" | "description">) =>
  [c.headline, c.primaryText, c.description].filter(Boolean).join(" \n ");

export function mentionedModels(text: string, inventory: InventoryItem[]): InventoryItem[] {
  const t = text.toLowerCase();
  return inventory.filter((i) => t.includes(i.model.toLowerCase()) || t.includes(shortName(i.model).toLowerCase()));
}

const URGENCY = /\b(ends?|ending|last chance|before|deadline|left|hurry|limited|until|only \d+)\b/i;

export function detectFeatures(
  copy: CreativeCopy,
  inventory: InventoryItem[],
  audience?: Audience,
): CopyFeature[] {
  const text = copyText(copy);
  const out: CopyFeature[] = [];
  if (/\$\s?\d|\d+(\.\d+)?\s?%/.test(text)) out.push("states_price_or_rate");
  if (URGENCY.test(text)) out.push("urgency");
  if (mentionedModels(text, inventory).length) out.push("names_model");
  const firstSentence = (copy.primaryText || copy.description).split(/(?<=[.?!])\s/)[0] ?? "";
  if (copy.headline.trim().endsWith("?") || firstSentence.trim().endsWith("?")) out.push("question_hook");
  if (audience && audience.keywords.some((k) => text.toLowerCase().includes(k.toLowerCase())))
    out.push("audience_language");
  if (copy.channel === "meta" && copy.primaryText.length > 125) out.push("long_primary_text");
  return out;
}
