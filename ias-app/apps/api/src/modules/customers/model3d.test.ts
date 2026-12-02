/**
 * Data of the client app's 3D model of a property (docs/model3d-kit/SPEC.md):
 * shape and floors on the property, spot and floor on the equipment, and the
 * `model3d` object of GET /portal/properties.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { EquipmentDto, PortalPropertyDto, PropertyDto } from '@ias/shared';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import { insertEquipment, insertFinding, insertJob } from './test-fixtures';

let t: TestContext;
let owner: TestActor;

beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => {
  await t.reset();
  owner = await t.staff('owner');
});
afterAll(async () => t.close());

const inject = (method: 'GET' | 'POST' | 'PATCH', url: string, actor: TestActor, payload?: unknown) =>
  t.app.inject({ method, url: `/api/v1${url}`, headers: actor.headers, ...(payload !== undefined ? { payload: payload as object } : {}) });

const portalProperties = async (actor: TestActor) => {
  const res = await inject('GET', '/portal/properties', actor);
  expect(res.statusCode).toBe(200);
  return res.json<{ items: PortalPropertyDto[] }>().items;
};

describe('building shape and floors (office)', () => {
  it('are saved on create and update, and validated', async () => {
    const c = await t.customer();
    const created = await inject('POST', `/team/customers/${c.id}/properties`, owner, {
      line1: '1 Brickell Ave',
      city: 'Miami',
      zip: '33131',
      buildingShape: 'tower',
      floors: 30,
    });
    expect(created.statusCode).toBe(201);
    expect(created.json<PropertyDto>()).toMatchObject({ buildingShape: 'tower', floors: 30 });

    // Defaults: automatic shape, one floor.
    const plain = await inject('POST', `/team/customers/${c.id}/properties`, owner, { line1: '2 Main St', city: 'Miami', zip: '33131' });
    expect(plain.json<PropertyDto>()).toMatchObject({ buildingShape: null, floors: 1 });

    const id = created.json<PropertyDto>().id;
    const updated = await inject('PATCH', `/team/properties/${id}`, owner, { buildingShape: 'store', floors: 2 });
    expect(updated.statusCode).toBe(200);
    expect(updated.json<PropertyDto>()).toMatchObject({ buildingShape: 'store', floors: 2 });
    const cleared = await inject('PATCH', `/team/properties/${id}`, owner, { buildingShape: null });
    expect(cleared.json<PropertyDto>()).toMatchObject({ buildingShape: null, floors: 2 });

    for (const bad of [{ floors: 0 }, { floors: 61 }, { floors: 2.5 }, { buildingShape: 'castle' }]) {
      const res = await inject('PATCH', `/team/properties/${id}`, owner, bad);
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
    }
    const es = await t.app.inject({
      method: 'PATCH',
      url: `/api/v1/team/properties/${id}`,
      headers: { ...owner.headers, 'accept-language': 'es' },
      payload: { floors: 61 },
    });
    expect(JSON.stringify(es.json())).toContain('Máximo 60 pisos');
  });

  it('spot and floor are saved on the equipment', async () => {
    const c = await t.customer();
    const res = await inject('POST', `/team/properties/${c.propertyId}/equipment`, owner, {
      type: 'fan_coil',
      name: 'Fan coils',
      spot: 'inside',
      floor: 7,
    });
    expect(res.statusCode).toBe(201);
    const unit = res.json<EquipmentDto>();
    expect(unit).toMatchObject({ spot: 'inside', floor: 7 });
    const moved = await inject('PATCH', `/team/equipment/${unit.id}`, owner, { spot: 'roof', floor: null });
    expect(moved.json<EquipmentDto>()).toMatchObject({ spot: 'roof', floor: null });
    expect((await inject('PATCH', `/team/equipment/${unit.id}`, owner, { spot: 'basement' })).statusCode).toBe(400);
    expect((await inject('PATCH', `/team/equipment/${unit.id}`, owner, { floor: 0 })).statusCode).toBe(400);
  });
});

describe('GET /portal/properties model3d', () => {
  it('describes the place with only shape, floors and each active unit', async () => {
    const c = await t.customer();
    const me = await t.portalUser(c.id);
    const condenser = await insertEquipment(t.db, c.propertyId, {
      type: 'condenser',
      name: 'Outdoor unit',
      location: 'Side yard',
      serial: 'SECRET-SERIAL-123',
      notes: 'INTERNAL note',
    });
    const handler = await insertEquipment(t.db, c.propertyId, { type: 'air_handler', name: null, location: 'Ático' });
    const thermostat = await insertEquipment(t.db, c.propertyId, { type: 'thermostat', name: 'Thermostat', location: 'Hallway' });
    const chiller = await insertEquipment(t.db, c.propertyId, { type: 'chiller', name: 'Chiller', location: null, spot: 'inside', floor: 3 });
    await insertEquipment(t.db, c.propertyId, { type: 'condenser', name: 'Old unit', status: 'retired' });

    // Findings: the newest one the customer can see sets the color.
    const done = await insertJob(t.db, c.id, c.propertyId, { completedAt: new Date('2026-10-01T15:00:00Z') });
    await insertFinding(t.db, done.id, { equipmentId: condenser.id, overall: 'ok', createdAt: new Date('2026-10-01T15:00:00Z') });
    const later = await insertJob(t.db, c.id, c.propertyId, { completedAt: new Date('2026-11-20T15:00:00Z') });
    await insertFinding(t.db, later.id, { equipmentId: condenser.id, overall: 'repair', createdAt: new Date('2026-11-20T15:00:00Z') });
    // Newer but hidden from the customer, or on a visit still open: ignored.
    await insertFinding(t.db, later.id, {
      equipmentId: condenser.id,
      overall: 'ok',
      visibleToCustomer: false,
      createdAt: new Date('2026-11-21T15:00:00Z'),
    });
    const open = await insertJob(t.db, c.id, c.propertyId, { status: 'in_progress', completedAt: null });
    await insertFinding(t.db, open.id, { equipmentId: handler.id, overall: 'repair' });
    await insertFinding(t.db, done.id, { equipmentId: thermostat.id, overall: 'attention' });

    const [place] = await portalProperties(me);
    expect(place!.model3d).toEqual({
      shape: 'house',
      floors: 1,
      units: [
        { id: condenser.id, name: 'Outdoor unit', where: 'Side yard', spot: 'outside', floor: 1, condition: 'repair' },
        { id: handler.id, name: null, where: 'Ático', spot: 'attic', floor: 1, condition: '' },
        { id: thermostat.id, name: 'Thermostat', where: 'Hallway', spot: 'inside', floor: 1, condition: 'watch' },
        { id: chiller.id, name: 'Chiller', where: null, spot: 'inside', floor: 3, condition: '' },
      ],
    });
    const json = JSON.stringify(place!.model3d);
    for (const secret of ['SECRET-SERIAL', 'INTERNAL', 'Ocean Dr', 'Miami', 'Cents', 'cost']) expect(json).not.toContain(secret);
    expect(Object.keys(place!.model3d.units[0]!).sort()).toEqual(['condition', 'floor', 'id', 'name', 'spot', 'where']);
  });

  it('uses the office shape for businesses and what the office or customer picked', async () => {
    const business = await t.customer({ type: 'commercial', companyName: 'Doral Plaza' });
    const me = await t.portalUser(business.id);
    expect((await portalProperties(me))[0]!.model3d).toMatchObject({ shape: 'office', floors: 1, units: [] });

    await inject('PATCH', `/team/properties/${business.propertyId}`, owner, { buildingShape: 'warehouse', floors: 2 });
    expect((await portalProperties(me))[0]!.model3d).toMatchObject({ shape: 'warehouse', floors: 2 });

    // The customer picks the building when adding an address (optional).
    const added = await inject('POST', '/portal/properties', me, {
      label: 'Store',
      line1: '9 Flagler St',
      city: 'Miami',
      zip: '33130',
      buildingShape: 'store',
      floors: 1,
    });
    expect(added.statusCode).toBe(201);
    expect(added.json<PortalPropertyDto>().model3d).toEqual({ shape: 'store', floors: 1, units: [] });
    const simple = await inject('POST', '/portal/properties', me, { line1: '10 Flagler St', city: 'Miami', zip: '33130' });
    expect(simple.json<PortalPropertyDto>().model3d).toEqual({ shape: 'office', floors: 1, units: [] });
    expect((await inject('POST', '/portal/properties', me, { line1: '11 Flagler St', city: 'Miami', zip: '33130', floors: 99 })).statusCode).toBe(400);
  });

  it("never shows another customer's units or findings", async () => {
    const mine = await t.customer();
    const theirs = await t.customer();
    const me = await t.portalUser(mine.id);
    const unit = await insertEquipment(t.db, mine.propertyId, { type: 'condenser' });
    const other = await insertEquipment(t.db, theirs.propertyId, { type: 'condenser' });
    // A finding on my unit recorded on someone else's job doesn't count.
    const foreign = await insertJob(t.db, theirs.id, theirs.propertyId);
    await insertFinding(t.db, foreign.id, { equipmentId: unit.id, overall: 'repair' });
    const items = await portalProperties(me);
    expect(items).toHaveLength(1);
    expect(items[0]!.model3d.units).toEqual([expect.objectContaining({ id: unit.id, condition: '' })]);
    expect(JSON.stringify(items)).not.toContain(other.id);
  });
});
