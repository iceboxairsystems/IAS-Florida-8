import type { FastifyPluginAsync } from 'fastify';
import {
  createPriceBookItemSchema,
  idParams,
  priceBookExportQuerySchema,
  priceBookImportSchema,
  priceBookListQuerySchema,
  updatePriceBookItemSchema,
} from '@ias/shared';
import { audit } from '../../lib/audit';
import { getSettings } from '../../lib/settings';
import { parse } from '../../lib/validate';
import { routeRateLimit } from '../../lib/rate-limit';
import { canSeeCosts, requireStaff } from '../../plugins/auth';
import { localToday } from '../reports/dates';
import { toPriceBookItemDto } from './dto';
import {
  createPriceBookItem,
  deactivatePriceBookItem,
  exportPriceBookCsv,
  getPriceBookItemRow,
  importPriceBook,
  listPriceBook,
  updatePriceBookItem,
} from './service';

export const pricebookTeamRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;

  app.get('/pricebook', { preHandler: requireStaff('pricebook.read') }, async (request) => {
    const query = parse(priceBookListQuerySchema, request.query);
    return listPriceBook(db, query, { includeCosts: canSeeCosts(request) });
  });

  app.get(
    '/pricebook/export.csv',
    { preHandler: requireStaff('pricebook.read', 'exports.run'), config: routeRateLimit('export') },
    async (request, reply) => {
      const query = parse(priceBookExportQuerySchema, request.query);
      const settings = await getSettings(db);
      const csv = await exportPriceBookCsv(db, {
        includeCosts: canSeeCosts(request),
        active: query.active,
        timeZone: settings.timezone,
      });
      await audit(db, request, { action: 'export.run', metadata: { dataset: 'pricebook' } });
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header(
          'content-disposition',
          `attachment; filename="ias-pricebook-${localToday(settings.timezone)}.csv"`,
        )
        .header('cache-control', 'no-store')
        .send(csv);
    },
  );

  app.get('/pricebook/:id', { preHandler: requireStaff('pricebook.read') }, async (request) => {
    const { id } = parse(idParams, request.params);
    return toPriceBookItemDto(await getPriceBookItemRow(db, id), {
      includeCosts: canSeeCosts(request),
    });
  });

  app.post(
    '/pricebook',
    { preHandler: requireStaff('pricebook.write') },
    async (request, reply) => {
      const input = parse(createPriceBookItemSchema, request.body);
      const row = await createPriceBookItem(db, input);
      await audit(db, request, {
        action: 'pricebook.item_created',
        entityType: 'price_book_item',
        entityId: row.id,
        metadata: { code: row.code },
      });
      return reply
        .status(201)
        .send(toPriceBookItemDto(row, { includeCosts: canSeeCosts(request) }));
    },
  );

  app.patch('/pricebook/:id', { preHandler: requireStaff('pricebook.write') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(updatePriceBookItemSchema, request.body);
    const row = await updatePriceBookItem(db, id, input);
    await audit(db, request, {
      action: 'pricebook.item_updated',
      entityType: 'price_book_item',
      entityId: row.id,
      metadata: { code: row.code, fields: Object.keys(input) },
    });
    return toPriceBookItemDto(row, { includeCosts: canSeeCosts(request) });
  });

  app.delete('/pricebook/:id', { preHandler: requireStaff('pricebook.write') }, async (request) => {
    const { id } = parse(idParams, request.params);
    const row = await deactivatePriceBookItem(db, id);
    await audit(db, request, {
      action: 'pricebook.item_deactivated',
      entityType: 'price_book_item',
      entityId: row.id,
      metadata: { code: row.code },
    });
    return toPriceBookItemDto(row, { includeCosts: canSeeCosts(request) });
  });

  app.post(
    '/pricebook/import',
    { preHandler: requireStaff('pricebook.write'), config: routeRateLimit('import') },
    async (request) => {
      const input = parse(priceBookImportSchema, request.body);
      const result = await importPriceBook(db, input.csv, input.dryRun);
      if (result.applied) {
        await audit(db, request, {
          action: 'pricebook.imported',
          metadata: {
            created: result.created,
            updated: result.updated,
            unchanged: result.unchanged,
          },
        });
      }
      return result;
    },
  );
};
