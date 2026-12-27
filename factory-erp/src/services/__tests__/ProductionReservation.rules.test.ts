import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeTestEnvironment, assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { assertRealFirestoreEmulator } from '../../tests/emulatorProbe';

const PROJECT_ID = 'demo-production-reservations';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);
const OPERATOR = 'reservation-operator';
const PRODUCT = 'raw-material';
const WAREHOUSE = 'warehouse-1';
const STOCK_LEVEL = `${PRODUCT}_${WAREHOUSE}`;
let testEnv: RulesTestEnvironment;

function reservationId(orderId: string) {
  return `${orderId.length}:${orderId}:${STOCK_LEVEL.length}:${STOCK_LEVEL}`;
}

function reservation(orderId: string, quantity: number) {
  return {
    id: reservationId(orderId),
    productionOrderId: orderId,
    productionOrderNumber: orderId.toUpperCase(),
    productId: PRODUCT,
    warehouseId: WAREHOUSE,
    stockLevelId: STOCK_LEVEL,
    originalQuantity: quantity,
    reservedQuantity: quantity,
    consumedQuantity: 0,
    releasedQuantity: 0,
    status: 'active',
    createdAt: serverTimestamp(),
    createdBy: OPERATOR,
    updatedAt: serverTimestamp(),
    updatedBy: OPERATOR,
  };
}

function db(userId = OPERATOR, roleId = 'production-inventory') {
  return testEnv.authenticatedContext(userId, { roleId }).firestore();
}

async function createReservation(orderId = 'order-1', quantity = 5) {
  await assertSucceeds(setDoc(doc(db(), 'production_reservations', reservationId(orderId)), reservation(orderId, quantity)));
}

await assertRealFirestoreEmulator(PROJECT_ID);

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: '127.0.0.1',
      port: PORT,
      rules: readFileSync(resolve(__dirname, '../../..', 'firestore.rules'), 'utf8'),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const admin = ctx.firestore();
    for (const [userId, roleId, isActive] of [
      [OPERATOR, 'production-inventory', true],
      ['production-only', 'production-only', true],
      ['inventory-only', 'inventory-only', true],
      ['inactive-operator', 'production-inventory', false],
    ] as const) {
      await setDoc(doc(admin, 'users', userId), { firebaseUid: userId, roleId, isActive, deletedAt: null });
    }
    for (const [roleId, permissions] of [
      ['production-inventory', ['production:read', 'production:write', 'inventory:read', 'inventory:write']],
      ['production-only', ['production:read', 'production:write']],
      ['inventory-only', ['inventory:read', 'inventory:write']],
    ] as const) {
      await setDoc(doc(admin, 'roles', roleId), { permissions: [...permissions], isActive: true });
    }
  });
});

afterAll(async () => {
  await testEnv?.cleanup();
});

