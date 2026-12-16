/**
 * Team routes (/api/v1/team): customers, contacts, properties, equipment,
 * customer history, registrations, portal users and the Housecall Pro import.
 * Technicians have no customers.* permission: they reach customer data only
 * through the jobs assigned to them.
 */
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  contactCreateSchema,
  contactUpdateSchema,
  customerCreateSchema,
  customerDuplicateQuerySchema,
  customerHistoryQuerySchema,
  customerImportSchema,
  customerListQuerySchema,
  customerUpdateSchema,
  equipmentCreateSchema,
  equipmentQrSchema,
  equipmentUpdateSchema,
  idParams,
  idSchema,
  pageQuerySchema,
  portalUserUpdateSchema,
  propertyCreateSchema,
  propertyUpdateSchema,
  qrTokenParams,
  registrationApproveSchema,
  registrationRejectSchema,
  type PropertyQrSheetDto,
} from '@ias/shared';
import { requireStaff, staffOf } from '../../plugins/auth';
import { parse } from '../../lib/validate';
import { forgetStripeCustomer } from '../payments/stripe-customer';
import { routeRateLimit } from '../../lib/rate-limit';
import { toContactDto, toEquipmentDto, toEquipmentQrDto, toPortalUserAdminDto, toPropertyDto } from './dto';
import { getCustomerHistory } from './history.service';
import { importCustomers } from './import.service';
import { ensureEquipmentQr, ensurePropertyQrs, lookupQrForStaff, type QrActor } from './qr.service';
import {
  createEquipment,
  createProperty,
  getEquipmentHistory,
  getEquipmentRow,
  getPropertyDto,
  listEquipment,
  listProperties,
  removeEquipment,
  removeProperty,
  restoreProperty,
  updateEquipment,
  updateProperty,
} from './properties.service';
import {
  approveRegistration,
  createContact,
  createCustomer,
  deleteContact,
  deleteCustomer,
  findDuplicates,
  getCustomerDetail,
  listContacts,
  listCustomers,
  listPortalUsers,
  listRegistrations,
  rejectRegistration,
  setCustomerStatus,
  updateContact,
  updateCustomer,
  updatePortalUser,
} from './service';

const contactParams = z.object({ id: idSchema, contactId: idSchema });

/** Housecall Pro exports of a few thousand customers are 1–3 MB. */
const IMPORT_BODY_LIMIT = 12 * 1024 * 1024;

