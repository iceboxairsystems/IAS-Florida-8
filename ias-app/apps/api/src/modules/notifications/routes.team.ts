/**
 * Team routes: message templates (owner), message history of a customer
 * (office) and push-notification devices of the signed-in staff member.
 */
import type { FastifyPluginAsync } from 'fastify';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  normalizeEmail,
  normalizeUsPhone,
  notificationHistoryQuerySchema,
  previewTemplateSchema,
  registerPushDeviceSchema,
  setTemplateKeyEnabledSchema,
  templateKeyParamsSchema,
  templateParamsSchema,
  testTemplateSchema,
  updateTemplateSchema,
  LANGUAGES,
  NOTIFICATION_KEY_CHANNELS,
  type NotificationTemplateListDto,
  type NotificationTemplatePreviewDto,
  type NotificationTestResultDto,
  type Page,
  type NotificationDto,
} from '@ias/shared';
import { z } from 'zod';
import { customers, notifications, pushDevices, staffUsers } from '../../db/schema';
import { audit } from '../../lib/audit';
import { badRequest, notFound } from '../../lib/errors';
import { parse } from '../../lib/validate';
import { requireStaff, staffOf } from '../../plugins/auth';
import { maskForDisplay, toNotificationDto, toPushDeviceDto, toTemplateDto } from './dto';
import { registerPushDevice, unregisterPushDevice } from './push-devices';
import { renderMessage, smsInfo } from './templates/render';
import {
  deleteTemplateOverride,
  getEffectiveTemplate,
  listEffectiveTemplates,
  upsertTemplate,
} from './templates/store';
import { audienceOf, sampleVars, validateTemplate } from './templates/validate';

const tokenParams = z.object({ token: z.string().min(1).max(4096) });

function encodeCursor(micros: string, id: string): string {
  return Buffer.from(`${micros}:${id}`).toString('base64url');
}

function decodeCursor(cursor: string): { micros: string; id: string } | null {
  const [micros, id] = Buffer.from(cursor, 'base64url').toString('utf8').split(':');
  if (!micros || !/^\d{1,20}$/.test(micros) || !id || !z.uuid().safeParse(id).success) return null;
  return { micros, id };
}

