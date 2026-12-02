/** Link to the QR sticker print view (/stickers), remembering where "Back" goes. */
export function stickersHref(target: { equipmentId: string } | { propertyId: string }, from: string): string {
  const query = new URLSearchParams('equipmentId' in target ? { equipment: target.equipmentId } : { property: target.propertyId });
  query.set('from', from);
  return `/stickers?${query.toString()}`;
}