export const customersTeamRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app.deps;
  const read = { preHandler: requireStaff('customers.read') };
  const write = { preHandler: requireStaff('customers.write') };

  // --- Customers -----------------------------------------------------------

  app.get('/customers', read, async (request) =>
    listCustomers(db, parse(customerListQuerySchema, request.query)),
  );

  app.get('/customers/duplicates', read, async (request) => {
    const query = parse(customerDuplicateQuerySchema, request.query);
    return { items: await findDuplicates(db, query) };
  });

  app.post('/customers', write, async (request, reply) => {
    const input = parse(customerCreateSchema, request.body);
    const staff = staffOf(request);
    const customer = await db.transaction((tx) =>
      createCustomer(tx, request, input, { createdById: staff.id }),
    );
    const [detail, possibleDuplicates] = await Promise.all([
      getCustomerDetail(db, customer.id),
      findDuplicates(db, { phone: customer.phone, email: customer.email, excludeId: customer.id }),
    ]);
    return reply.status(201).send({ customer: detail, possibleDuplicates });
  });

  // Owner only. Checked before the (large) body is read, so strangers can't make us parse 12 MB.
  const importGuard = requireStaff('customers.write', 'exports.run');
  app.post(
    '/customers/import',
    {
      onRequest: async (request, reply) => {
        await importGuard.call(app, request, reply);
      },
      bodyLimit: IMPORT_BODY_LIMIT,
      config: routeRateLimit('import'),
    },
    async (request) => {
      const input = parse(customerImportSchema, request.body);
      const staff = staffOf(request);
      if (input.dryRun) return importCustomers(db, request, input, staff.id);
      return db.transaction((tx) => importCustomers(tx, request, input, staff.id));
    },
  );

  app.get('/customers/:id', read, async (request) => {
    const { id } = parse(idParams, request.params);
    return getCustomerDetail(db, id);
  });

  app.patch('/customers/:id', write, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(customerUpdateSchema, request.body);
    await db.transaction((tx) => updateCustomer(tx, request, id, input));
    return getCustomerDetail(db, id);
  });

  app.post('/customers/:id/archive', write, async (request) => {
    const { id } = parse(idParams, request.params);
    await db.transaction((tx) => setCustomerStatus(tx, request, id, 'archived'));
    return getCustomerDetail(db, id);
  });

  app.post('/customers/:id/restore', write, async (request) => {
    const { id } = parse(idParams, request.params);
    await db.transaction((tx) => setCustomerStatus(tx, request, id, 'active'));
    return getCustomerDetail(db, id);
  });

  app.delete(
    '/customers/:id',
    { preHandler: requireStaff('customers.delete') },
    async (request, reply) => {
      const { id } = parse(idParams, request.params);
      const cleanup = await db.transaction((tx) => deleteCustomer(tx, request, id));
      const { storage } = app.deps;
      await Promise.all(
        cleanup.files.map((key) =>
          storage
            .remove(key)
            .catch((err: unknown) =>
              request.log.warn({ err, key }, 'could not remove file of deleted customer'),
            ),
        ),
      );
      // Saved cards and the Stripe customer must not outlive the record (logged, never fails the request).
      await forgetStripeCustomer(app.deps, request.log, cleanup);
      return reply.status(204).send();
    },
  );

  app.get('/customers/:id/history', read, async (request) => {
    const { id } = parse(idParams, request.params);
    return getCustomerHistory(db, id, parse(customerHistoryQuerySchema, request.query));
  });

  // --- Contacts ------------------------------------------------------------

  app.get('/customers/:id/contacts', read, async (request) => {
    const { id } = parse(idParams, request.params);
    return { items: await listContacts(db, id) };
  });

  app.post('/customers/:id/contacts', write, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const input = parse(contactCreateSchema, request.body);
    const row = await db.transaction((tx) => createContact(tx, request, id, input));
    return reply.status(201).send(toContactDto(row));
  });

  app.patch('/customers/:id/contacts/:contactId', write, async (request) => {
    const { id, contactId } = parse(contactParams, request.params);
    const input = parse(contactUpdateSchema, request.body);
    const row = await db.transaction((tx) => updateContact(tx, request, id, contactId, input));
    return toContactDto(row);
  });

  app.delete('/customers/:id/contacts/:contactId', write, async (request, reply) => {
    const { id, contactId } = parse(contactParams, request.params);
    await db.transaction((tx) => deleteContact(tx, request, id, contactId));
    return reply.status(204).send();
  });

  // --- Properties ----------------------------------------------------------

  app.get('/customers/:id/properties', read, async (request) => {
    const { id } = parse(idParams, request.params);
    return { items: await listProperties(db, id) };
  });

  app.post('/customers/:id/properties', write, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const input = parse(propertyCreateSchema, request.body);
    const row = await db.transaction((tx) => createProperty(tx, request, id, input));
    return reply.status(201).send(toPropertyDto(row, []));
  });

  app.get('/properties/:id', read, async (request) => {
    const { id } = parse(idParams, request.params);
    return getPropertyDto(db, id);
  });

  app.patch('/properties/:id', write, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(propertyUpdateSchema, request.body);
    await db.transaction((tx) => updateProperty(tx, request, id, input));
    return getPropertyDto(db, id);
  });

  /** Deletes the address, or archives it when it has jobs or other history. */
  app.delete('/properties/:id', write, async (request) => {
    const { id } = parse(idParams, request.params);
    const result = await db.transaction((tx) => removeProperty(tx, request, id));
    return { result };
  });

  app.post('/properties/:id/restore', write, async (request) => {
    const { id } = parse(idParams, request.params);
    await db.transaction((tx) => restoreProperty(tx, request, id));
    return getPropertyDto(db, id);
  });

  // --- Equipment -----------------------------------------------------------

  app.get('/properties/:id/equipment', read, async (request) => {
    const { id } = parse(idParams, request.params);
    return { items: (await listEquipment(db, id)).map(toEquipmentDto) };
  });

  app.post('/properties/:id/equipment', write, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const input = parse(equipmentCreateSchema, request.body);
    const row = await db.transaction((tx) => createEquipment(tx, request, id, input));
    return reply.status(201).send(toEquipmentDto(row));
  });

  app.get('/equipment/:id', read, async (request) => {
    const { id } = parse(idParams, request.params);
    return toEquipmentDto(await getEquipmentRow(db, id));
  });

  app.patch('/equipment/:id', write, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(equipmentUpdateSchema, request.body);
    const row = await db.transaction((tx) => updateEquipment(tx, request, id, input));
    return toEquipmentDto(row);
  });

  /** Deletes the equipment, or marks it retired when it has findings or photos. */
  app.delete('/equipment/:id', write, async (request) => {
    const { id } = parse(idParams, request.params);
    const result = await db.transaction((tx) => removeEquipment(tx, request, id));
    return { result };
  });

  app.get('/equipment/:id/history', read, async (request) => {
    const { id } = parse(idParams, request.params);
    return getEquipmentHistory(db, id);
  });

  // --- QR stickers ----------------------------------------------------------
  // Office: any unit. Technicians (jobs.work): units at an address where they have
  // an assigned job, 404 otherwise. Replacing a code (rotate) is office only.

  const sticker = { preHandler: requireStaff('jobs.work') };
  const qrActor = (request: Parameters<typeof staffOf>[0]): QrActor => {
    const staff = staffOf(request);
    return { id: staff.id, role: staff.role };
  };

  app.post('/equipment/:id/qr', sticker, async (request) => {
    const { id } = parse(idParams, request.params);
    const { rotate } = parse(equipmentQrSchema, request.body ?? {});
    const { row } = await db.transaction((tx) => ensureEquipmentQr(tx, request, qrActor(request), id, { rotate }));
    return toEquipmentQrDto(row);
  });

  app.post('/properties/:id/equipment-qr', sticker, async (request): Promise<PropertyQrSheetDto> => {
    const { id } = parse(idParams, request.params);
    const rows = await db.transaction((tx) => ensurePropertyQrs(tx, request, qrActor(request), id));
    return { propertyId: id, items: rows.map(toEquipmentQrDto) };
  });

  app.get('/qr/:token', sticker, async (request) => {
    const { token } = parse(qrTokenParams, request.params);
    return lookupQrForStaff(db, qrActor(request), token);
  });

  // --- Registrations from the client app --------------------------------------

  const approve = { preHandler: requireStaff('registrations.approve') };

  app.get('/registrations', approve, async (request) =>
    listRegistrations(db, parse(pageQuerySchema, request.query)),
  );

  app.post('/registrations/:id/approve', approve, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(registrationApproveSchema, request.body);
    const staff = staffOf(request);
    const clientAppUrl = app.deps.config.PUBLIC_CLIENT_APP_URL;
    return db.transaction((tx) =>
      approveRegistration(tx, request, id, input, staff.id, clientAppUrl),
    );
  });

  app.post('/registrations/:id/reject', approve, async (request) => {
    const { id } = parse(idParams, request.params);
    const { reason } = parse(registrationRejectSchema, request.body);
    const row = await db.transaction((tx) => rejectRegistration(tx, request, id, reason));
    return toPortalUserAdminDto(row);
  });

  // --- Client-app accounts of a customer --------------------------------------

  app.get('/customers/:id/portal-users', read, async (request) => {
    const { id } = parse(idParams, request.params);
    return { items: await listPortalUsers(db, id) };
  });

  app.patch('/portal-users/:id', write, async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(portalUserUpdateSchema, request.body);
    const row = await db.transaction((tx) => updatePortalUser(tx, request, id, input));
    return toPortalUserAdminDto(row);
  });
};
