import { GUIDE_SLOTS, guidesSchema, type Guides } from '../../shared/utils/guides';
import { sanitizeRichText } from './sanitize';

// Always sanitize persisted HTML again before a preview, edit or public read.
export function cleanGuides(input: Guides): Guides | undefined {
  const result = guidesSchema.safeParse(input);
  if (!result.success) return;
  for (const slot of GUIDE_SLOTS) {
    for (const text of Object.values(result.data[slot]?.translations ?? {})) {
      if (!text) continue;
      text.body = sanitizeRichText(text.body);
      if (text.body.length > 12000 || !text.body.replace(/<[^>]*>|&nbsp;|&#160;/g, '').trim()) return;
    }
  }
  return result.data;
}
