import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  REPORT_EXPORT_DATASETS,
  reportExportQuerySchema,
  reportRangeQuerySchema,
  type ReportExportDataset,
} from '@ias/shared';
import { audit } from '../../lib/audit';
import { getSettings } from '../../lib/settings';
import { parse } from '../../lib/validate';
import { routeRateLimit } from '../../lib/rate-limit';
import { canSeeCosts, requireStaff } from '../../plugins/auth';
import { localToday } from './dates';
import { exportDataset, reportSummary } from './service';

/** "invoices" or "invoices.csv". */
const exportParams = z.object({
  file: z
    .string()
    .transform((v) => v.replace(/\.csv$/i, ''))
    .pipe(z.enum(REPORT_EXPORT_DATASETS)),
});

export const reportsTeamRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;

  app.get('/reports/summary', { preHandler: requireStaff('reports.view') }, async (request) => {
    const query = parse(reportRangeQuerySchema, request.query);
    return reportSummary(db, query);
  });

  app.get(
    '/reports/export/:file',
    { preHandler: requireStaff('exports.run'), config: routeRateLimit('export') },
    async (request, reply) => {
      const { file } = parse(exportParams, request.params);
      const dataset: ReportExportDataset = file;
      const query = parse(reportExportQuerySchema, request.query);
      const csv = await exportDataset(db, dataset, {
        ...(query.from ? { from: query.from } : {}),
        ...(query.to ? { to: query.to } : {}),
        ...(query.unpaid !== undefined ? { unpaid: query.unpaid } : {}),
        includeCosts: canSeeCosts(request),
      });
      await audit(db, request, {
        action: 'export.run',
        metadata: {
          dataset,
          from: query.from ?? null,
          to: query.to ?? null,
          unpaid: query.unpaid ?? null,
        },
      });
      const settings = await getSettings(db);
      const suffix =
        [query.from, query.to].filter(Boolean).join('_to_') || localToday(settings.timezone);
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="ias-${dataset}-${suffix}.csv"`)
        .header('cache-control', 'private, no-store')
        .send(csv);
    },
  );
};
