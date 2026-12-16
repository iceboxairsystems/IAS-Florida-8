/**
 * GET /team/settings        office (jobs.schedule): the complete settings document
 * GET /team/settings/field  any signed-in staff member: only what the field app needs (hours, fees, time zone)
 * PUT /team/settings        owner (settings.manage): the complete settings object, fully validated;
 *                           audited as "settings.updated" with the changed keys and their old/new values.
 */
import type { FastifyPluginAsync } from 'fastify';
import { FIELD_SETTINGS_KEYS, businessSettingsSchema, type BusinessSettingsDto, type FieldSettingsDto } from '@ias/shared';
import { audit } from '../../lib/audit';
import { getSettings, saveSettings } from '../../lib/settings';
import { parse } from '../../lib/validate';
import { requireStaff, staffOf } from '../../plugins/auth';
import { diffSettings, getSettingsDto } from './service';

export const settingsTeamRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;

  app.get('/settings', { preHandler: requireStaff('jobs.schedule') }, async (): Promise<BusinessSettingsDto> => getSettingsDto(db));

  /** Technicians never get the whole document (membership prices, commercial fees, dispatch rules). */
  app.get('/settings/field', { preHandler: requireStaff() }, async (): Promise<FieldSettingsDto> => {
    const settings = await getSettings(db);
    return Object.fromEntries(FIELD_SETTINGS_KEYS.map((key) => [key, settings[key]])) as unknown as FieldSettingsDto;
  });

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
