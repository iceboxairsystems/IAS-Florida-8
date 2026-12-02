import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { encodeQr } from '../lib/qr';
import { QrCode } from './QrCode';
import { QrSticker, StickerSheet } from './QrSticker';

const URL_ = 'https://app.iasflorida.com/q/ABCDEFGHJKMN';

describe('QrCode', () => {
  it('draws the code as an accessible SVG, with the quiet zone asked for', () => {
    render(<QrCode value={URL_} label="QR of the unit" ecc="H" quietZone={2} />);
    const svg = screen.getByRole('img', { name: 'QR of the unit' });
    const size = encodeQr(URL_, 'H').size;
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${size + 4} ${size + 4}`);
    expect(svg.querySelector('path')?.getAttribute('d')).toMatch(/^M2 2h1v1h-1z/);
  });
});

describe('QrSticker', () => {
  it('prints the wordmark, the unit, both languages and the phone, never more', () => {
    render(<QrSticker id="1" url={URL_} title="Upstairs AC" detail="Carrier 24ACC636" phone="(786) 372-7744" />);
    const sticker = screen.getByRole('article', { name: 'Upstairs AC' });
    expect(sticker.style.width).toBe('2in');
    expect(sticker.style.height).toBe('2in');
    expect(sticker.textContent).toContain('IAS Florida');
    expect(sticker.textContent).toContain('Upstairs AC · Carrier 24ACC636');
    expect(sticker.textContent).toContain('Scan for service history');
    expect(sticker.textContent).toContain('Escanea para ver el historial');
    expect(sticker.textContent).toContain('(786) 372-7744');
    // High error correction: version 5-H for a link of this length.
    expect(encodeQr(URL_, 'H').version).toBeGreaterThanOrEqual(5);
  });

  it('lays out one label per page, or 12 per letter sheet', () => {
    const stickers = Array.from({ length: 13 }, (_, i) => ({ id: String(i), url: `${URL_}${i}`, title: `Unit ${i}` }));
    const { container, rerender } = render(<StickerSheet stickers={stickers} phone="(786) 372-7744" layout="label" />);
    expect(container.querySelectorAll('.ias-print-page')).toHaveLength(13);
    expect(container.querySelector('style')?.textContent).toContain('size: 2in 2in');
    rerender(<StickerSheet stickers={stickers} phone="(786) 372-7744" layout="sheet" />);
    const pages = container.querySelectorAll('.ias-print-page');
    expect(pages).toHaveLength(2);
    expect(pages[0]!.querySelectorAll('.ias-sticker')).toHaveLength(12);
    expect(pages[1]!.querySelectorAll('.ias-sticker')).toHaveLength(1);
    expect(container.querySelector('style')?.textContent).toContain('size: letter');
  });
});
