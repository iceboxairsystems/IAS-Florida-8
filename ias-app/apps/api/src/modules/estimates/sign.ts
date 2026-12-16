/**
 * Signing an estimate, shared by the technician's phone (team app) and the
 * client app. In one transaction:
 *   1. lock the estimate (SELECT ... FOR UPDATE) and check it can be signed;
 *   2. price every option with the engine, exactly as the customer saw it;
 *   3. store the signature image (storage + attachments row);
 *   4. freeze the sealed snapshot (canonical JSON, no costs) and its sha256;
 *   5. lock the estimate (database triggers then refuse any change) and audit.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, ne } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import sharp from 'sharp';
import { SIGNATURE_MAX_BYTES, type SignEstimateInput } from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import { attachments, estimates, invoices } from '../../db/schema';
import { audit } from '../../lib/audit';
import { sha256Hex } from '../../lib/crypto';
import { badRequest, conflict } from '../../lib/errors';
import { getSettings } from '../../lib/settings';
import type { Storage } from '../../lib/storage';
import { getPricingMembership } from '../memberships/service';
import {
  buildEstimateDocument,
  previewContext,
  priceOptions,
  serviceDateFor,
  snapshotSha256,
  type EstimateSnapshot,
} from './document';
import { assertLinesPriced, loadEstimateBundle, type EstimateScope } from './service';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const DATA_URL_PREFIX = 'data:image/png;base64,';

export interface SignatureImage {
  png: Buffer;
  sha256: string;
  width: number;
  height: number;
}

function invalidSignature(message: string): never {
  throw badRequest('Some fields are not valid', { signaturePng: [message] });
}

/** Decodes the PNG data URL from the signature pad and checks it really is a PNG. */
export function decodeSignaturePng(dataUrl: string): SignatureImage {
  if (!dataUrl.startsWith(DATA_URL_PREFIX)) invalidSignature('The signature must be a PNG image');
  const base64 = dataUrl.slice(DATA_URL_PREFIX.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) invalidSignature('The signature image is damaged');
  const png = Buffer.from(base64, 'base64');
  if (png.length > SIGNATURE_MAX_BYTES)
    invalidSignature('The signature image is too large (max 500 KB)');
  // Signature (8) + IHDR chunk (25) + IEND (12) at the very least.
  if (png.length < 45 || !png.subarray(0, 8).equals(PNG_MAGIC))
    invalidSignature('The signature must be a PNG image');
  if (png.subarray(12, 16).toString('latin1') !== 'IHDR')
    invalidSignature('The signature image is damaged');
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (width < 1 || height < 1 || width > 5000 || height > 5000)
    invalidSignature('The signature image has an invalid size');
  return { png, sha256: sha256Hex(png), width, height };
}

/**
 * Re-encodes the signature through sharp so only clean pixels are stored:
 * no metadata, text chunks or trailing bytes from the client survive.
 */
export async function reencodeSignaturePng(image: SignatureImage): Promise<SignatureImage> {
  let png: Buffer;
  try {
    png = await sharp(image.png, { limitInputPixels: 5000 * 5000 }).png({ compressionLevel: 9 }).toBuffer();
  } catch {
    invalidSignature('The signature image is damaged');
  }
  return { png, sha256: sha256Hex(png), width: image.width, height: image.height };
}

export interface SignActor {
  signedVia: 'technician_device' | 'client_app';
  staffUserId: string | null;
  portalUserId: string | null;
  ip: string | null;
  userAgent: string | null;
}

