import { requireAuthSession } from '../../utils/adminAuth';
import { selectFeatures } from '../../utils/homeSelection';
import { getAppearance } from '../../utils/settings';

export default defineEventHandler(async event => {
  await requireAuthSession(event);
  const { home } = await getAppearance();
  const rows = await selectFeatures(home);
  const hashes = rows.map(row => row.infoHash);
  const standalone = home.source === 'manual' && !home.picks?.length;
  // Share only the copy for visible, approved releases. Never send the draft.
  return { rows, settings: {
    source: home.source, picks: standalone ? [] : hashes,
    title: standalone ? home.title : '', description: standalone ? home.description : '',
    bannerHash: standalone ? hashes[0] : undefined,
    captions: home.captions?.filter(c => standalone ? !c.hash : !!c.hash && hashes.includes(c.hash)),
    rule: home.rule ? { ...home.rule, category: '' } : undefined,
  } };
});
