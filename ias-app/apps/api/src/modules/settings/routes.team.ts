/**
 * GET /team/settings  any signed-in staff member (the apps need fees, hours, time zone)
 * PUT /team/settings  owner (settings.manage): the complete settings object, fully validated;
 *                     audited as "settings.updated" with the changed keys and their old/new values.
 */
import type { FastifyPluginAsync } from 'fastify';
import { businessSettingsSchema, type BusinessSettingsDto } from '@ias/shared';
import { audit } from '../../lib/audit';
import { getSettings, saveSettings } from '../../lib/settings';
import { parse } from '../../lib/validate';
import { requireStaff, staffOf } from '../../plugins/auth';
import { diffSettings, getSettingsDto } from './service';

export const settingsTeamRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;

  app.get('/settings', { preHandler: requireStaff() }, async (): Promise<BusinessSettingsDto> => getSettingsDto(db));

  app.put('/settings', { preHandler: requireStaff('settings.manage') }, async (request): Promise<BusinessSettingsDto> => {
    const next = parse(businessSettingsSchema, request.body);
    const staff = staffOf(request);
    await db.transaction(async (tx) => {
      const before = await getSettings(tx);
      const changes = diffSettings(before, next);
      await saveSettings(tx, next, staff.id);
      if (Object.keys(changes).length) {
        await audit(tx, request, {
          action: 'settings.updated',
          entityType: 'business_settings',
          metadata: { changed: Object.keys(changes), changes },
        });
      }
    });
    return getSettingsDto(db);
  });
};
