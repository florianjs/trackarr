import { mediaMenu } from '../../../media/session';

export default defineEventHandler(async (event) => {
  const { policy, source } = await mediaMenu(event);
  return { policy, files: source.files.map(({ index, name, size }) => ({ index, name, size })) };
});
