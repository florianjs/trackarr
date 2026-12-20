import { z } from 'zod';
import { homeSelectionSchema } from '../../../../shared/utils/appearance';
import { requireAdminSession } from '../../../utils/adminAuth';
import { searchIllustrated, selectFeatures } from '../../../utils/homeSelection';
import { validateBody } from '../../../utils/schemas';

const request = z.union([z.object({ search: z.string().trim().max(120) }), homeSelectionSchema]);
export default defineEventHandler(async event => {
  await requireAdminSession(event);
  const input = await validateBody(event, request);
  return 'search' in input ? searchIllustrated(input.search) : selectFeatures(input);
});
