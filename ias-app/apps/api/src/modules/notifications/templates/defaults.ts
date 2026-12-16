/**
 * Default text of every automatic message, in English and Spanish.
 * The owner can override any of them from the team app (stored in
 * `notification_templates`); deleting the override brings these back.
 *
 * Style: short, warm and professional. Text messages start with the sender
 * ("IAS Florida:"), fit in two SMS parts and end with the opt-out line (except
 * security codes). Spanish uses "tú", like the opt-out line customers know.
 * Placeholders allowed per message: NOTIFICATION_TEMPLATE_VARS in @ias/shared.
 */
import type { Language, NotificationChannel, NotificationKey } from '@ias/shared';
import type { TemplateText } from './render';

type Copy = { subject?: string; body: string };
type PerLanguage = Record<Language, Copy>;
type KeyDefaults = Partial<Record<NotificationChannel, PerLanguage>>;

const STOP_EN = 'Reply STOP to opt out.';
const STOP_ES = 'Responde STOP para no recibir mensajes.';

export const DEFAULT_TEMPLATES: Record<NotificationKey, KeyDefaults> = {
  login_code: {
    sms: {
      en: { body: "{{code}} is your {{companyName}} sign-in code. It expires in {{minutes}} minutes. Don't share it with anyone." },
      es: { body: '{{code}} es tu código para entrar a {{companyName}}. Vence en {{minutes}} minutos. No lo compartas con nadie.' },
    },
    email: {
      en: {
        subject: '{{code}} is your {{companyName}} sign-in code',
        body: `Hi,

Use this code to sign in to the {{companyName}} app:

{{code}}

It expires in {{minutes}} minutes. If you didn't try to sign in, you can safely ignore this email.

For your security, never share this code. Our team will never ask you for it.`,
      },
      es: {
        subject: '{{code}} es tu código de acceso a {{companyName}}',
        body: `Hola:

Usa este código para entrar a la app de {{companyName}}:

{{code}}

Vence en {{minutes}} minutos. Si no intentaste entrar, puedes ignorar este correo.

Por tu seguridad, no compartas este código. Nuestro equipo nunca te lo pedirá.`,
      },
    },
  },

  registration_received: {
    sms: {
      en: {
        body: `{{companyName}}: Hi {{customerName}}, we received your sign-up. Our office will review it and let you know as soon as your account is ready. ${STOP_EN}`,
      },
      es: {
        body: `{{companyName}}: Hola {{customerName}}, recibimos tu registro. Nuestra oficina lo revisará y te avisaremos en cuanto tu cuenta esté lista. ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: 'We received your sign-up',
        body: `Hi {{customerName}},

Thanks for signing up for the {{companyName}} app. Our office will review your request and confirm your account shortly.

Once it's approved you'll be able to see your visits, estimates and invoices, and request service from your phone.

Questions? Call us at {{companyPhone}}.`,
      },
      es: {
        subject: 'Recibimos tu registro',
        body: `Hola {{customerName}}:

Gracias por registrarte en la app de {{companyName}}. Nuestra oficina revisará tu solicitud y confirmará tu cuenta en breve.

Cuando esté aprobada podrás ver tus visitas, presupuestos y facturas, y pedir servicio desde tu teléfono.

¿Preguntas? Llámanos al {{companyPhone}}.`,
      },
    },
  },

  registration_approved: {
    sms: {
      en: {
        body: `{{companyName}}: Welcome, {{customerName}}! Your account is ready. Sign in to see your visits, estimates and invoices: {{link}} ${STOP_EN}`,
      },
      es: {
        body: `{{companyName}}: ¡Te damos la bienvenida, {{customerName}}! Tu cuenta está lista. Entra para ver tus visitas, presupuestos y facturas: {{link}} ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: 'Your {{companyName}} account is ready',
        body: `Hi {{customerName}},

Good news: your account is approved. In the {{companyName}} app you can:

- See your upcoming visits and your service history
- Review and sign estimates
- Pay invoices and manage your membership
- Request a visit whenever you need us

[Open the app]({{link}})

Sign in with your phone number or email. We'll send you a one-time code, no password needed.`,
      },
      es: {
        subject: 'Tu cuenta de {{companyName}} está lista',
        body: `Hola {{customerName}}:

¡Buenas noticias! Tu cuenta fue aprobada. En la app de {{companyName}} puedes:

- Ver tus próximas visitas y tu historial de servicio
- Revisar y firmar presupuestos
- Pagar facturas y manejar tu membresía
- Pedir una visita cuando nos necesites

[Abrir la app]({{link}})

Entra con tu número de teléfono o tu correo. Te enviaremos un código de un solo uso, sin contraseña.`,
      },
    },
    push: {
      en: { subject: 'Your account is ready', body: 'Welcome to {{companyName}}! You can now see your visits, estimates and invoices.' },
      es: {
        subject: 'Tu cuenta está lista',
        body: '¡Te damos la bienvenida a {{companyName}}! Ya puedes ver tus visitas, presupuestos y facturas.',
      },
    },
  },

  // Sent once, when the office does not approve a sign-up: the person asked for the account, so they
  // learn the outcome and how to reach us (the reason is the one the office typed).
  registration_rejected: {
    sms: {
      en: {
        body: `{{companyName}}: Hi {{customerName}}, we couldn't open your account in the app: {{reason}}. Please call us at {{companyPhone}} and we'll sort it out. ${STOP_EN}`,
      },
      es: {
        body: `{{companyName}}: Hola {{customerName}}, no pudimos abrir tu cuenta en la app: {{reason}}. Llámanos al {{companyPhone}} y lo resolvemos. ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: "We couldn't open your account",
        body: `Hi {{customerName}},

We reviewed your sign-up for the {{companyName}} app and couldn't open the account: {{reason}}.

If you are a {{companyName}} customer, call us at {{companyPhone}} and we'll fix it right away.`,
      },
      es: {
        subject: 'No pudimos abrir tu cuenta',
        body: `Hola {{customerName}}:

Revisamos tu registro en la app de {{companyName}} y no pudimos abrir la cuenta: {{reason}}.

Si eres cliente de {{companyName}}, llámanos al {{companyPhone}} y lo resolvemos enseguida.`,
      },
    },
  },

  job_scheduled: {
    sms: {
      en: {
        body: `{{companyName}}: Hi {{customerName}}, your visit {{jobNumber}} is scheduled for {{date}}, {{window}} at {{address}}. Questions? Call {{companyPhone}}. ${STOP_EN}`,
      },
      es: {
        body: `{{companyName}}: Hola {{customerName}}, tu visita {{jobNumber}} quedó agendada para el {{date}}, {{window}}, en {{address}}. ¿Preguntas? Llama al {{companyPhone}}. ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: 'Your visit is scheduled for {{date}}',
        body: `Hi {{customerName}},

Your visit is confirmed. Here are the details:

Date: {{date}}
Arrival window: {{window}}
Where: {{address}}
Service: {{summary}}
Visit number: {{jobNumber}}

Your technician will arrive within the arrival window, and we'll text you when they're on the way.

Need a different time? Call us at {{companyPhone}}.`,
      },
      es: {
        subject: 'Tu visita está agendada para el {{date}}',
        body: `Hola {{customerName}}:

Tu visita está confirmada. Estos son los detalles:

Fecha: {{date}}
Horario de llegada: {{window}}
Dónde: {{address}}
Servicio: {{summary}}
Número de visita: {{jobNumber}}

El técnico llegará dentro del horario de llegada y te avisaremos por mensaje cuando vaya en camino.

¿Necesitas otro horario? Llámanos al {{companyPhone}}.`,
      },
    },
    push: {
      en: { subject: 'Visit scheduled', body: 'Your visit {{jobNumber}} is scheduled for {{date}}, {{window}}.' },
      es: { subject: 'Visita agendada', body: 'Tu visita {{jobNumber}} quedó agendada para el {{date}}, {{window}}.' },
    },
  },

  job_rescheduled: {
    sms: {
      en: {
        body: `{{companyName}}: Hi {{customerName}}, your visit {{jobNumber}} has a new time: {{date}}, {{window}}. Need a different time? Call {{companyPhone}}. ${STOP_EN}`,
      },
      es: {
        body: `{{companyName}}: Hola {{customerName}}, tu visita {{jobNumber}} cambió de horario: {{date}}, {{window}}. ¿Necesitas otro horario? Llama al {{companyPhone}}. ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: 'Your visit has a new time: {{date}}',
        body: `Hi {{customerName}},

We've updated your visit. Here are the new details:

Date: {{date}}
Arrival window: {{window}}
Where: {{address}}
Service: {{summary}}
Visit number: {{jobNumber}}

If this time doesn't work for you, call us at {{companyPhone}} and we'll find a better one.`,
      },
      es: {
        subject: 'Tu visita tiene un nuevo horario: {{date}}',
        body: `Hola {{customerName}}:

Actualizamos tu visita. Estos son los nuevos detalles:

Fecha: {{date}}
Horario de llegada: {{window}}
Dónde: {{address}}
Servicio: {{summary}}
Número de visita: {{jobNumber}}

Si este horario no te funciona, llámanos al {{companyPhone}} y buscamos otro.`,
      },
    },
    push: {
      en: { subject: 'Visit rescheduled', body: 'Your visit {{jobNumber}} is now {{date}}, {{window}}.' },
      es: { subject: 'Visita reprogramada', body: 'Tu visita {{jobNumber}} ahora es el {{date}}, {{window}}.' },
    },
  },

  job_canceled: {
    sms: {
      en: {
        body: `{{companyName}}: Hi {{customerName}}, your visit {{jobNumber}} ({{date}}, {{window}}) has been canceled. To book a new time, call {{companyPhone}}. ${STOP_EN}`,
      },
      es: {
        body: `{{companyName}}: Hola {{customerName}}, tu visita {{jobNumber}} ({{date}}, {{window}}) fue cancelada. Para agendar otra fecha, llama al {{companyPhone}}. ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: 'Your visit {{jobNumber}} was canceled',
        body: `Hi {{customerName}},

Your visit has been canceled.

Date: {{date}}
Arrival window: {{window}}
Where: {{address}}
Service: {{summary}}

Whenever you're ready to book again, call us at {{companyPhone}} or request a visit in the app. We're here to help.`,
      },
      es: {
        subject: 'Tu visita {{jobNumber}} fue cancelada',
        body: `Hola {{customerName}}:

Tu visita fue cancelada.

Fecha: {{date}}
Horario de llegada: {{window}}
Dónde: {{address}}
Servicio: {{summary}}

Cuando quieras agendar de nuevo, llámanos al {{companyPhone}} o pide una visita en la app. Estamos para ayudarte.`,
      },
    },
    push: {
      en: { subject: 'Visit canceled', body: 'Your visit {{jobNumber}} ({{date}}, {{window}}) was canceled.' },
      es: { subject: 'Visita cancelada', body: 'Tu visita {{jobNumber}} ({{date}}, {{window}}) fue cancelada.' },
    },
  },

  visit_reminder: {
    sms: {
      en: {
        body: `{{companyName}}: Reminder: your visit {{jobNumber}} is tomorrow, {{date}}, {{window}}, at {{address}}. Need to change it? Call {{companyPhone}}. ${STOP_EN}`,
      },
      es: {
        body: `{{companyName}}: Recordatorio: tu visita {{jobNumber}} es mañana, {{date}}, {{window}}, en {{address}}. ¿Necesitas cambiarla? Llama al {{companyPhone}}. ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: 'Reminder: your visit is tomorrow, {{date}}',
        body: `Hi {{customerName}},

This is a friendly reminder of your visit tomorrow:

Date: {{date}}
Arrival window: {{window}}
Where: {{address}}
Service: {{summary}}
Technician: {{technicianName}}
Visit number: {{jobNumber}}

To help us work quickly, please make sure we can reach your indoor and outdoor units, and let us know about gate codes or pets.

Need to reschedule? Call us at {{companyPhone}}.`,
      },
      es: {
        subject: 'Recordatorio: tu visita es mañana, {{date}}',
        body: `Hola {{customerName}}:

Te recordamos tu visita de mañana:

Fecha: {{date}}
Horario de llegada: {{window}}
Dónde: {{address}}
Servicio: {{summary}}
Técnico: {{technicianName}}
Número de visita: {{jobNumber}}

Para trabajar más rápido, asegúrate de que podamos llegar a los equipos de adentro y de afuera, y avísanos si hay código de entrada o mascotas.

¿Necesitas cambiarla? Llámanos al {{companyPhone}}.`,
      },
    },
    push: {
      en: { subject: 'Visit tomorrow', body: 'Reminder: your visit is tomorrow, {{date}}, {{window}}.' },
      es: { subject: 'Visita mañana', body: 'Recordatorio: tu visita es mañana, {{date}}, {{window}}.' },
    },
  },

  tech_en_route: {
    sms: {
      en: { body: `{{companyName}}: {{technicianName}} is on the way to {{address}} for your visit {{jobNumber}}. See you soon! ${STOP_EN}` },
      es: {
        body: `{{companyName}}: {{technicianName}} va en camino a {{address}} para tu visita {{jobNumber}}. ¡Nos vemos pronto! ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: '{{technicianName}} is on the way',
        body: `Hi {{customerName}},

{{technicianName}} is on the way to {{address}} for your visit {{jobNumber}}.

Arrival window: {{window}}
Service: {{summary}}

Please make sure someone 18 or older is there and that we can reach your equipment.

Questions? Call us at {{companyPhone}}.`,
      },
      es: {
        subject: '{{technicianName}} va en camino',
        body: `Hola {{customerName}}:

{{technicianName}} va en camino a {{address}} para tu visita {{jobNumber}}.

Horario de llegada: {{window}}
Servicio: {{summary}}

Por favor asegúrate de que haya una persona mayor de 18 años en el lugar y de que podamos llegar a tus equipos.

¿Preguntas? Llámanos al {{companyPhone}}.`,
      },
    },
    push: {
      en: { subject: '{{technicianName}} is on the way', body: 'Heading to {{address}} for your visit {{jobNumber}}.' },
      es: { subject: '{{technicianName}} va en camino', body: 'Va hacia {{address}} para tu visita {{jobNumber}}.' },
    },
  },

  job_completed: {
    sms: {
      en: {
        body: `{{companyName}}: Your visit {{jobNumber}} is complete. Thank you for choosing us! {{billingNote}} ${STOP_EN}`,
      },
      es: {
        body: `{{companyName}}: Terminamos tu visita {{jobNumber}}. ¡Gracias por elegirnos! {{billingNote}} ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: 'Your visit {{jobNumber}} is complete',
        body: `Hi {{customerName}},

{{technicianName}} finished your visit {{jobNumber}}. Thank you for choosing {{companyName}}!

Service: {{summary}}
Work summary: {{workSummary}}

{{billingNote}}

If anything isn't right, call us at {{companyPhone}} and we'll make it right.`,
      },
      es: {
        subject: 'Terminamos tu visita {{jobNumber}}',
        body: `Hola {{customerName}}:

{{technicianName}} terminó tu visita {{jobNumber}}. ¡Gracias por elegir a {{companyName}}!

Servicio: {{summary}}
Trabajo realizado: {{workSummary}}

{{billingNote}}

Si algo no está bien, llámanos al {{companyPhone}} y lo resolvemos.`,
      },
    },
    push: {
      en: { subject: 'Visit complete', body: 'Thanks for choosing {{companyName}}! Tap to see the details of visit {{jobNumber}}.' },
      es: { subject: 'Visita terminada', body: '¡Gracias por elegir a {{companyName}}! Toca para ver los detalles de tu visita {{jobNumber}}.' },
    },
  },

  estimate_sent: {
    sms: {
      en: {
        body: `{{companyName}}: Hi {{customerName}}, your estimate {{estimateNumber}} is ready. Review and approve it here: {{link}} ${STOP_EN}`,
      },
      es: {
        body: `{{companyName}}: Hola {{customerName}}, tu presupuesto {{estimateNumber}} está listo. Revísalo y apruébalo aquí: {{link}} ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: 'Your estimate {{estimateNumber}} from {{companyName}}',
        body: `Hi {{customerName}},

Your estimate is ready for review.

Estimate: {{estimateNumber}}
Description: {{title}}
Amount: {{amount}}
Valid until: {{validUntil}}

If there are several options, choose the one that fits you best and sign right from your phone.

[Review and approve]({{link}})

Questions about the work or the price? Call us at {{companyPhone}}. We're happy to walk you through it.`,
      },
      es: {
        subject: 'Tu presupuesto {{estimateNumber}} de {{companyName}}',
        body: `Hola {{customerName}}:

Tu presupuesto está listo para revisar.

Presupuesto: {{estimateNumber}}
Descripción: {{title}}
Monto: {{amount}}
Válido hasta: {{validUntil}}

Si hay varias opciones, elige la que más te convenga y fírmala desde tu teléfono.

[Revisar y aprobar]({{link}})

¿Preguntas sobre el trabajo o el precio? Llámanos al {{companyPhone}}. Con gusto te lo explicamos.`,
      },
    },
    push: {
      en: { subject: 'New estimate', body: 'Your estimate {{estimateNumber}} is ready. Tap to review it.' },
      es: { subject: 'Nuevo presupuesto', body: 'Tu presupuesto {{estimateNumber}} está listo. Toca para revisarlo.' },
    },
  },

  invoice_sent: {
    sms: {
      en: {
        body: `{{companyName}}: Hi {{customerName}}, your invoice {{invoiceNumber}} for {{amount}} is ready. View and pay securely: {{link}} ${STOP_EN}`,
      },
      es: {
        body: `{{companyName}}: Hola {{customerName}}, tu factura {{invoiceNumber}} por {{amount}} está lista. Mírala y págala de forma segura: {{link}} ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: 'Invoice {{invoiceNumber}} from {{companyName}}',
        body: `Hi {{customerName}},

Here is your invoice. Thank you for your business!

Invoice: {{invoiceNumber}}
Amount due: {{amount}}
Due date: {{dueDate}}

You can pay by card or bank account in a few seconds.

[View and pay]({{link}})

Questions about your invoice? Call us at {{companyPhone}}.`,
      },
      es: {
        subject: 'Factura {{invoiceNumber}} de {{companyName}}',
        body: `Hola {{customerName}}:

Aquí tienes tu factura. ¡Gracias por tu confianza!

Factura: {{invoiceNumber}}
Monto a pagar: {{amount}}
Fecha de vencimiento: {{dueDate}}

Puedes pagar con tarjeta o cuenta bancaria en unos segundos.

[Ver y pagar]({{link}})

¿Preguntas sobre tu factura? Llámanos al {{companyPhone}}.`,
      },
    },
    push: {
      en: { subject: 'Invoice {{invoiceNumber}}', body: 'Your invoice for {{amount}} is ready. Tap to view and pay.' },
      es: { subject: 'Factura {{invoiceNumber}}', body: 'Tu factura por {{amount}} está lista. Toca para verla y pagarla.' },
    },
  },

  payment_receipt: {
    sms: {
      en: { body: `{{companyName}}: Thank you! We received your payment of {{amount}} ({{invoiceNumber}}). Receipt: {{link}} ${STOP_EN}` },
      es: { body: `{{companyName}}: ¡Gracias! Recibimos tu pago de {{amount}} ({{invoiceNumber}}). Recibo: {{link}} ${STOP_ES}` },
    },
    email: {
      en: {
        subject: 'Payment received: {{amount}}',
        body: `Hi {{customerName}},

Thank you! We received your payment.

Amount: {{amount}}
Invoice: {{invoiceNumber}}
Paid with: {{paymentMethod}}
Date: {{paidDate}}

Please keep this email as your receipt.

[View receipt]({{link}})

We appreciate you choosing {{companyName}}.`,
      },
      es: {
        subject: 'Pago recibido: {{amount}}',
        body: `Hola {{customerName}}:

¡Gracias! Recibimos tu pago.

Monto: {{amount}}
Factura: {{invoiceNumber}}
Forma de pago: {{paymentMethod}}
Fecha: {{paidDate}}

Guarda este correo como tu recibo.

[Ver recibo]({{link}})

Gracias por elegir a {{companyName}}.`,
      },
    },
    push: {
      en: { subject: 'Payment received', body: 'Thank you! We received your payment of {{amount}}.' },
      es: { subject: 'Pago recibido', body: '¡Gracias! Recibimos tu pago de {{amount}}.' },
    },
  },

  payment_failed: {
    sms: {
      en: {
        body: `{{companyName}}: We couldn't process your payment of {{amount}} ({{invoiceNumber}}). Please update your payment method: {{link}} or call {{companyPhone}}. ${STOP_EN}`,
      },
      es: {
        body: `{{companyName}}: No pudimos procesar tu pago de {{amount}} ({{invoiceNumber}}). Actualiza tu forma de pago: {{link}} o llama al {{companyPhone}}. ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: "We couldn't process your payment",
        body: `Hi {{customerName}},

We tried to process your payment, but it didn't go through.

Amount: {{amount}}
Invoice: {{invoiceNumber}}
Reason: {{reason}}

This usually happens when a card expires or the bank declines the charge. Please update your payment method or try again.

[Update payment method]({{link}})

Need help? Call us at {{companyPhone}}.`,
      },
      es: {
        subject: 'No pudimos procesar tu pago',
        body: `Hola {{customerName}}:

Intentamos procesar tu pago, pero no se completó.

Monto: {{amount}}
Factura: {{invoiceNumber}}
Motivo: {{reason}}

Esto suele pasar cuando la tarjeta venció o el banco rechazó el cargo. Por favor actualiza tu forma de pago o inténtalo de nuevo.

[Actualizar forma de pago]({{link}})

¿Necesitas ayuda? Llámanos al {{companyPhone}}.`,
      },
    },
    push: {
      en: { subject: "Payment didn't go through", body: "We couldn't process your payment of {{amount}}. Tap to update your payment method." },
      es: { subject: 'Pago no procesado', body: 'No pudimos procesar tu pago de {{amount}}. Toca para actualizar tu forma de pago.' },
    },
  },

  membership_started: {
    sms: {
      en: {
        body: `{{companyName}}: Welcome to {{planName}}, {{customerName}}! Your membership is active. We'll remind you when your maintenance visits are due. ${STOP_EN}`,
      },
      es: {
        body: `{{companyName}}: ¡Ya eres parte de {{planName}}, {{customerName}}! Tu membresía está activa. Te avisaremos cuando te toque el mantenimiento. ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: 'Welcome to {{planName}}',
        body: `Hi {{customerName}},

Welcome to {{planName}}! Your membership is active and your equipment is in good hands.

Plan: {{planName}}
Price: {{amount}}

We'll remind you when each maintenance visit is due, and your member benefits apply automatically on your invoices.

[View your membership]({{link}})

You can manage or cancel your membership anytime in the app. Questions? Call us at {{companyPhone}}.`,
      },
      es: {
        subject: 'Te damos la bienvenida a {{planName}}',
        body: `Hola {{customerName}}:

¡Te damos la bienvenida a {{planName}}! Tu membresía está activa y tus equipos están en buenas manos.

Plan: {{planName}}
Precio: {{amount}}

Te avisaremos cuando toque cada mantenimiento, y los beneficios de miembro se aplican solos en tus facturas.

[Ver tu membresía]({{link}})

Puedes manejar o cancelar tu membresía cuando quieras desde la app. ¿Preguntas? Llámanos al {{companyPhone}}.`,
      },
    },
    push: {
      en: { subject: 'Membership active', body: 'Welcome to {{planName}}! Your member benefits are active.' },
      es: { subject: 'Membresía activa', body: '¡Te damos la bienvenida a {{planName}}! Tus beneficios de miembro ya están activos.' },
    },
  },

  membership_canceled: {
    sms: {
      en: {
        body: `{{companyName}}: Your {{planName}} membership has been canceled. We'd love to have you back anytime. Questions? Call {{companyPhone}}. ${STOP_EN}`,
      },
      es: {
        body: `{{companyName}}: Tu membresía {{planName}} fue cancelada. Puedes volver cuando quieras. ¿Preguntas? Llama al {{companyPhone}}. ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: 'Your {{planName}} membership was canceled',
        body: `Hi {{customerName}},

Your {{planName}} membership has been canceled.

Benefits end: {{endDate}}

Thank you for being a member. If you change your mind, you can join again anytime from the app or by calling {{companyPhone}}.

[View your account]({{link}})`,
      },
      es: {
        subject: 'Tu membresía {{planName}} fue cancelada',
        body: `Hola {{customerName}}:

Tu membresía {{planName}} fue cancelada.

Los beneficios terminan: {{endDate}}

Gracias por haber sido miembro. Si cambias de opinión, puedes volver a unirte cuando quieras desde la app o llamando al {{companyPhone}}.

[Ver tu cuenta]({{link}})`,
      },
    },
    push: {
      en: { subject: 'Membership canceled', body: 'Your {{planName}} membership was canceled.' },
      es: { subject: 'Membresía cancelada', body: 'Tu membresía {{planName}} fue cancelada.' },
    },
  },

  maintenance_due: {
    sms: {
      en: {
        body: `{{companyName}}: Hi {{customerName}}, your {{planName}} maintenance visit is due ({{dueDate}}). Call {{companyPhone}} or request it in the app: {{link}} ${STOP_EN}`,
      },
      es: {
        body: `{{companyName}}: Hola {{customerName}}, ya te toca el mantenimiento de {{planName}} ({{dueDate}}). Llama al {{companyPhone}} o pídelo en la app: {{link}} ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: 'Time for your {{planName}} maintenance',
        body: `Hi {{customerName}},

Your {{planName}} maintenance visit is coming up.

Due: {{dueDate}}

Regular maintenance keeps your system running efficiently, prevents breakdowns in the summer heat and helps your equipment last longer. It's included in your membership.

[Request your visit]({{link}})

Prefer to call? We're at {{companyPhone}}.`,
      },
      es: {
        subject: 'Ya te toca el mantenimiento de {{planName}}',
        body: `Hola {{customerName}}:

Se acerca tu visita de mantenimiento de {{planName}}.

Fecha: {{dueDate}}

El mantenimiento regular mantiene tu equipo funcionando de forma eficiente, evita averías con el calor y ayuda a que dure más. Está incluido en tu membresía.

[Pedir tu visita]({{link}})

¿Prefieres llamar? Estamos en el {{companyPhone}}.`,
      },
    },
    push: {
      en: { subject: 'Maintenance due', body: 'Your {{planName}} maintenance is due. Tap to request your visit.' },
      es: { subject: 'Mantenimiento pendiente', body: 'Ya te toca el mantenimiento de {{planName}}. Toca para pedir tu visita.' },
    },
  },

  staff_invite: {
    sms: {
      en: { body: `{{companyName}}: Hi {{staffName}}, you're invited to the {{companyName}} team app. Set up your account: {{link}} ${STOP_EN}` },
      es: {
        body: `{{companyName}}: Hola {{staffName}}, te invitamos a la app del equipo de {{companyName}}. Crea tu cuenta aquí: {{link}} ${STOP_ES}`,
      },
    },
    email: {
      en: {
        subject: "You're invited to the {{companyName}} team app",
        body: `Hi {{staffName}},

You've been invited to join the {{companyName}} team app.

Role: {{role}}
Invited by: {{inviterName}}
Link valid for: {{expiresText}}

Use the button below to choose your password. For your security, the link works only once.

[Set up my account]({{link}})

If you weren't expecting this invitation, you can ignore this email.`,
      },
      es: {
        subject: 'Te invitamos a la app del equipo de {{companyName}}',
        body: `Hola {{staffName}}:

Te invitaron a unirte a la app del equipo de {{companyName}}.

Puesto: {{role}}
Invitación de: {{inviterName}}
El enlace vence en: {{expiresText}}

Usa el botón para elegir tu contraseña. Por tu seguridad, el enlace funciona una sola vez.

[Crear mi cuenta]({{link}})

Si no esperabas esta invitación, puedes ignorar este correo.`,
      },
    },
  },

  staff_password_reset: {
    sms: {
      en: {
        body: "{{companyName}}: Reset your team app password here: {{link}} The link expires in {{minutes}} minutes. If you didn't ask for this, ignore this message.",
      },
      es: {
        body: '{{companyName}}: Cambia tu contraseña de la app del equipo aquí: {{link}} El enlace vence en {{minutes}} minutos. Si no lo pediste, ignora este mensaje.',
      },
    },
    email: {
      en: {
        subject: 'Reset your {{companyName}} password',
        body: `Hi {{staffName}},

We received a request to reset the password of your {{companyName}} team account.

[Choose a new password]({{link}})

The link expires in {{minutes}} minutes and can be used only once. If you didn't ask for this, you can ignore this email: your password won't change.`,
      },
      es: {
        subject: 'Cambia tu contraseña de {{companyName}}',
        body: `Hola {{staffName}}:

Recibimos una solicitud para cambiar la contraseña de tu cuenta del equipo de {{companyName}}.

[Elegir una nueva contraseña]({{link}})

El enlace vence en {{minutes}} minutos y funciona una sola vez. Si no lo pediste, puedes ignorar este correo: tu contraseña no cambiará.`,
      },
    },
  },
};

/** The built-in text for a message, or null when that channel has no template. */
export function getDefaultTemplate(key: NotificationKey, channel: NotificationChannel, language: Language): TemplateText | null {
  const copy = DEFAULT_TEMPLATES[key][channel]?.[language];
  if (!copy) return null;
  return { subject: copy.subject ?? null, body: copy.body };
}