export const notificationsTeamRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;

  // ---------------------------------------------------------------- Templates

  app.get('/notification-templates', { preHandler: requireStaff('templates.manage') }, async (): Promise<NotificationTemplateListDto> => {
    const items = await listEffectiveTemplates(db);
    return { items: items.map(toTemplateDto) };
  });

  /** Turns a message on or off in every channel and language at once. */
  app.put('/notification-templates/:key', { preHandler: requireStaff('templates.manage') }, async (request): Promise<NotificationTemplateListDto> => {
    const { key } = parse(templateKeyParamsSchema, request.params);
    const { enabled } = parse(setTemplateKeyEnabledSchema, request.body);
    const staff = staffOf(request);
    await db.transaction(async (tx) => {
      for (const channel of NOTIFICATION_KEY_CHANNELS[key]) {
        for (const language of LANGUAGES) {
          const current = await getEffectiveTemplate(tx, key, channel, language);
          if (!current) continue;
          if (enabled && !current.customized) await deleteTemplateOverride(tx, { key, channel, language });
          else await upsertTemplate(tx, { key, channel, language }, { subject: current.subject, body: current.body, enabled }, staff.id);
        }
      }
      await audit(tx, request, { action: 'notification_template.toggled', entityType: 'notification_template', metadata: { key, enabled } });
    });
    const items = await listEffectiveTemplates(db);
    return { items: items.filter((t) => t.key === key).map(toTemplateDto) };
  });

  app.put('/notification-templates/:key/:channel/:language', { preHandler: requireStaff('templates.manage') }, async (request) => {
    const params = parse(templateParamsSchema, request.params);
    const input = parse(updateTemplateSchema, request.body);
    const current = await getEffectiveTemplate(db, params.key, params.channel, params.language);
    if (!current) throw notFound('Template');
    const subject = input.subject?.trim() ? input.subject.trim() : null;
    const errors = validateTemplate(params.key, params.channel, params.language, { subject, body: input.body });
    if (Object.keys(errors).length) throw badRequest('Some fields are not valid', errors);
    const isDefault =
      input.enabled && input.body === current.defaults.body && (subject ?? '') === (current.defaults.subject ?? '');
    const staff = staffOf(request);
    await db.transaction(async (tx) => {
      if (isDefault) await deleteTemplateOverride(tx, params);
      else await upsertTemplate(tx, params, { subject, body: input.body, enabled: input.enabled }, staff.id);
      await audit(tx, request, {
        action: 'notification_template.updated',
        entityType: 'notification_template',
        metadata: { ...params, enabled: input.enabled, textChanged: input.body !== current.body || subject !== current.subject },
      });
    });
    return toTemplateDto((await getEffectiveTemplate(db, params.key, params.channel, params.language))!);
  });

  /** Restores the built-in text; an "off" message stays off. */
  app.post('/notification-templates/:key/:channel/:language/reset', { preHandler: requireStaff('templates.manage') }, async (request) => {
    const params = parse(templateParamsSchema, request.params);
    const current = await getEffectiveTemplate(db, params.key, params.channel, params.language);
    if (!current) throw notFound('Template');
    const staff = staffOf(request);
    await db.transaction(async (tx) => {
      if (current.enabled) await deleteTemplateOverride(tx, params);
      else await upsertTemplate(tx, params, { subject: current.defaults.subject, body: current.defaults.body, enabled: false }, staff.id);
      await audit(tx, request, { action: 'notification_template.reset', entityType: 'notification_template', metadata: { ...params } });
    });
    return toTemplateDto((await getEffectiveTemplate(db, params.key, params.channel, params.language))!);
  });

  app.post(
    '/notification-templates/:key/:channel/:language/preview',
    { preHandler: requireStaff('templates.manage') },
    async (request): Promise<NotificationTemplatePreviewDto> => {
      const params = parse(templateParamsSchema, request.params);
      const input = parse(previewTemplateSchema, request.body ?? {});
      const current = await getEffectiveTemplate(db, params.key, params.channel, params.language);
      if (!current) throw notFound('Template');
      const template = {
        subject: input.subject !== undefined ? (input.subject?.trim() ? input.subject.trim() : null) : current.subject,
        body: input.body ?? current.body,
      };
      const errors = validateTemplate(params.key, params.channel, params.language, template);
      const vars = { ...sampleVars(params.key, params.language), ...(input.vars ?? {}) };
      const rendered = renderMessage(params.channel, template, vars, { language: params.language, audience: audienceOf(params.key) });
      return {
        subject: rendered.subject,
        body: rendered.body,
        html: rendered.html,
        sms: params.channel === 'sms' ? smsInfo(rendered.body) : null,
        errors,
      };
    },
  );

  /** Queues the template with sample values to the signed-in owner (or the phone/email given). */
  app.post(
    '/notification-templates/test',
    { preHandler: requireStaff('templates.manage'), config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const input = parse(testTemplateSchema, request.body);
      const me = staffOf(request);
      const [staff] = await db.select().from(staffUsers).where(eq(staffUsers.id, me.id));
      if (!staff) throw notFound('Staff member');
      const language = input.language ?? staff.language;
      const template = await getEffectiveTemplate(db, input.key, input.channel, language);
      if (!template) throw notFound('Template');

      const destinations: string[] = [];
      if (input.channel === 'sms') {
        const phone = input.to ? normalizeUsPhone(input.to) : staff.phone ? normalizeUsPhone(staff.phone) : null;
        if (!phone) throw badRequest(input.to ? 'Enter a valid US phone number' : 'Add your mobile number to your profile first', { to: ['Enter a valid US phone number'] });
        destinations.push(phone);
      } else if (input.channel === 'email') {
        const email = normalizeEmail(input.to ?? staff.email);
        if (!z.email().safeParse(email).success) throw badRequest('Enter a valid email', { to: ['Enter a valid email'] });
        destinations.push(email);
      } else {
        if (input.to) throw badRequest('Push tests go to your own registered phones', { to: ['Leave empty for push'] });
        const devices = await db
          .select({ token: pushDevices.token })
          .from(pushDevices)
          .where(and(eq(pushDevices.subjectType, 'staff'), eq(pushDevices.subjectId, staff.id)));
        if (!devices.length) throw badRequest('Turn on notifications in the team app on your phone first');
        destinations.push(...devices.map((d) => d.token));
      }

      const rendered = renderMessage(input.channel, template, sampleVars(input.key, language), {
        language,
        audience: audienceOf(input.key),
      });
      const tag = language === 'es' ? '[Prueba]' : '[Test]';
      const rows = await db
        .insert(notifications)
        .values(
          destinations.map((destination) => ({
            key: input.key,
            channel: input.channel,
            language,
            destination,
            subject: rendered.subject ? `${tag} ${rendered.subject}` : null,
            body: input.channel === 'sms' ? `${tag} ${rendered.body}` : rendered.body,
            htmlBody: rendered.html,
            status: 'queued' as const,
            relatedEntityType: 'template_test',
          })),
        )
        .returning({ id: notifications.id });
      await audit(db, request, {
        action: 'notification_template.test_sent',
        entityType: 'notification_template',
        metadata: { key: input.key, channel: input.channel, language, toSelf: !input.to },
      });
      const result: NotificationTestResultDto = {
        id: rows[0]!.id,
        channel: input.channel,
        destination: input.channel === 'push' ? `${destinations.length} device(s)` : maskForDisplay(destinations[0]!),
      };
      return reply.status(202).send(result);
    },
  );

  // ---------------------------------------------------------------- History

  app.get('/notifications', { preHandler: requireStaff('customers.read') }, async (request): Promise<Page<NotificationDto>> => {
    const q = parse(notificationHistoryQuerySchema, request.query);
    const [customer] = await db.select({ id: customers.id }).from(customers).where(eq(customers.id, q.customerId));
    if (!customer) throw notFound('Customer');
    const cursor = q.cursor ? decodeCursor(q.cursor) : null;
    if (q.cursor && !cursor) throw badRequest('Invalid cursor');
    const micros = sql<string>`floor(extract(epoch from ${notifications.createdAt}) * 1000000)::bigint`;
    const rows = await db
      .select({ row: notifications, micros: sql<string>`${micros}::text` })
      .from(notifications)
      .where(
        and(
          eq(notifications.customerId, q.customerId),
          cursor ? sql`(${micros}, ${notifications.id}) < (${cursor.micros}::bigint, ${cursor.id}::uuid)` : undefined,
        ),
      )
      .orderBy(desc(micros), desc(notifications.id))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const tokens = page.filter((r) => r.row.channel === 'push').map((r) => r.row.destination);
    const platforms = new Map<string, string>();
    if (tokens.length) {
      for (const d of await db.select({ token: pushDevices.token, platform: pushDevices.platform }).from(pushDevices).where(inArray(pushDevices.token, tokens))) {
        platforms.set(d.token, d.platform);
      }
    }
    const last = page[page.length - 1];
    return {
      items: page.map((r) => toNotificationDto(r.row, platforms.get(r.row.destination) ?? null)),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.micros, last.row.id) : null,
    };
  });

  // ---------------------------------------------------------------- Push devices

  app.post('/push-devices', { preHandler: requireStaff() }, async (request, reply) => {
    const input = parse(registerPushDeviceSchema, request.body);
    const row = await registerPushDevice(db, { type: 'staff', id: staffOf(request).id }, input);
    return reply.status(201).send(toPushDeviceDto(row));
  });

  app.delete('/push-devices/:token', { preHandler: requireStaff() }, async (request, reply) => {
    const { token } = parse(tokenParams, request.params);
    await unregisterPushDevice(db, { type: 'staff', id: staffOf(request).id }, token);
    return reply.status(204).send();
  });
};
