/**
 * Short-lived file links for <img> tags and PDFs opened outside the app
 * (contract: packages/shared/src/api/files.ts).
 *
 * Issuing (the `*-url` routes in jobs, estimates and invoices): the route runs
 * the same access check as the file route itself, then calls one of the
 * functions below. Photos on S3/R2 get the storage's presigned URL; anything
 * else (local storage, PDFs, which are rendered on request) gets
 * `/api/v1/files/<token>` (see token.ts).
 *
 * Serving (`GET /api/v1/files/:token`, public): the token is verified (HMAC,
 * expiry), then the person it was issued to is loaded again (session still
 * open, account still active, role from the database) and the same access
 * check runs again before the file is streamed or the PDF rendered. Anything
 * wrong answers 404, so a token never tells whether a file exists; an expired
 * token answers 403 so the app knows to ask for a new link.
 */
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { API_PREFIX, FILE_URL_TTL_SECONDS, can, type FileUrlDto, type Permission } from '@ias/shared';
import type { AppConfig } from '../../config';
import type { DbOrTx } from '../../db/client';
import { portalUsers, sessions, staffUsers } from '../../db/schema';
import { forbidden, notFound, unauthorized } from '../../lib/errors';
import { sendPdf } from '../../lib/pdf';
import type { Storage } from '../../lib/storage';
import { renderEstimatePdfFor } from '../estimates/service';
import { renderInvoicePdfFor } from '../invoices/service';
import type { AttachmentRow } from '../jobs/dto';
import { getAttachmentForActor, sendAttachmentFile } from '../jobs/field.service';
import { getPortalAttachment } from '../jobs/portal.service';
import type { Actor } from '../jobs/service';
import { signFileToken, verifyFileToken, type FileResource, type FileSubject } from './token';

/** The signed-in person asking for a link (use after requireStaff / requirePortal). */
export function fileSubjectOf(request: FastifyRequest): FileSubject {
  const auth = request.auth;
  if (!auth) throw unauthorized();
  return auth.kind === 'staff'
    ? { type: 'staff', id: auth.staff.id, sessionId: auth.sessionId }
    : { type: 'portal', id: auth.portalUser.id, sessionId: auth.sessionId };
}

/**
 * `/api/v1/files/<token>` for this resource and the signed-in person: absolute
 * (`https://api…`) when PUBLIC_API_URL is set, so the native apps can hand it
 * to the system browser; relative in development, where the Vite proxy serves it.
 */
export function tokenFileUrl(
  config: Pick<AppConfig, 'APP_HMAC_KEY' | 'PUBLIC_API_URL'>,
  request: FastifyRequest,
  resource: FileResource,
  now = new Date(),
): FileUrlDto {
  const { token, expiresAt } = signFileToken(config.APP_HMAC_KEY, resource, fileSubjectOf(request), now);
  const base = config.PUBLIC_API_URL ? config.PUBLIC_API_URL.replace(/\/+$/, '') : '';
  return { url: `${base}${API_PREFIX}/files/${token}`, expiresAt: expiresAt.toISOString() };
}

/** Link to a photo the caller was already allowed to open: presigned on S3/R2, else a file token. */
export async function attachmentFileUrl(
  deps: { config: Pick<AppConfig, 'APP_HMAC_KEY'>; storage: Storage },
  request: FastifyRequest,
  row: AttachmentRow,
  size: 'thumb' | 'full',
): Promise<FileUrlDto> {
  const now = new Date();
  const key = size === 'thumb' && row.thumbStorageKey ? row.thumbStorageKey : row.storageKey;
  const signed = await deps.storage.signedUrl(key, FILE_URL_TTL_SECONDS);
  if (signed) {
    return { url: signed, expiresAt: new Date(now.getTime() + FILE_URL_TTL_SECONDS * 1000).toISOString() };
  }
  return tokenFileUrl(deps.config, request, { kind: 'attachment', id: row.id, size }, now);
}

// ---------------------------------------------------------------------------
// Serving
// ---------------------------------------------------------------------------

type Holder =
  | { kind: 'staff'; actor: Actor }
  | { kind: 'portal'; userId: string; customerId: string; canApprove: boolean };

