import { describe, expect, it } from 'vitest';
import { LANGUAGES, NOTIFICATION_KEY_CHANNELS, NOTIFICATION_KEYS } from '@ias/shared';
import { DEFAULT_TEMPLATES, getDefaultTemplate } from './templates/defaults';
import { escapeHtml, placeholdersIn, renderMessage, renderPlain, smsInfo, toSmsAlphabet } from './templates/render';
import { allowedVars, sampleVars, validateTemplate } from './templates/validate';
import { SECURITY_KEYS } from './policy';

describe('default templates', () => {
  it('exist in English and Spanish for every message and channel', () => {
    for (const key of NOTIFICATION_KEYS) {
      for (const channel of NOTIFICATION_KEY_CHANNELS[key]) {
        for (const language of LANGUAGES) {
          expect(getDefaultTemplate(key, channel, language), `${key}/${channel}/${language}`).not.toBeNull();
        }
      }
      // No template for a channel the key does not declare.
      for (const channel of Object.keys(DEFAULT_TEMPLATES[key])) {
        expect(NOTIFICATION_KEY_CHANNELS[key]).toContain(channel);
      }
    }
  });

  it('pass the same validation the owner gets (placeholders, SMS length, STOP, sender)', () => {
    for (const key of NOTIFICATION_KEYS) {
      for (const channel of NOTIFICATION_KEY_CHANNELS[key]) {
        for (const language of LANGUAGES) {
          const t = getDefaultTemplate(key, channel, language)!;
          expect(validateTemplate(key, channel, language, t), `${key}/${channel}/${language}`).toEqual({});
        }
      }
    }
  });

  it('keep every text message within 2 SMS parts with realistic values', () => {
    for (const key of NOTIFICATION_KEYS) {
      for (const language of LANGUAGES) {
        const t = getDefaultTemplate(key, 'sms', language)!;
        const body = renderMessage('sms', t, sampleVars(key, language), { language, audience: 'customer' }).body;
        const info = smsInfo(body);
        expect(info.encoding, `${key}/${language}: ${body}`).toBe('GSM-7');
        expect(info.segments, `${key}/${language}: ${body}`).toBeLessThanOrEqual(2);
        expect(body.startsWith('IAS Florida') || body.includes('IAS Florida')).toBe(true);
        if (!SECURITY_KEYS.has(key)) {
          expect(body).toMatch(language === 'es' ? /Responde STOP para no recibir mensajes\.$/ : /Reply STOP to opt out\.$/);
        }
      }
    }
  });

  it('use only documented variables', () => {
    for (const key of NOTIFICATION_KEYS) {
      const allowed = new Set(allowedVars(key));
      for (const channel of NOTIFICATION_KEY_CHANNELS[key]) {
        for (const language of LANGUAGES) {
          const t = getDefaultTemplate(key, channel, language)!;
          for (const name of [...placeholdersIn(t.body), ...placeholdersIn(t.subject ?? '')]) expect(allowed.has(name)).toBe(true);
        }
      }
    }
  });
});