describe('production reservation ownership rules', () => {
  it('accepts two independent holds and consumes only one of them atomically', async () => {
    const d = db();
    await assertSucceeds(setDoc(doc(d, 'stock_levels', STOCK_LEVEL), {
      productId: PRODUCT, warehouseId: WAREHOUSE, quantity: 100,
      reservedQuantity: 12, availableQuantity: 88, minimumStockLevel: 0,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: OPERATOR,
    }));
    await createReservation('order-1', 5);
    await createReservation('order-2', 7);
    const batch = writeBatch(d);
    batch.update(doc(d, 'production_reservations', reservationId('order-1')), {
      reservedQuantity: 0, consumedQuantity: 5, status: 'consumed', releaseReason: 'consumed',
      consumedAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    });
    batch.update(doc(d, 'stock_levels', STOCK_LEVEL), {
      quantity: 95, reservedQuantity: 7, availableQuantity: 88,
      updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    });
    await assertSucceeds(batch.commit());
    expect((await getDoc(doc(d, 'production_reservations', reservationId('order-2')))).data()).toMatchObject({
      reservedQuantity: 7, consumedQuantity: 0, status: 'active',
    });
    expect((await getDoc(doc(d, 'stock_levels', STOCK_LEVEL))).data()?.reservedQuantity).toBe(7);
  });

  it('rejects a reservation for one order stored under another order identity', async () => {
    const body = reservation('order-2', 7);
    body.id = reservationId('order-1');
    await assertFails(setDoc(doc(db(), 'production_reservations', body.id), body));
  });

  it('rejects rewriting the production order that owns an existing reservation', async () => {
    await createReservation();
    await assertFails(updateDoc(doc(db(), 'production_reservations', reservationId('order-1')), {
      productionOrderId: 'order-2', updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
  });

  it('rejects borrowing the total shared hold to overdraw an individual reservation', async () => {
    await createReservation('order-1', 5);
    await createReservation('order-2', 7);
    await assertFails(updateDoc(doc(db(), 'production_reservations', reservationId('order-1')), {
      reservedQuantity: 0, consumedQuantity: 6, status: 'consumed',
      updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
    expect((await getDoc(doc(db(), 'production_reservations', reservationId('order-2')))).data()?.reservedQuantity).toBe(7);
  });

  it.each(['production-only', 'inventory-only'])('accepts either production:write or inventory:write to consume a reservation', async (userId) => {
    await createReservation();
    await assertSucceeds(updateDoc(doc(db(userId, userId), 'production_reservations', reservationId('order-1')), {
      reservedQuantity: 0, consumedQuantity: 5, status: 'consumed',
      updatedAt: serverTimestamp(), updatedBy: userId,
    }));
  });

  it('rejects inactive and unauthenticated actors', async () => {
    await createReservation();
    const update = { reservedQuantity: 0, consumedQuantity: 5, status: 'consumed', updatedAt: serverTimestamp() };
    await assertFails(updateDoc(doc(db('inactive-operator'), 'production_reservations', reservationId('order-1')), update));
    await assertFails(updateDoc(doc(testEnv.unauthenticatedContext().firestore(), 'production_reservations', reservationId('order-1')), update));
  });

  it('rejects a forged update actor', async () => {
    await createReservation();
    await assertFails(updateDoc(doc(db(), 'production_reservations', reservationId('order-1')), {
      reservedQuantity: 0, consumedQuantity: 5, status: 'consumed',
      updatedAt: serverTimestamp(), updatedBy: 'another-user',
    }));
  });
});

describe('production reservation decimal rules', () => {
  it('accepts the balanced 0.1 + 0.2 representation against an original 0.3', async () => {
    const body = { ...reservation('order-1', 0.3), reservedQuantity: 0.1, consumedQuantity: 0.2 };
    await assertSucceeds(setDoc(doc(db(), 'production_reservations', body.id), body));
  });

  it('accepts a final 0.30000000000000004 consumption against the equivalent 0.3 hold', async () => {
    await createReservation('order-1', 0.3);
    await assertSucceeds(updateDoc(doc(db(), 'production_reservations', reservationId('order-1')), {
      reservedQuantity: 0, consumedQuantity: 0.1 + 0.2, status: 'consumed',
      consumedAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
  });

  it('accepts a final decimal balance split between consumption and release', async () => {
    await createReservation('order-1', 0.3);
    await assertSucceeds(updateDoc(doc(db(), 'production_reservations', reservationId('order-1')), {
      reservedQuantity: 0, consumedQuantity: 0.1, releasedQuantity: 0.2, status: 'released',
      releasedAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
  });

  it('settles a final slice without subtractive cancellation manufacturing an overdraw', async () => {
    const body = { ...reservation('order-1', 10), reservedQuantity: 0.3, consumedQuantity: 9.7 };
    const ref = doc(db(), 'production_reservations', body.id);
    await assertSucceeds(setDoc(ref, body));
    await assertSucceeds(updateDoc(ref, {
      reservedQuantity: 0, consumedQuantity: 10, status: 'consumed',
      updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
  });

  it('rejects a real overdraw after partial consumption even within the original balance tolerance', async () => {
    const body = { ...reservation('order-1', 10), reservedQuantity: 0.3, consumedQuantity: 9.7 };
    const ref = doc(db(), 'production_reservations', body.id);
    await assertSucceeds(setDoc(ref, body));
    await assertFails(updateDoc(ref, {
      reservedQuantity: 0, consumedQuantity: 10.000000000000002, status: 'consumed',
      updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
  });

  it.each([0.300000000001, 0.300000000000001, 0.3000000005, 0.299999999999])('rejects the genuine balance difference %s', async (consumedQuantity) => {
    await createReservation('order-1', 0.3);
    await assertFails(updateDoc(doc(db(), 'production_reservations', reservationId('order-1')), {
      reservedQuantity: 0, consumedQuantity, status: 'consumed',
      updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
  });

  it('rejects a real 1e-18 difference on a 1e-12 quantity without rounding stock units', async () => {
    await createReservation('order-1', 1e-12);
    await assertFails(updateDoc(doc(db(), 'production_reservations', reservationId('order-1')), {
      reservedQuantity: 0, consumedQuantity: 1.000001e-12, status: 'consumed',
      updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
  });

  it('rejects reducing consumed quantity to manufacture a new hold', async () => {
    await createReservation();
    const ref = doc(db(), 'production_reservations', reservationId('order-1'));
    await assertSucceeds(updateDoc(ref, {
      reservedQuantity: 3, consumedQuantity: 2, updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
    await assertFails(updateDoc(ref, {
      reservedQuantity: 4, consumedQuantity: 1, updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
  });

  it('rejects consuming a released hold even when another order has reserved material', async () => {
    await createReservation('order-1', 5);
    await createReservation('order-2', 7);
    const ref = doc(db(), 'production_reservations', reservationId('order-1'));
    await assertSucceeds(updateDoc(ref, {
      reservedQuantity: 0, releasedQuantity: 5, status: 'released',
      updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
    await assertFails(updateDoc(ref, {
      consumedQuantity: 5, releasedQuantity: 0, status: 'consumed',
      updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
    expect((await getDoc(doc(db(), 'production_reservations', reservationId('order-2')))).data()?.reservedQuantity).toBe(7);
  });

  it('rejects a positive decimal increment on an exhausted hold', async () => {
    await createReservation('order-1', 0.3);
    const ref = doc(db(), 'production_reservations', reservationId('order-1'));
    await assertSucceeds(updateDoc(ref, {
      reservedQuantity: 0, consumedQuantity: 0.3, status: 'consumed',
      updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
    await assertFails(updateDoc(ref, {
      consumedQuantity: 0.3000000000000001, updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
  });

  it('accepts either permission for a numerically equivalent decimal balance', async () => {
    await createReservation('order-1', 0.3);
    await assertSucceeds(updateDoc(doc(db('production-only', 'production-only'), 'production_reservations', reservationId('order-1')), {
      reservedQuantity: 0, consumedQuantity: 0.1 + 0.2, status: 'consumed',
      updatedAt: serverTimestamp(), updatedBy: 'production-only',
    }));
  });

  it('cannot increase the immutable original quantity to cover an overdraw', async () => {
    await createReservation('order-1', 0.3);
    await assertFails(updateDoc(doc(db(), 'production_reservations', reservationId('order-1')), {
      originalQuantity: 0.300000000001, reservedQuantity: 0, consumedQuantity: 0.300000000001, status: 'consumed',
      updatedAt: serverTimestamp(), updatedBy: OPERATOR,
    }));
  });

  it.each([Infinity, NaN])('rejects non-finite quantity %s', async (quantity) => {
    const body = reservation('order-1', quantity);
    await assertFails(setDoc(doc(db(), 'production_reservations', body.id), body));
  });
});