/** The person a token was issued to, if their session and account are still good. */
async function loadHolder(db: DbOrTx, subject: FileSubject, now: Date): Promise<Holder | null> {
  const [session] = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(
      and(
        eq(sessions.id, subject.sessionId),
        eq(sessions.subjectType, subject.type),
        eq(sessions.subjectId, subject.id),
        eq(sessions.mfaPending, false),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
      ),
    )
    .limit(1);
  if (!session) return null;

  if (subject.type === 'staff') {
    const [staff] = await db
      .select({ id: staffUsers.id, role: staffUsers.role, name: staffUsers.name, active: staffUsers.active })
      .from(staffUsers)
      .where(eq(staffUsers.id, subject.id))
      .limit(1);
    if (!staff?.active) return null;
    return { kind: 'staff', actor: { id: staff.id, role: staff.role, name: staff.name } };
  }
  const [user] = await db.select().from(portalUsers).where(eq(portalUsers.id, subject.id)).limit(1);
  if (!user || user.deletedAt || user.status !== 'active' || !user.customerId) return null;
  return { kind: 'portal', userId: user.id, customerId: user.customerId, canApprove: user.canApprove };
}

/** Same permissions as the session routes for each kind of file. */
const STAFF_PERMISSION: Record<FileResource['kind'], Permission> = {
  attachment: 'jobs.work',
  estimate_pdf: 'estimates.write',
  invoice_pdf: 'payments.collect',
};

/** PDFs open in a browser tab: let the browser's PDF viewer load the document itself. */
const PDF_CSP = "default-src 'none'; object-src 'self'; frame-ancestors 'none'";

export async function serveFileToken(
  deps: { db: DbOrTx; config: Pick<AppConfig, 'APP_HMAC_KEY'>; storage: Storage },
  reply: FastifyReply,
  token: string,
  now = new Date(),
): Promise<FastifyReply> {
  const verified = verifyFileToken(deps.config.APP_HMAC_KEY, token, now);
  if (!verified.ok) {
    throw verified.reason === 'expired' ? forbidden('This link has expired. Open the file again from the app.') : notFound('File');
  }
  const { resource, subject } = verified.grant;
  const holder = await loadHolder(deps.db, subject, now);
  if (!holder) throw notFound('File');
  if (holder.kind === 'staff' && !can(holder.actor.role, STAFF_PERMISSION[resource.kind])) throw notFound('File');

  // The link itself is the credential: any page (the native apps' capacitor:// or
  // https://localhost origins included) may show the image.
  reply.header('cross-origin-resource-policy', 'cross-origin');
  reply.header('x-robots-tag', 'noindex, nofollow');

  switch (resource.kind) {
    case 'attachment': {
      const row =
        holder.kind === 'staff'
          ? await getAttachmentForActor(deps.db, holder.actor, resource.id)
          : await getPortalAttachment(deps.db, holder.customerId, resource.id);
      return sendAttachmentFile(reply, deps.storage, row, resource.size);
    }
    case 'estimate_pdf': {
      const scope =
        holder.kind === 'staff'
          ? { kind: 'staff' as const, staffId: holder.actor.id, role: holder.actor.role, includeCosts: false }
          : { kind: 'portal' as const, customerId: holder.customerId, portalUserId: holder.userId, canApprove: holder.canApprove };
      const { pdf, filename } = await renderEstimatePdfFor(deps.db, deps.storage, resource.id, scope, resource.lang ?? undefined);
      return sendPdf(reply.header('content-security-policy', PDF_CSP), pdf, filename);
    }
    case 'invoice_pdf': {
      const scope =
        holder.kind === 'staff'
          ? { kind: 'staff' as const, staffId: holder.actor.id, role: holder.actor.role, includeCosts: false }
          : { kind: 'portal' as const, customerId: holder.customerId };
      const { pdf, filename } = await renderInvoicePdfFor(deps.db, resource.id, scope, resource.lang ?? undefined);
      return sendPdf(reply.header('content-security-policy', PDF_CSP), pdf, filename);
    }
  }
}

/**
 * Rate-limit bucket for the file route: the session the token was issued to
 * (so an office behind one IP isn't throttled together), PDFs apart from
 * photos; invalid tokens count against the caller's IP.
 */
export function fileRateLimitKey(keyBase64: string, request: FastifyRequest): string {
  const token = (request.params as Record<string, unknown> | undefined)?.['*'];
  if (typeof token === 'string') {
    const verified = verifyFileToken(keyBase64, token);
    if (verified.ok) {
      const kind = verified.grant.resource.kind === 'attachment' ? 'img' : 'pdf';
      return `file-${kind}:${verified.grant.subject.sessionId}`;
    }
  }
  return `file-ip:${request.ip}`;
}