export async function signEstimate(
  db: DbOrTx,
  storage: Storage,
  request: FastifyRequest | null,
  estimateId: string,
  scope: EstimateScope,
  input: SignEstimateInput,
  actor: SignActor,
  now = new Date(),
): Promise<{ snapshotSha256: string }> {
  const image = await reencodeSignaturePng(decodeSignaturePng(input.signaturePng));
  const storageKey = `signatures/${estimateId}/${randomUUID()}.png`;
  let stored = false;
  try {
    return await db.transaction(async (tx) => {
      const bundle = await loadEstimateBundle(tx, estimateId, scope, { lock: true });
      const { estimate, customer, job } = bundle;
      if (estimate.locked || estimate.status === 'approved')
        throw conflict('This estimate is already signed');
      if (estimate.status !== 'sent' && estimate.status !== 'viewed') {
        throw conflict(
          estimate.status === 'draft'
            ? 'Send the estimate before signing it'
            : `A ${estimate.status} estimate can't be signed`,
        );
      }
      if (!estimate.validUntil || estimate.validUntil.getTime() <= now.getTime()) {
        throw conflict('This estimate has expired. Ask us for an updated one.');
      }
      const option = bundle.options.find((o) => o.id === input.optionId);
      if (!option)
        throw badRequest('Some fields are not valid', {
          optionId: ['Choose one of the options on this estimate'],
        });
      if (option.lines.length === 0) throw conflict('This option has no items');
      await assertLinesPriced(tx, estimate.id, 'signing');
      if (job?.status === 'completed') {
        // The visit is over. Signing is still fine when nothing was invoiced (the invoice is built
        // from this signature right after); once an invoice exists the work needs a new visit.
        const [billed] = await tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(and(eq(invoices.jobId, job.id), ne(invoices.status, 'void')))
          .limit(1);
        if (billed) throw conflict('This visit was already invoiced. Ask our office to add this work to a new visit.');
      }

      const settings = await getSettings(tx);
      const membership = await getPricingMembership(tx, customer.id, serviceDateFor(job, now));
      const ctx = previewContext(bundle, membership, now);
      const pricing = priceOptions(bundle, ctx, settings);
      const document = buildEstimateDocument(bundle, ctx, pricing, settings);

      await storage.put(storageKey, image.png, 'image/png');
      stored = true;
      const [attachment] = await tx
        .insert(attachments)
        .values({
          ownerType: 'signature',
          ownerId: estimate.id,
          customerId: estimate.customerId,
          jobId: estimate.jobId,
          storageKey,
          contentType: 'image/png',
          byteSize: image.png.length,
          sha256: image.sha256,
          width: image.width,
          height: image.height,
          caption: input.signerName,
          visibleToCustomer: true,
          uploadedByStaffId: actor.staffUserId,
          uploadedByPortalUserId: actor.portalUserId,
        })
        .returning({ id: attachments.id });

      const snapshot: EstimateSnapshot = {
        ...document,
        chosenOptionId: option.id,
        signature: {
          signerName: input.signerName,
          signedAt: now.toISOString(),
          signedVia: actor.signedVia,
          portalUserId: actor.portalUserId,
          staffUserId: actor.staffUserId,
          ip: actor.ip,
          userAgent: actor.userAgent,
          attachmentId: attachment!.id,
          imageSha256: image.sha256,
        },
      };
      const sha = snapshotSha256(snapshot);
      await tx
        .update(estimates)
        .set({
          status: 'approved',
          approvedOptionId: option.id,
          signedAt: now,
          signedByName: input.signerName,
          signedByPortalUserId: actor.portalUserId,
          signedVia: actor.signedVia,
          signatureAttachmentId: attachment!.id,
          signerIp: actor.ip,
          signerUserAgent: actor.userAgent,
          snapshot,
          snapshotSha256: sha,
          locked: true,
          ...(estimate.viewedAt ? {} : { viewedAt: now }),
        })
        .where(eq(estimates.id, estimate.id));
      const chosen = document.options.find((o) => o.id === option.id);
      await audit(tx, request, {
        action: 'estimate.signed',
        entityType: 'estimate',
        entityId: estimate.id,
        metadata: {
          optionId: option.id,
          signedVia: actor.signedVia,
          snapshotSha256: sha,
          totalCents: chosen?.pricing.totalCents ?? null,
        },
      });
      return { snapshotSha256: sha };
    });
  } catch (err) {
    if (stored) await storage.remove(storageKey).catch(() => undefined);
    throw err;
  }
}
