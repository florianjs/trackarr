import { Player } from '../../media/session';

export default defineEventHandler(async (event) => {
  (await Player.get(event)).close();
  return { ok: true };
});
