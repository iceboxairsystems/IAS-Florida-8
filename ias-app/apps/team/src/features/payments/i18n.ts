import { defineDictionaries, useT } from '@ias/ui';

export const paymentsDictionaries = defineDictionaries({
  en: {
    'payments.common.close': 'Close',
    'payments.common.done': 'Done',
    'payments.common.retry': 'Try again',
    'payments.error.generic': "That didn't work. Check your connection and try again.",

    'payments.collect.cta': 'Collect payment',
    'payments.collect.title': 'Collect payment',
    'payments.collect.balance': 'Balance due',
    'payments.collect.paidSoFar': '{paid} paid of {total}',
    'payments.collect.method': 'Payment method',
    'payments.collect.nothingDue': 'This invoice is paid. Nothing to collect.',

    'payments.method.card': 'Card',
    'payments.method.cash': 'Cash',
    'payments.method.check': 'Check',

    'payments.card.preparing': 'Preparing the card form',
    'payments.card.charge': 'Charge {amount}',
    'payments.card.secure': 'Secure payment by Stripe. The card number never touches our servers.',
    'payments.card.declined': "The payment didn't go through. Try another card.",
    'payments.card.notCompleted': "The payment wasn't completed. Try again.",
    'payments.card.loadFailed': "The card form couldn't load. Check the connection and try again.",
    'payments.card.unavailableTitle': "Card payments aren't set up yet",
    'payments.card.unavailableBody':
      'The office still has to connect Stripe. You can record cash or a check now, or the customer can pay later from their app.',
    'payments.card.useCash': 'Record cash or check',

    'payments.offline.cashAmount': 'Cash received',
    'payments.offline.checkAmount': 'Check amount',
    'payments.offline.checkNumber': 'Check number',
    'payments.offline.checkNumberRequired': 'Enter the check number',
    'payments.offline.note': 'Note',
    'payments.offline.fullBalance': 'Use the full balance ({amount})',
    'payments.offline.partial': 'Partial payment: {left} will still be due',
    'payments.offline.invalid': 'Enter an amount like 125.50',
    'payments.offline.zero': 'Enter an amount greater than $0',
    'payments.offline.overBalance': "That's more than the balance ({balance})",
    'payments.offline.recordCash': 'Record {amount} cash',
    'payments.offline.recordCheck': 'Record {amount} check',

    'payments.success.title': 'Payment received',
    'payments.success.card': 'Card payment approved',
    'payments.success.cash': 'Cash payment recorded',
    'payments.success.check': 'Check payment recorded',
    'payments.success.processing': 'Bank payment submitted: it confirms in a few days',
    'payments.success.receipt': 'Receipt sent to {customer}',
    'payments.success.receiptLater': '{customer} gets the receipt when it clears',

    'payments.invoice.issued': 'Issued {date}',
    'payments.invoice.subtotal': 'Subtotal',
    'payments.invoice.tax': 'Sales tax',
    'payments.invoice.total': 'Total',
    'payments.invoice.paid': 'Paid',
    'payments.invoice.balance': 'Balance due',
    'payments.invoice.paidInFull': 'Paid in full',
    'payments.invoice.paidOn': 'Paid {date}',
  },
  es: {
    'payments.common.close': 'Cerrar',
    'payments.common.done': 'Listo',
    'payments.common.retry': 'Reintentar',
    'payments.error.generic': 'No funcionó. Revisa la conexión e inténtalo de nuevo.',

    'payments.collect.cta': 'Cobrar',
    'payments.collect.title': 'Cobrar',
    'payments.collect.balance': 'Saldo pendiente',
    'payments.collect.paidSoFar': 'Pagado {paid} de {total}',
    'payments.collect.method': 'Forma de pago',
    'payments.collect.nothingDue': 'Esta factura está pagada. No hay nada que cobrar.',

    'payments.method.card': 'Tarjeta',
    'payments.method.cash': 'Efectivo',
    'payments.method.check': 'Cheque',

    'payments.card.preparing': 'Preparando el formulario de tarjeta',
    'payments.card.charge': 'Cobrar {amount}',
    'payments.card.secure':
      'Pago seguro con Stripe. El número de la tarjeta nunca pasa por nuestros servidores.',
    'payments.card.declined': 'El pago no se aprobó. Prueba con otra tarjeta.',
    'payments.card.notCompleted': 'El pago no se completó. Inténtalo de nuevo.',
    'payments.card.loadFailed':
      'No se pudo cargar el formulario de tarjeta. Revisa la conexión e inténtalo de nuevo.',
    'payments.card.unavailableTitle': 'Los pagos con tarjeta aún no están activados',
    'payments.card.unavailableBody':
      'La oficina todavía tiene que conectar Stripe. Puedes registrar efectivo o cheque ahora, o el cliente puede pagar después desde su app.',
    'payments.card.useCash': 'Registrar efectivo o cheque',

    'payments.offline.cashAmount': 'Efectivo recibido',
    'payments.offline.checkAmount': 'Monto del cheque',
    'payments.offline.checkNumber': 'Número de cheque',
    'payments.offline.checkNumberRequired': 'Escribe el número del cheque',
    'payments.offline.note': 'Nota',
    'payments.offline.fullBalance': 'Usar el saldo completo ({amount})',
    'payments.offline.partial': 'Pago parcial: quedarán {left} pendientes',
    'payments.offline.invalid': 'Escribe un monto como 125.50',
    'payments.offline.zero': 'Escribe un monto mayor que $0',
    'payments.offline.overBalance': 'Es más que el saldo ({balance})',
    'payments.offline.recordCash': 'Registrar {amount} en efectivo',
    'payments.offline.recordCheck': 'Registrar cheque de {amount}',

    'payments.success.title': 'Pago recibido',
    'payments.success.card': 'Pago con tarjeta aprobado',
    'payments.success.cash': 'Pago en efectivo registrado',
    'payments.success.check': 'Pago con cheque registrado',
    'payments.success.processing': 'Pago bancario enviado: se confirma en unos días',
    'payments.success.receipt': 'Recibo enviado a {customer}',
    'payments.success.receiptLater': '{customer} recibirá el recibo cuando se confirme',

    'payments.invoice.issued': 'Emitida el {date}',
    'payments.invoice.subtotal': 'Subtotal',
    'payments.invoice.tax': 'Impuesto de venta',
    'payments.invoice.total': 'Total',
    'payments.invoice.paid': 'Pagado',
    'payments.invoice.balance': 'Saldo pendiente',
    'payments.invoice.paidInFull': 'Pagada por completo',
    'payments.invoice.paidOn': 'Pagada el {date}',
  },
});

export type PaymentsKey = keyof typeof paymentsDictionaries.en;
export const usePaymentsT = () => useT<PaymentsKey>();
