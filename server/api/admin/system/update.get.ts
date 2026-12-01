import { requireAdminSession } from '../../../utils/adminAuth';

/** Default install folder (see the getting started guide) */
const INSTALL_DIR = '/opt/trackarr';

/**
 * GET /api/admin/system/update
 * The commands an admin runs on the server to update. The installer keeps
 * secrets, data and the monitoring pairing, rebuilds and restarts.
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  return {
    success: true,
    directory: INSTALL_DIR,
    commands: [`cd ${INSTALL_DIR}`, 'git pull origin main', 'sudo ./scripts/install.sh'],
  };
});
