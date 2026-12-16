/**
 * API contract: QR stickers on equipment.
 *
 * Every unit can get a sticker whose QR code opens `<client app>/q/<token>`.
 * The token is 12 characters from an alphabet without look-alike characters
 * (no 0/O, 1/I/L), so it can also be read out over the phone. It is not a
 * password: the client app only resolves it for the customer the unit belongs
 * to, and the team app only for staff who may see the unit.
 *
 *   POST /team/equipment/:id/qr             create the token if missing ({ rotate: true } replaces it; office only)
 *   POST /team/properties/:id/equipment-qr  tokens for every active unit at an address (a sheet of stickers)
 *   GET  /team/qr/:token                    which unit a sticker belongs to
 *   GET  /portal/qr/:token                  the signed-in customer's unit, or 404
 *   GET  /qr/:token/landing                 public: the team-app link for a scanned sticker
 */
import { z } from 'zod';
import type { EquipmentType } from '../enums';

/** 2–9 and A–Z without I, L and O: 31 symbols, nothing that looks like another one. */
export const QR_TOKEN_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const QR_TOKEN_LENGTH = 12;

const QR_TOKEN_RE = new RegExp(`^[${QR_TOKEN_ALPHABET}]{${QR_TOKEN_LENGTH}}$`);

/**
 * Canonical form of a token typed or scanned (upper case, spaces and dashes
 * removed), or null when it can't be a token.
 */
export function normalizeQrToken(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || raw.length > 64) return null;
  const token = raw.replace(/[\s-]/g, '').toUpperCase();
  return QR_TOKEN_RE.test(token) ? token : null;
}

/** "ABCD-EFGH-JKMN": easier to read on a sticker or over the phone. */
export function formatQrToken(token: string): string {
  return token.match(/.{1,4}/g)?.join('-') ?? token;
}

/** Path of a sticker's page in the client app. */
export const qrPagePath = (token: string): string => `/q/${token}`;

export const equipmentQrSchema = z
  .object({
    /** Replace the sticker's code (the old sticker stops working). Owner and dispatcher only. */
    rotate: z.boolean().optional().default(false),
  })
  .default({ rotate: false });
export type EquipmentQrInput = z.input<typeof equipmentQrSchema>;

export const qrTokenParams = z.object({ token: z.string().max(64) });

/** What a sticker prints: the code and the unit's public label (never the customer or address). */
export interface EquipmentQrDto {
  equipmentId: string;
  propertyId: string;
  token: string;
  /** Full link encoded in the QR code: PUBLIC_CLIENT_APP_URL + "/q/" + token. */
  url: string;
  equipment: {
    type: EquipmentType;
    name: string | null;
    brand: string | null;
    model: string | null;
  };
}

export interface PropertyQrSheetDto {
  propertyId: string;
  items: EquipmentQrDto[];
}

/** GET /team/qr/:token */
export interface QrLookupDto {
  equipmentId: string;
  propertyId: string;
  customerId: string;
}

/** GET /portal/qr/:token */
export interface PortalQrLookupDto {
  equipmentId: string;
  /** Where a team member who scanned the sticker with the phone camera should go: PUBLIC_TEAM_APP_URL + "/q/" + token. */
  staffUrl: string;
}

/**
 * GET /qr/:token/landing (public, no session): the links a sticker's landing
 * page offers before anyone signs in. Says nothing about the unit or whether
 * the code exists; the customer app resolves the unit after sign-in.
 */
export interface QrLandingDto {
  token: string;
  /** "Open in IAS Team" for technicians. */
  staffUrl: string;
}

/** Path of a sticker's page in the team app (GET /team/qr/:token resolves it). */
export const qrStaffPagePath = (token: string): string => `/q/${token}`;
