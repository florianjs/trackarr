import { z } from 'zod';
import readSettings from '../api/admin/settings.get';
import updateSettings from '../api/admin/settings.put';
import listReports from '../api/admin/reports/index.get';
import resolveReport from '../api/admin/reports/[id].put';
import type { AddRestOperation, RestOperationInvoker } from './operations';

const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

export function appendStaffOperations(
  add: AddRestOperation,
  hasScope: (scope: string) => boolean,
  invoke: RestOperationInvoker,
) {
  if (hasScope('admin.tracker.read'))
    add('get_tracker_settings', {
      description: 'Read tracker configuration and branding options as an administrator.',
      inputSchema: z.strictObject({}),
      annotations: read,
      run: () => invoke(readSettings, { staffScope: 'admin.tracker.read' }),
    });
  if (hasScope('admin.tracker.write'))
    add('update_tracker_content', {
      description: 'Update selected tracker text and the site announcement.',
      inputSchema: z
        .strictObject({
          siteSubtitle: z.string().max(500).nullable().optional(),
          footerText: z.string().max(1000).nullable().optional(),
          welcomeMessage: z.string().max(5000).nullable().optional(),
          siteRules: z.string().max(20000).nullable().optional(),
          announcementEnabled: z.boolean().optional(),
          announcementMessage: z.string().max(500).optional(),
          announcementType: z.enum(['info', 'warning', 'error']).optional(),
        })
        .refine((body) => Object.keys(body).length > 0),
      annotations: write,
      run: (body) => invoke(updateSettings, { method: 'PUT', body, staffScope: 'admin.tracker.write' }),
    });
  if (hasScope('moderation.reports')) {
    add('list_reports', {
      description: 'List moderation reports.',
      inputSchema: z.strictObject({
        status: z.enum(['pending', 'resolved', 'dismissed']).default('pending'),
        page: z.number().int().min(1).max(100).default(1),
        limit: z.number().int().min(1).max(25).default(10),
      }),
      annotations: read,
      run: ({ status, page, limit }) =>
        invoke(listReports, {
          query: { status, page: String(page), limit: String(limit) },
          staffScope: 'moderation.reports',
        }),
    });
    add('resolve_report', {
      description: 'Resolve or dismiss a moderation report.',
      inputSchema: z.strictObject({
        reportId: z.uuid(),
        status: z.enum(['resolved', 'dismissed']),
        resolution: z.string().trim().max(500).optional(),
      }),
      annotations: write,
      run: ({ reportId, ...body }) =>
        invoke(resolveReport, { method: 'PUT', params: { id: reportId }, body, staffScope: 'moderation.reports' }),
    });
  }
}
