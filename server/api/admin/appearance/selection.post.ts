import { z } from 'zod';
import { homeSelectionSchema } from '../../../../shared/utils/appearance';
import { requireAdminSession } from '../../../utils/adminAuth';
import { illustratedIn, searchIllustrated, selectFeatures } from '../../../utils/homeSelection';
import { posterRankings, withSwarm } from '../../../utils/homePosters';
import { latestIn } from '../../../utils/homeTorrents';
import { MAX_CATEGORIES } from '../../../../shared/utils/homeOptions';
import { validateBody } from '../../../utils/schemas';

const request = z.union([z.object({ search: z.string().trim().max(120) }),
  z.object({ categories: z.array(z.string().min(1).max(64)).min(1).max(MAX_CATEGORIES), list: z.enum(['posters', 'rankings', 'torrents']) }), homeSelectionSchema]);
export default defineEventHandler(async event => {
  await requireAdminSession(event);
  const input = await validateBody(event, request);
  if ('categories' in input) { // A block limited to categories, not published yet
    if (input.list === 'rankings') return posterRankings(input.categories);
    if (input.list === 'torrents') return latestIn(input.categories);
    return withSwarm(await illustratedIn(input.categories));
  }
  return 'search' in input ? searchIllustrated(input.search) : selectFeatures(input);
});