describe('rendering', () => {
  it('fills placeholders and tidies sentences when a value is missing', () => {
    expect(renderPlain('Hi {{customerName}}, your visit {{jobNumber}} is set.', { jobNumber: 'J-1001' }, 'en')).toBe(
      'Hi, your visit J-1001 is set.',
    );
    expect(renderPlain('Welcome, {{customerName}}!', {}, 'en')).toBe('Welcome!');
    expect(renderPlain('Hola {{customerName}}:', {}, 'es')).toBe('Hola:');
    expect(renderPlain('Paid {{amount}} ({{invoiceNumber}}). Thanks', { amount: '$5.00' }, 'en')).toBe('Paid $5.00. Thanks');
  });

  it('drops "Label: {{value}}" lines without a value and keeps the rest', () => {
    const text = renderPlain('When: {{date}}\nWhere: {{address}}\nCall us.', { date: 'Tue' }, 'en');
    expect(text).toBe('When: Tue\nCall us.');
    expect(renderPlain('When: {{date}}, {{window}}\nHi', {}, 'en')).toBe('Hi');
    expect(renderPlain('When: {{date}}, {{window}}', { date: 'Tuesday' }, 'en')).toBe('When: Tuesday');
    expect(renderPlain('Visit {{jobNumber}} ({{date}}, {{window}}) canceled.', { jobNumber: 'J-1' }, 'en')).toBe('Visit J-1 canceled.');
  });

  it('uses a friendly fallback for the technician and capitalizes a sentence start', () => {
    expect(renderPlain('{{technicianName}} is on the way.', {}, 'en')).toBe('Your technician is on the way.');
    expect(renderPlain('{{technicianName}} va en camino.', {}, 'es')).toBe('Tu técnico va en camino.');
    expect(renderPlain('{{technicianName}} is on the way.', { technicianName: 'Carlos' }, 'en')).toBe('Carlos is on the way.');
  });

  it('avoids a double period after values ending in one, keeping ellipses', () => {
    expect(renderPlain('New time: {{window}}. Call us...', { window: '8:00 a.m.' }, 'es')).toBe('New time: 8:00 a.m. Call us...');
  });

  it('accepts numbers and spaces inside braces', () => {
    expect(renderPlain('Code: {{ code }} ({{minutes}} min)', { code: 123456, minutes: 10 }, 'en')).toBe('Code: 123456 (10 min)');
  });

  it('subjects lose a dangling colon', () => {
    const r = renderMessage('email', { subject: 'Payment received: {{amount}}', body: 'Hi' }, {}, { language: 'en', audience: 'customer' });
    expect(r.subject).toBe('Payment received');
  });

  it('converts text messages to the SMS alphabet', () => {
    expect(toSmsAlphabet('Tu código está listo – ¿sí? ¡Mañana! “ok”')).toBe('Tu codigo esta listo - ¿si? ¡Mañana! "ok"');
    expect(smsInfo('a'.repeat(160))).toEqual({ characters: 160, segments: 1, encoding: 'GSM-7' });
    expect(smsInfo('a'.repeat(161)).segments).toBe(2);
    expect(smsInfo('€'.repeat(80))).toEqual({ characters: 160, segments: 1, encoding: 'GSM-7' });
    expect(smsInfo(`${'a'.repeat(70)}🙂`)).toMatchObject({ encoding: 'UCS-2', segments: 2 });
  });
});

