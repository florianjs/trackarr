import { requireAdminSession } from '../../../utils/adminAuth';
import { getWebUpdateStatus } from '../../../utils/webUpdate';

/** Default install folder (see the getting started guide) */
const INSTALL_DIR = '/opt/trackarr';

/**
 * GET /api/admin/system/update
 * The commands an admin runs on the server to update (the installer keeps
 * secrets, data and the monitoring pairing, rebuilds and restarts), and where
 * an update asked from the panel stands (`web`, POST on this route asks).
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  return {
    success: true,
    directory: INSTALL_DIR,
    // "git checkout main": after a rollback the copy sits on a release, not on a branch
    // The latest release, or main on a fork without releases; a copy already past it does not go back
    commands: [
      `cd ${INSTALL_DIR}`,
      'git checkout main',
      'git fetch --tags origin',
      `git merge --ff-only "$(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' origin/main 2> /dev/null || echo origin/main)"`,
      'sudo ./scripts/install.sh',
    ],
    web: await getWebUpdateStatus(),
  };
});