describe('email rendering', () => {
  const opts = { language: 'en' as const, audience: 'customer' as const };

  it('escapes values in the HTML and builds a text alternative', () => {
    const r = renderMessage(
      'email',
      { subject: 'Hello {{customerName}}', body: 'Hi {{customerName}},\n\nYour total is {{amount}}.\n\n[Pay now]({{link}})' },
      { customerName: '<script>alert(1)</script> & Co', amount: '$10.00', link: 'https://pay.example.com/i/1?a=1&b=2' },
      opts,
    );
    expect(r.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; Co');
    expect(r.html).not.toContain('<script>');
    expect(r.html).toContain('href="https://pay.example.com/i/1?a=1&amp;b=2"');
    expect(r.html).toContain('>Pay now</a>');
    expect(r.body).toBe('Hi <script>alert(1)</script> & Co,\n\nYour total is $10.00.\n\nPay now: https://pay.example.com/i/1?a=1&b=2');
    expect(r.subject).toBe('Hello <script>alert(1)</script> & Co');
    expect(r.html).toContain('<title>Hello &lt;script&gt;');
  });

  it('only links buttons to http(s) and drops a button without its link', () => {
    const bad = renderMessage('email', { subject: 's', body: 'Hi\n\n[Open]({{link}})' }, { link: 'javascript:alert(1)' }, opts);
    expect(bad.html).not.toContain('javascript:');
    expect(bad.body).toBe('Hi');
    const missing = renderMessage('email', { subject: 's', body: 'Hi\n\n[Open]({{link}})' }, {}, opts);
    expect(missing.body).toBe('Hi');
  });

  it('does not let a value create a button', () => {
    const r = renderMessage('email', { subject: 's', body: '{{customerName}}' }, { customerName: '[Click](https://evil.example)' }, opts);
    // Rendered as plain (escaped, auto-linked) text, never as a button.
    expect(r.html).not.toContain('margin:6px 0 24px');
    expect(r.html).toContain('[Click](');
  });

  it('shows a login code in large type and lists as bullets', () => {
    const r = renderMessage('email', { subject: 's', body: 'Your code:\n\n{{code}}\n\n- one\n- two' }, { code: '482913' }, opts);
    expect(r.html).toMatch(/font-size:32px[^>]*>482913</);
    expect(r.html).toContain('<li style="margin:0 0 6px;">one</li>');
    expect(r.body).toBe('Your code:\n\n482913\n\n- one\n- two');
  });

  it('uses the branded layout in the message language', () => {
    const t = getDefaultTemplate('invoice_sent', 'email', 'es')!;
    const r = renderMessage('email', t, sampleVars('invoice_sent', 'es'), { language: 'es', audience: 'customer' });
    expect(r.html).toContain('<html lang="es"');
    expect(r.html).toContain('#050B14');
    expect(r.html).toContain('(786) 372-7744');
    expect(r.html).toContain('Recibes este correo por tu servicio con IAS Florida.');
    expect(r.subject).toBe('Factura INV-1023 de IAS Florida');
  });

  it('escapeHtml covers quotes', () => {
    expect(escapeHtml(`"'<>&`)).toBe('&quot;&#39;&lt;&gt;&amp;');
  });
});

describe('template validation', () => {
  it('rejects unknown and malformed placeholders', () => {
    expect(validateTemplate('job_scheduled', 'email', 'en', { subject: 'Hi {{nope}}', body: 'Hi {{customer name}}' })).toEqual({
      subject: [expect.stringContaining('{{nope}}')],
      body: [expect.stringContaining('two braces')],
    });
  });

  it('requires the code in login messages and the link in staff messages', () => {
    expect(validateTemplate('login_code', 'sms', 'en', { subject: null, body: 'IAS Florida: your code is ready' }).body).toEqual([
      expect.stringContaining('{{code}}'),
    ]);
    expect(validateTemplate('staff_invite', 'email', 'en', { subject: 'Hi', body: 'Join us' }).body).toEqual([
      expect.stringContaining('{{link}}'),
    ]);
  });

  it('requires STOP and the sender on customer text messages', () => {
    const errors = validateTemplate('job_completed', 'sms', 'en', { subject: null, body: 'Your visit is done.' });
    expect(errors.body).toHaveLength(2);
    expect(validateTemplate('login_code', 'sms', 'en', { subject: null, body: '{{code}} is your IAS Florida code' })).toEqual({});
  });

  it('limits text messages to 2 parts and needs subjects for email and push', () => {
    const long = `IAS Florida: ${'x'.repeat(300)} Reply STOP to opt out.`;
    expect(validateTemplate('job_completed', 'sms', 'en', { subject: null, body: long }).body?.[0]).toMatch(/Too long for 2 text messages/);
    expect(validateTemplate('job_completed', 'sms', 'es', { subject: null, body: `IAS Florida: ${'x'.repeat(300)} STOP` }).body?.[0]).toMatch(
      /Demasiado largo/,
    );
    expect(validateTemplate('job_completed', 'email', 'en', { subject: null, body: 'Hi' }).subject).toBeDefined();
    expect(validateTemplate('job_completed', 'push', 'en', { subject: 'x'.repeat(61), body: 'Hi' }).subject).toBeDefined();
    expect(validateTemplate('job_completed', 'sms', 'en', { subject: 'Hi', body: 'IAS Florida: hi. Reply STOP to opt out.' }).subject).toBeDefined();
  });
});
