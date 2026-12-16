/**
 * Spanish for every message the API can put in an error response
 * (`error.message` and `error.fields`). Applied in one place, app.ts, when the
 * request asks for Spanish (Accept-Language: es); see lib/i18n.ts.
 *
 * Tone: the apps speak "tú", short and kind ("Escribe…", "Elige…",
 * "Inténtalo de nuevo"), with the words the apps already use: trabajo,
 * presupuesto, factura, forma de pago, lista de precios, hallazgo, celular,
 * correo. Product names stay as they are (Deep Freeze, Glacier, Stripe).
 *
 * Adding an error message in a module? Add its Spanish here. The test
 * test/i18n-errors.test.ts scans the source and fails when one is missing.
 */
import { PASSWORD_PROBLEM_MESSAGES, PASSWORD_PROBLEMS } from '@ias/shared';

/** Exact English message → Spanish. Curly and straight apostrophes are treated alike. */
export const MESSAGES_ES: Record<string, string> = {
  // -------------------------------------------------------------------------
  // Generic (app.ts, lib/errors.ts defaults, database constraints)
  // -------------------------------------------------------------------------
  'Not found': 'No lo encontramos',
  'Some fields are not valid': 'Algunos campos no son válidos',
  'The request could not be processed': 'No pudimos procesar la solicitud',
  'Something went wrong on our side. Please try again.': 'Algo salió mal de nuestro lado. Inténtalo de nuevo.',
  'Too many requests. Please wait a moment and try again.': 'Demasiadas solicitudes. Espera un momento e inténtalo de nuevo.',
  'This already exists': 'Esto ya existe',
  'This is still linked to other records': 'Esto todavía está vinculado a otros registros',
  'A value is out of range': 'Hay un valor fuera del rango permitido',
  'This record is locked and cannot be changed': 'Este registro está bloqueado y no se puede cambiar',
  'Please sign in': 'Inicia sesión para continuar',
  'Two-step verification required': 'Completa la verificación en dos pasos para continuar',
  'You do not have access to this': 'No tienes acceso a esto',
  'Item not found': 'No lo encontramos',
  // Private hosted demo gate (plugins/demo-gate.ts)
  'This private demo needs its access code': 'Esta demo privada necesita su código de acceso',

  // Fastify's own client errors (passed through by the error handler)
  'Request body is too large': 'La solicitud es demasiado grande',
  'Unsupported Media Type': 'Tipo de contenido no compatible',
  'Request body size did not match Content-Length': 'La solicitud llegó incompleta. Inténtalo de nuevo.',
  "Body cannot be empty when content-type is set to 'application/json'": 'La solicitud llegó vacía',
  "Body is not valid JSON but content-type is set to 'application/json'": 'La solicitud no tiene un formato válido',

  // -------------------------------------------------------------------------
  // "<What> not found" (notFound('What'))
  // -------------------------------------------------------------------------
  'Account not found': 'No encontramos la cuenta',
  'Address not found': 'No encontramos la dirección',
  'Assignment not found': 'No encontramos esa asignación',
  'Contact not found': 'No encontramos el contacto',
  'Customer not found': 'No encontramos al cliente',
  'Equipment not found': 'No encontramos el equipo',
  'Estimate not found': 'No encontramos el presupuesto',
  'File not found': 'No encontramos el archivo',
  'This link has expired. Open the file again from the app.': 'Este enlace venció. Abre el archivo otra vez desde la app.',
  'Finding not found': 'No encontramos el hallazgo',
  'Invoice not found': 'No encontramos la factura',
  'Job not found': 'No encontramos el trabajo',
  'Line not found': 'No encontramos la línea',
  'Membership not found': 'No encontramos la membresía',
  'Option not found': 'No encontramos la opción',
  'Payment not found': 'No encontramos el pago',
  'Payment method not found': 'No encontramos la forma de pago',
  'Payment method setup not found': 'No encontramos la forma de pago que estabas agregando',
  'Photo not found': 'No encontramos la foto',
  'Price book item not found': 'No encontramos el artículo en la lista de precios',
  'Property not found': 'No encontramos la propiedad',
  'Registration not found': 'No encontramos el registro',
  'Request not found': 'No encontramos la solicitud',
  'Staff member not found': 'No encontramos a ese miembro del equipo',
  'Team member not found': 'No encontramos a ese miembro del equipo',
  'Template not found': 'No encontramos la plantilla',
  'Visit not found': 'No encontramos la visita',

  // -------------------------------------------------------------------------
  // Sign-in, passwords, two-step verification, access
  // -------------------------------------------------------------------------
  'Email or password is incorrect': 'El correo o la contraseña no son correctos',
  'Too many failed attempts. Try again in 15 minutes or reset your password.':
    'Demasiados intentos fallidos. Inténtalo de nuevo en 15 minutos o cambia tu contraseña.',
  'That code is not valid. Check the time on your phone and try the newest code.':
    'Ese código no es válido. Revisa la hora de tu teléfono y prueba con el código más reciente.',
  'That code is not valid': 'Ese código no es válido',
  'That code is not valid or has expired. Request a new code and try again.':
    'Ese código no es válido o ya venció. Pide uno nuevo e inténtalo de nuevo.',
  'That code is not valid or has expired': 'Ese código no es válido o ya venció',
  'Request blocked by CSRF protection': 'Bloqueamos esta solicitud por seguridad. Recarga la página e inténtalo de nuevo.',
  'Enter your phone number or your email': 'Escribe tu celular o tu correo',
  'Enter your password to continue': 'Escribe tu contraseña para continuar',
  'Enter your password': 'Escribe tu contraseña',
  'Enter your current password': 'Escribe tu contraseña actual',
  'Your password is incorrect': 'Tu contraseña no es correcta',
  'Your current password is incorrect': 'Tu contraseña actual no es correcta',
  'Choose a password different from the current one': 'Elige una contraseña diferente a la actual',
  'Choose a different password': 'Elige otra contraseña',
  'Two-step verification is already set up. Enter the code from your app.':
    'La verificación en dos pasos ya está activada. Escribe el código de tu app.',
  'Two-step verification is already set up': 'La verificación en dos pasos ya está activada',
  'Two-step verification is already complete': 'Ya completaste la verificación en dos pasos',
  'Start the two-step verification setup first': 'Primero empieza a configurar la verificación en dos pasos',
  'Set up two-step verification first': 'Primero configura la verificación en dos pasos',
  'Turn on two-step verification first': 'Primero activa la verificación en dos pasos',
  'The setup changed in the meantime. Start again.': 'La configuración cambió mientras tanto. Empieza de nuevo.',
  'This invite link is not valid or has expired. Ask the owner to send a new one.':
    'Este enlace de invitación no es válido o ya venció. Pídele al dueño que te envíe uno nuevo.',
  'This reset link is not valid or has expired. Request a new one.':
    'Este enlace para cambiar la contraseña no es válido o ya venció. Pide uno nuevo.',
  'Your account is waiting for approval from our office': 'Tu cuenta está esperando la aprobación de nuestra oficina',
  'Only people authorized to approve work for this account can do this':
    'Solo las personas autorizadas a aprobar trabajos en esta cuenta pueden hacer esto',
  'Enter the 6-digit code': 'Escribe el código de 6 dígitos',
  'Enter one of your recovery codes': 'Escribe uno de tus códigos de recuperación',
  'Enter the 6-digit code or a recovery code': 'Escribe el código de 6 dígitos o un código de recuperación',
  'This link is not valid': 'Este enlace no es válido',
  'Enter your name': 'Escribe tu nombre',

  // -------------------------------------------------------------------------
  // Team
  // -------------------------------------------------------------------------
  'A team member with this email already exists': 'Ya hay un miembro del equipo con este correo',
  "You can't change your own role": 'No puedes cambiar tu propio rol',
  "You can't deactivate your own account": 'No puedes desactivar tu propia cuenta',
  'There must always be at least one active owner': 'Siempre debe haber al menos un dueño activo',
  'To replace your own authenticator, set it up again from your profile, or ask another owner':
    'Para cambiar tu propia app autenticadora, configúrala de nuevo desde tu perfil o pídeselo a otro dueño',
  'This team member is deactivated. Reactivate them first.': 'Este miembro del equipo está desactivado. Reactívalo primero.',
  'This person already chose a password. They can use "Forgot password" instead.':
    'Esta persona ya eligió una contraseña. Puede usar "¿Olvidaste tu contraseña?".',
  'Use a color like #0EA5E9': 'Usa un color como #0EA5E9',

  // -------------------------------------------------------------------------
  // Customers, addresses, equipment, registrations, import
  // -------------------------------------------------------------------------
  'This field is required': 'Este campo es obligatorio',
  'Enter a name': 'Escribe un nombre',
  'Enter the company name': 'Escribe el nombre de la empresa',
  "Enter the customer's name": 'Escribe el nombre del cliente',
  'Enter a valid US phone number': 'Escribe un teléfono válido de EE. UU.',
  'Enter a valid email address': 'Escribe un correo válido',
  'Enter a valid email': 'Escribe un correo válido',
  'Enter a phone or an email': 'Escribe un teléfono o un correo',
  'Enter a 5-digit ZIP code': 'Escribe un código postal de 5 dígitos',
  'Use the 2-letter state code': 'Usa el código de 2 letras del estado (por ejemplo, FL)',
  'A phone number is needed for text messages': 'Se necesita un número de celular para los mensajes de texto',
  'Add a phone number to receive text messages': 'Agrega un número de celular para recibir mensajes de texto',
  'Choose an existing customer or create a new one': 'Elige un cliente existente o crea uno nuevo',
  'A contact can only be linked to an existing customer': 'Un contacto solo se puede vincular a un cliente existente',
  'Nothing to update': 'No hay nada que actualizar',
  'Nothing to change': 'No hay nada que cambiar',
  'This customer is archived': 'Este cliente está archivado',
  'This customer has jobs, estimates, invoices or a membership, so it cannot be deleted. Archive it instead.':
    'Este cliente tiene trabajos, presupuestos, facturas o una membresía, así que no se puede borrar. Archívalo en su lugar.',
  'This account is not linked to a customer yet. Approve the registration first.':
    'Esta cuenta todavía no está vinculada a un cliente. Primero aprueba el registro.',
  'This registration was already handled': 'Este registro ya se atendió',
  'This page link has expired. Please reload the list.': 'Este enlace de página venció. Recarga la lista.',
  'This address is archived': 'Esta dirección está archivada',
  'This address is archived. Restore it before adding equipment.':
    'Esta dirección está archivada. Restáurala antes de agregar equipos.',
  'Tonnage must be at least 0.5': 'El tonelaje debe ser de al menos 0.5',
  'Tonnage must be at most 9,999.99': 'El tonelaje debe ser como máximo 9,999.99',
  'SEER must be at least 8': 'El SEER debe ser de al menos 8',
  'SEER must be at most 45': 'El SEER debe ser como máximo 45',
  'Use at most 2 decimals': 'Usa como máximo 2 decimales',
  'Use at most 1 decimal': 'Usa como máximo 1 decimal',
  'Use a whole number of floors': 'Usa un número entero de pisos',
  'At least 1 floor': 'Al menos 1 piso',
  'At most 60 floors': 'Máximo 60 pisos',
  'Install date is too far in the past': 'La fecha de instalación es demasiado antigua',
  'Install date cannot be in the future': 'La fecha de instalación no puede ser en el futuro',
  'Warranty cannot end before the install date': 'La garantía no puede terminar antes de la fecha de instalación',
  'The file is empty': 'El archivo está vacío',
  'The file is too large (10 MB max)': 'El archivo es demasiado grande (máximo 10 MB)',
  'The file is too large (max 900 KB)': 'El archivo es demasiado grande (máximo 900 KB)',
  'The file has no header row': 'El archivo no tiene fila de encabezados',
  'No name column found. The file needs a "First Name"/"Last Name", "Name" or "Company" column.':
    'No encontramos una columna de nombre. El archivo necesita una columna "First Name"/"Last Name", "Name" o "Company".',
  'The file has no customers': 'El archivo no tiene clientes',
  'A quoted field is not closed': 'Hay un campo con comillas que no se cierran',

  // -------------------------------------------------------------------------
  // Jobs, schedule, field work, photos
  // -------------------------------------------------------------------------
  'This job is not scheduled yet': 'Este trabajo todavía no está agendado',
  'This job has not started yet': 'Este trabajo todavía no ha empezado',
  'The technician is already on the way': 'El técnico ya va en camino',
  'This job is already in progress': 'Este trabajo ya está en curso',
  'This job is already completed': 'Este trabajo ya está terminado',
  'This job was canceled': 'Este trabajo se canceló',
  'This job is completed. Ask the office to make changes': 'Este trabajo está terminado. Pídele a la oficina que haga los cambios',
  'This job is closed. Only internal notes can be changed': 'Este trabajo está cerrado. Solo se pueden cambiar las notas internas',
  'This job is in progress. Complete it instead of canceling': 'Este trabajo está en curso. Termínalo en lugar de cancelarlo',
  'This job is already paused': 'Este trabajo ya está en pausa',
  'This job is not paused': 'Este trabajo no está en pausa',
  'This job belongs to another customer': 'Este trabajo es de otro cliente',
  'Start the job before pausing it': 'Empieza el trabajo antes de pausarlo',
  'Start the job before completing it': 'Empieza el trabajo antes de terminarlo',
  'Assign a technician before marking the job on the way': 'Asigna un técnico antes de marcar el trabajo en camino',
  'The address can only be changed before the technician is on the way':
    'La dirección solo se puede cambiar antes de que el técnico salga para allá',
  "Technicians can't be changed on a closed job": 'No se pueden cambiar los técnicos de un trabajo cerrado',
  'This technician is already on the job': 'Este técnico ya está asignado a este trabajo',
  'Choose active team members': 'Elige miembros activos del equipo',
  'One of the technicians is not an active team member': 'Uno de los técnicos no está activo en el equipo',
  "Choose one of this customer's addresses": 'Elige una de las direcciones de este cliente',
  'This address does not belong to the customer': 'Esta dirección no es de este cliente',
  "This address isn't one of the customer's": 'Esta dirección no es de este cliente',
  "Choose one of this customer's memberships": 'Elige una de las membresías de este cliente',
  'This membership does not belong to the customer': 'Esta membresía no es de este cliente',
  'This customer is archived. Restore it before booking a visit':
    'Este cliente está archivado. Restáuralo antes de agendar una visita',
  'This visit request belongs to another customer': 'Esta solicitud de visita es de otro cliente',
  'This visit request was already handled': 'Esta solicitud de visita ya se atendió',
  'This time overlaps another job for a technician': 'Este horario choca con otro trabajo de un técnico',
  'This time overlaps other jobs for the technicians': 'Este horario choca con otros trabajos de los técnicos',
  'Invalid page cursor': 'Esta página ya no es válida. Recarga la lista.',
  'Invalid cursor': 'Esta página ya no es válida. Recarga la lista.',
  "This equipment is not at the job's address": 'Este equipo no está en la dirección del trabajo',
  'This equipment is at a different address': 'Este equipo está en otra dirección',
  'This finding is not on this job': 'Este hallazgo no es de este trabajo',
  'Only the office can replace a QR code': 'Solo la oficina puede reemplazar un código QR',
  'Only the office or the person who took this photo can delete it':
    'Solo la oficina o quien tomó esta foto puede borrarla',
  'Too many form fields': 'El formulario tiene demasiados campos',
  'Send the photos as a multipart form': 'Envía las fotos como formulario (multipart)',
  'Only photos can be uploaded (JPEG, PNG, WebP or HEIC)': 'Solo puedes subir fotos (JPEG, PNG, WebP o HEIC)',
  'Only photos can be uploaded': 'Solo puedes subir fotos',
  'Choose at least one photo': 'Elige al menos una foto',
  'The file is not a supported photo': 'El archivo no es una foto compatible',
  'This file type is not supported. Use a JPEG, PNG, WebP or HEIC photo':
    'Este tipo de archivo no es compatible. Usa una foto JPEG, PNG, WebP o HEIC',
  'The photo could not be read. It may be damaged': 'No pudimos leer la foto. Puede estar dañada',
  'Add a short summary': 'Agrega un resumen corto',
  'Say why the job is canceled': 'Explica por qué se cancela el trabajo',
  'Describe the work done': 'Describe el trabajo realizado',
  'Each technician can only be listed once': 'Cada técnico solo puede aparecer una vez',
  'The window must end after it starts': 'La ventana de llegada debe terminar después de empezar',
  '"to" must be after "from"': 'La fecha final debe ser después de la inicial',
  'Too many readings (40 at most)': 'Demasiadas mediciones (máximo 40)',

  // -------------------------------------------------------------------------
  // Estimates and signatures
  // -------------------------------------------------------------------------
  'This estimate is signed and sealed. It cannot be changed.': 'Este presupuesto está firmado y sellado. No se puede cambiar.',
  'Only draft estimates can be changed. Duplicate it to make a new version.':
    'Solo se pueden cambiar presupuestos en borrador. Duplícalo para hacer una nueva versión.',
  'Choose one of your jobs': 'Elige uno de tus trabajos',
  "Choose one of this customer's jobs": 'Elige uno de los trabajos de este cliente',
  'Choose a customer': 'Elige un cliente',
  'Ask the office to link the estimate to a job': 'Pídele a la oficina que vincule el presupuesto a un trabajo',
  'This estimate already belongs to a job': 'Este presupuesto ya está vinculado a un trabajo',
  'This estimate is void': 'Este presupuesto está anulado',
  'This estimate is already void': 'Este presupuesto ya está anulado',
  'This estimate is already signed': 'Este presupuesto ya está firmado',
  'This estimate has expired': 'Este presupuesto venció',
  'This estimate expired. Duplicate it to send a new one.': 'Este presupuesto venció. Duplícalo para enviar uno nuevo.',
  'This estimate has expired. Ask us for an updated one.': 'Este presupuesto venció. Pídenos uno actualizado.',
  'A signed estimate cannot be voided': 'Un presupuesto firmado no se puede anular',
  'An estimate needs at least one option': 'Un presupuesto necesita al menos una opción',
  'This option has no items': 'Esta opción está vacía',
  'Choose one of the options on this estimate': 'Elige una de las opciones de este presupuesto',
  'Send the estimate before signing it': 'Envía el presupuesto antes de firmarlo',
  'This price book item is no longer active': 'Este artículo de la lista de precios ya no está activo',
  'The diagnostic fee is added to the invoice automatically when it applies':
    'El cargo de diagnóstico se agrega a la factura automáticamente cuando aplica',
  "Memberships are started from the customer's Memberships section, not on an estimate":
    'Las membresías se activan desde la sección Membresías del cliente, no en un presupuesto',
  'The signature must be a PNG image': 'La firma debe ser una imagen PNG',
  'The signature image is damaged': 'La imagen de la firma está dañada',
  'The signature image is too large': 'La imagen de la firma es demasiado grande',
  'The signature image is too large (max 500 KB)': 'La imagen de la firma es demasiado grande (máximo 500 KB)',
  'The signature image has an invalid size': 'La imagen de la firma tiene un tamaño no válido',
  'Enter the name of the person signing': 'Escribe el nombre de la persona que firma',
  'Quantity must be greater than 0': 'La cantidad debe ser mayor que 0',
  'Use at most two decimals': 'Usa como máximo dos decimales',
  'Enter a title': 'Escribe un título',
  'Choose a job, or a customer and a property': 'Elige un trabajo, o un cliente y una propiedad',
  'Enter a description': 'Escribe una descripción',
  'Enter a price': 'Escribe un precio',
  'Choose a kind': 'Elige un tipo',

  // -------------------------------------------------------------------------
  // Invoices and price book
  // -------------------------------------------------------------------------
  'Complete the job before invoicing it': 'Termina el trabajo antes de facturarlo',
  'Only draft invoices can be repriced. Void it and create it again from the job.':
    'Solo se pueden recalcular facturas en borrador. Anúlala y créala de nuevo desde el trabajo.',
  'This invoice is not linked to a job': 'Esta factura no está vinculada a un trabajo',
  'The job of this invoice no longer exists': 'El trabajo de esta factura ya no existe',
  'This invoice was already issued': 'Esta factura ya se emitió',
  'This invoice is already void': 'Esta factura ya está anulada',
  'This invoice has payments. Refund them before voiding it.': 'Esta factura tiene pagos. Reembólsalos antes de anularla.',
  'Issue the invoice before sending it': 'Emite la factura antes de enviarla',
  'A void invoice cannot be sent': 'Una factura anulada no se puede enviar',
  'Explain the reason': 'Explica el motivo',
  'Explain why the fee is waived': 'Explica por qué no se cobra el cargo',
  'Enter a code': 'Escribe un código',
  'Use letters, numbers and . _ - / # only': 'Usa solo letras, números y . _ - / #',

  // -------------------------------------------------------------------------
  // Payments and payment methods (Stripe)
  // -------------------------------------------------------------------------
  'This invoice is already paid': 'Esta factura ya está pagada',
  'This invoice was voided': 'Esta factura se anuló',
  'This invoice has not been issued yet': 'Esta factura todavía no se ha emitido',
  'A payment for this invoice is already being processed': 'Ya hay un pago en proceso para esta factura',
  'There is no balance left to pay': 'No queda saldo por pagar',
  'This payment method cannot be used here': 'Esta forma de pago no se puede usar aquí',
  'This payment was already refunded': 'Este pago ya se reembolsó',
  'Only completed payments can be refunded': 'Solo se pueden reembolsar pagos completados',
  'This payment has no Stripe record. Refund it from the Stripe dashboard.':
    'Este pago no tiene registro en Stripe. Reembólsalo desde el panel de Stripe.',
  'This payment just changed. Please reload and try again.': 'Este pago acaba de cambiar. Recarga e inténtalo de nuevo.',
  'Your bank is confirming the account. We will add it as soon as it is verified.':
    'Tu banco está confirmando la cuenta. La agregaremos en cuanto se verifique.',
  'Please finish verifying your bank account to add it.': 'Termina de verificar tu cuenta bancaria para agregarla.',
  'The payment method was not saved. Please try again.': 'No se guardó la forma de pago. Inténtalo de nuevo.',
  'This type of payment method is not accepted': 'No aceptamos este tipo de forma de pago',
  'This payment method pays your Deep Freeze membership. Choose another one for the membership first.':
    'Con esta forma de pago se paga tu membresía Deep Freeze. Primero elige otra para la membresía.',
  'Online payments are not available right now. Please try again later or contact our office.':
    'Los pagos en línea no están disponibles en este momento. Inténtalo más tarde o comunícate con nuestra oficina.',
  'Our payment provider is not responding. Please try again in a moment.':
    'Nuestro procesador de pagos no responde. Inténtalo de nuevo en un momento.',
  'The payment could not be processed': 'No pudimos procesar el pago',
  'The refund could not be processed': 'No pudimos procesar el reembolso',
  'We could not start adding your payment method': 'No pudimos empezar a agregar tu forma de pago',
  'We could not update the payment method. Please try again.': 'No pudimos actualizar la forma de pago. Inténtalo de nuevo.',
  'We could not start your membership. Please try again.': 'No pudimos activar tu membresía. Inténtalo de nuevo.',
  'We could not cancel the membership. Please try again.': 'No pudimos cancelar la membresía. Inténtalo de nuevo.',
  'Enter an amount': 'Escribe un monto',
  'Invalid setup id': 'No pudimos identificar la forma de pago que estabas agregando',
  'Please accept the autopay authorization': 'Acepta la autorización de cobro automático',

  // Common Stripe card errors (Stripe writes these; paymentFailed passes them through)
  'Your card was declined.': 'Tu tarjeta fue rechazada.',
  'Your card has insufficient funds.': 'Tu tarjeta no tiene fondos suficientes.',
  'Your card has expired.': 'Tu tarjeta está vencida.',
  "Your card's security code is incorrect.": 'El código de seguridad de tu tarjeta no es correcto.',
  "Your card's security code is invalid.": 'El código de seguridad de tu tarjeta no es válido.',
  'Your card number is incorrect.': 'El número de tu tarjeta no es correcto.',
  'Your card number is invalid.': 'El número de tu tarjeta no es válido.',
  "Your card's expiration month is invalid.": 'El mes de vencimiento de tu tarjeta no es válido.',
  "Your card's expiration year is invalid.": 'El año de vencimiento de tu tarjeta no es válido.',
  'Your card does not support this type of purchase.': 'Tu tarjeta no permite este tipo de compra.',
  'An error occurred while processing your card. Try again in a little bit.':
    'Hubo un error al procesar tu tarjeta. Inténtalo de nuevo en un rato.',

  // -------------------------------------------------------------------------
  // Memberships (Deep Freeze for homes, Glacier for businesses)
  // -------------------------------------------------------------------------
  'Deep Freeze is our plan for homes. Please contact our office about Glacier for businesses.':
    'Deep Freeze es nuestro plan para hogares. Para negocios, pregúntale a nuestra oficina por Glacier.',
  'This home already has a Deep Freeze membership': 'Esta casa ya tiene una membresía Deep Freeze',
  'Glacier is the commercial plan. Use Deep Freeze for homes.': 'Glacier es el plan comercial. Para hogares usa Deep Freeze.',
  'The first visit cannot be before the start date': 'La primera visita no puede ser antes de la fecha de inicio',
  'Must be on or after the start date': 'Debe ser el mismo día de inicio o después',
  'Deep Freeze price and schedule follow the plan. Cancel and sign up again to change them.':
    'El precio y las visitas de Deep Freeze siguen el plan. Para cambiarlos, cancela e inscríbete de nuevo.',
  'This membership has ended': 'Esta membresía ya terminó',
  'This membership is already canceled': 'Esta membresía ya está cancelada',
  'This membership is billed by invoice': 'Esta membresía se cobra por factura',
  'Commercial agreements are changed through our office. Please call us and we will help you.':
    'Los contratos comerciales se cambian con nuestra oficina. Llámanos y te ayudamos.',
  'Choose 1, 2, 3, 4, 6 or 12 visits a year': 'Elige 1, 2, 3, 4, 6 o 12 visitas al año',
  'Please accept the membership agreement': 'Acepta el contrato de la membresía',
  'The customer must accept the membership agreement': 'El cliente debe aceptar el contrato de la membresía',

  // -------------------------------------------------------------------------
  // Service requests (customer app)
  // -------------------------------------------------------------------------
  'This request was already handled': 'Esta solicitud ya se atendió',
  'You have sent many requests today. Please call our office or try again tomorrow.':
    'Ya enviaste muchas solicitudes hoy. Llama a nuestra oficina o inténtalo de nuevo mañana.',
  'This request is already being handled by our office and can no longer be canceled':
    'Nuestra oficina ya está atendiendo esta solicitud, así que ya no se puede cancelar',

  // -------------------------------------------------------------------------
  // Notifications, templates and push devices
  // -------------------------------------------------------------------------
  'This device is registered to another app': 'Este dispositivo está registrado en otra app',
  'Add your mobile number to your profile first': 'Primero agrega tu celular a tu perfil',
  'Push tests go to your own registered phones': 'Las pruebas de notificaciones push van a tus propios teléfonos registrados',
  'Leave empty for push': 'Déjalo vacío para push',
  'Turn on notifications in the team app on your phone first':
    'Primero activa las notificaciones de la app del equipo en tu teléfono',
  'Write the message': 'Escribe el mensaje',
  'Invalid variable name': 'El nombre de la variable no es válido',
  'Too many variables': 'Demasiadas variables',
  'Invalid device token': 'No pudimos registrar este dispositivo',
  // Template checks (modules/notifications/templates/validate.ts has the same Spanish)
  'Placeholders look like {{customerName}}: two braces, no spaces inside the name.':
    'Las variables se escriben así: {{customerName}}, con dos llaves y sin espacios en el nombre.',
  'Text messages have no subject.': 'Los mensajes de texto no llevan asunto.',
  'Write a subject.': 'Escribe el asunto.',
  'Write a title.': 'Escribe el título.',
  'Keep it on one line.': 'Escríbelo en una sola línea.',
  'Text messages must tell people how to opt out, e.g. "Reply STOP to opt out."':
    'Los mensajes de texto deben decir cómo darse de baja, por ejemplo "Responde STOP para no recibir mensajes."',
  'Text messages must say who is writing: include {{companyName}} or "IAS Florida".':
    'Los mensajes de texto deben decir quién escribe: incluye {{companyName}} o "IAS Florida".',

  // -------------------------------------------------------------------------
  // Reports and settings
  // -------------------------------------------------------------------------
  'The start date must be before the end date': 'La fecha de inicio debe ser antes de la fecha final',
  'Use 24-hour time, e.g. 08:00': 'Usa el formato de 24 horas, por ejemplo 08:00',
  'Use whole cents': 'Usa centavos enteros',
  'Cannot be negative': 'No puede ser negativo',
  'Unknown time zone': 'Zona horaria desconocida',
  'Use a real date, YYYY-MM-DD': 'Usa una fecha real, AAAA-MM-DD',
  'At most 100 holidays': 'Máximo 100 días feriados',
  'Each holiday only once': 'Cada día feriado solo una vez',
  'At least 30 minutes': 'Al menos 30 minutos',
  'At most 12 hours': 'Máximo 12 horas',
  'Use steps of 15 minutes': 'Usa pasos de 15 minutos',
  'Closing time must be after opening time': 'La hora de cierre debe ser después de la de apertura',
  'Emergency dispatch must end after it starts': 'El horario de emergencias debe terminar después de empezar',
  'Backups are not set up yet. See docs/OPERATIONS.md.':
    'Las copias de seguridad todavía no están configuradas. Consulta docs/OPERATIONS.md.',

  // -------------------------------------------------------------------------
  // Zod's default messages without dynamic parts (the rest are patterns below)
  // -------------------------------------------------------------------------
  'Invalid input': 'Este valor no es válido',
  'Invalid input: more than one option matched': 'Este valor no es válido',
  'Invalid email address': 'Escribe un correo válido',
  'Invalid URL': 'Escribe un enlace válido',
  'Invalid UUID': 'El identificador no es válido',
  'Invalid UUIDv4': 'El identificador no es válido',
  'Invalid GUID': 'El identificador no es válido',
  'Invalid ISO datetime': 'La fecha y hora no son válidas',
  'Invalid ISO date': 'La fecha no es válida',
  'Invalid ISO time': 'La hora no es válida',
  'Invalid ISO duration': 'La duración no es válida',
  'Invalid E.164 number': 'El número de teléfono no es válido',
  'Invalid emoji': 'El formato no es válido',
  'Invalid base64-encoded string': 'El formato no es válido',
  'Invalid base64url-encoded string': 'El formato no es válido',
  'Invalid JSON string': 'El formato no es válido',
  'Invalid JWT': 'El formato no es válido',

  // -------------------------------------------------------------------------
  // Wave 3 fixes (idempotency, field rules, memberships, invoices, estimates)
  // -------------------------------------------------------------------------
  'Idempotency-Key must be 1 to 128 printable characters': 'Idempotency-Key debe tener entre 1 y 128 caracteres imprimibles',
  'A request with this Idempotency-Key is still being processed. Please wait a moment.':
    'Una solicitud con este Idempotency-Key todavía se está procesando. Espera un momento.',
  'This Idempotency-Key was already used for a different request': 'Este Idempotency-Key ya se usó para otra solicitud',
  'Choose an invoice to see its payments': 'Elige una factura para ver sus pagos',
  'Price the quote-on-site items before sending the estimate': 'Ponle precio a los artículos "cotizar en sitio" antes de enviar el presupuesto',
  'Price the quote-on-site items before the customer signs': 'Ponle precio a los artículos "cotizar en sitio" antes de que el cliente firme',
  'This visit was already invoiced. Ask our office to add this work to a new visit.':
    'Esta visita ya se facturó. Pide a nuestra oficina que agregue este trabajo a una nueva visita.',
  'This invoice has nothing to bill. Void the draft instead.': 'Esta factura no tiene nada que cobrar. Anula el borrador.',
  'This invoice is paid in full. There is nothing to send.': 'Esta factura está pagada por completo. No hay nada que enviar.',
  'Only a canceled job can be reopened': 'Solo se puede reabrir un trabajo cancelado',
  'This job already has an invoice. Void the invoice before reopening the job.':
    'Este trabajo ya tiene una factura. Anula la factura antes de reabrir el trabajo.',
  'This visit is booked for another day. You can start it on the day of the visit.':
    'Esta visita está agendada para otro día. Podrás iniciarla el día de la visita.',
  'Assign a technician before starting the job': 'Asigna un técnico antes de iniciar el trabajo',
  'Only the owner can change the price or billing of an agreement': 'Solo el dueño puede cambiar el precio o la facturación de un contrato',
  'Enter the check number': 'Escribe el número del cheque',
};

// Password policy messages: @ias/shared already has them in both languages.
for (const problem of PASSWORD_PROBLEMS) {
  const message = PASSWORD_PROBLEM_MESSAGES[problem];
  MESSAGES_ES[message.en] = message.es;
}

/** Values captured from a message with dynamic parts, by placeholder name. */
export type MessageVars = Record<string, string>;

/**
 * A message with dynamic parts. `en` is the English shape with {placeholders}
 * (each matches any text unless `match` gives a regex for it; use
 * non-capturing groups there). `es` is the Spanish with the same placeholders,
 * or a function for wording that depends on the values. `t` translates a
 * nested message (falls back to the text as given).
 */
export interface DynamicMessage {
  en: string;
  es: string | ((vars: MessageVars, t: (message: string) => string) => string);
  match?: Record<string, string>;
}

const NUMBER = '-?\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?';

const ESTIMATE_STATUS_ES: Record<string, string> = {
  draft: 'en borrador',
  sent: 'enviado',
  viewed: 'visto',
  approved: 'aprobado',
  declined: 'rechazado',
  expired: 'vencido',
  void: 'anulado',
};
const estimateStatus = (status: string | undefined) => ESTIMATE_STATUS_ES[status ?? ''] ?? status ?? '';

const WEEKDAYS_ES: Record<string, string> = {
  Monday: 'lunes',
  Tuesday: 'martes',
  Wednesday: 'miércoles',
  Thursday: 'jueves',
  Friday: 'viernes',
  Saturday: 'sábado',
  Sunday: 'domingo',
};
const MONTHS_ES: Record<string, string> = {
  January: 'enero',
  February: 'febrero',
  March: 'marzo',
  April: 'abril',
  May: 'mayo',
  June: 'junio',
  July: 'julio',
  August: 'agosto',
  September: 'septiembre',
  October: 'octubre',
  November: 'noviembre',
  December: 'diciembre',
};

const plural = (n: string | undefined, one: string, many: string) => (n === '1' ? one : many);
const NUMERIC_TYPES = new Set(['number', 'int', 'bigint', 'nan']);
const COLLECTIONS = new Set(['array', 'set', 'map']);

/** Ordered: the first pattern that matches wins, so specific shapes go first. */
export const DYNAMIC_MESSAGES_ES: DynamicMessage[] = [
  // --- API modules -----------------------------------------------------------
  {
    en: 'Too many failed attempts. Try again in {minutes} minutes or reset your password.',
    match: { minutes: '\\d+' },
    es: 'Demasiados intentos fallidos. Inténtalo de nuevo en {minutes} minutos o cambia tu contraseña.',
  },
  { en: 'Upload up to {count} photos at a time', es: 'Sube hasta {count} fotos a la vez' },
  { en: 'Each photo must be {size} MB or smaller', es: 'Cada foto debe pesar {size} MB o menos' },
  {
    en: '{name} already has {job} ({summary}) on {date}, {window}',
    match: { job: '[A-Z]+-\\d+', summary: '.*', date: '[A-Z][a-z]+, [A-Z][a-z]+ \\d{1,2}' },
    es: (v) => {
      const [weekday = '', monthDay = ''] = (v.date ?? '').split(', ');
      const [month = '', day = ''] = monthDay.split(' ');
      const date = `${WEEKDAYS_ES[weekday] ?? weekday} ${day} de ${MONTHS_ES[month] ?? month}`;
      return `${v.name} ya tiene ${v.job} (${v.summary}) el ${date}, ${v.window}`;
    },
  },
  { en: 'Another item already uses the code {code}', es: 'Otro artículo ya usa el código {code}' },
  {
    en: 'The sealed copy of estimate E-{number} does not match its seal. Contact the owner.',
    es: 'La copia sellada del presupuesto E-{number} no coincide con su sello. Avísale al dueño.',
  },
  {
    en: "A {status} estimate can't be sent. Duplicate it to send a new one.",
    match: { status: '\\w+' },
    es: (v) => `Un presupuesto ${estimateStatus(v.status)} no se puede enviar. Duplícalo para enviar uno nuevo.`,
  },
  {
    en: "A {status} estimate can't be declined",
    match: { status: '\\w+' },
    es: (v) => `Un presupuesto ${estimateStatus(v.status)} no se puede rechazar`,
  },
  {
    en: "A {status} estimate can't be signed",
    match: { status: '\\w+' },
    es: (v) => `Un presupuesto ${estimateStatus(v.status)} no se puede firmar`,
  },
  { en: 'Add at least one item to "{name}" before sending', es: 'Agrega al menos una línea a "{name}" antes de enviarlo' },
  {
    en: 'List every {what} exactly once',
    match: { what: '\\w+' },
    es: (v) => (v.what === 'option' ? 'Incluye cada opción una sola vez' : 'Incluye cada línea una sola vez'),
  },
  { en: 'The balance due is {amount}', es: 'El saldo pendiente es {amount}' },
  { en: 'You can refund up to {amount}', es: 'Puedes reembolsar hasta {amount}' },
  {
    en: 'The file could not be read (line {line}): {detail}',
    match: { line: '\\d+' },
    es: (v, t) => `No pudimos leer el archivo (línea ${v.line}): ${t(v.detail ?? '')}`,
  },
  { en: 'The file has more than {count} rows', es: 'El archivo tiene más de {count} filas' },
  {
    en: 'Unexpected character after a closing quote on line {line}',
    es: 'Hay un carácter de más después de unas comillas de cierre en la línea {line}',
  },
  {
    en: 'A quoted value that starts on line {line} is never closed',
    es: 'Las comillas que se abren en la línea {line} nunca se cierran',
  },

  // Template checks (same Spanish as modules/notifications/templates/validate.ts)
  {
    en: 'Unknown placeholder {names}. Use only the variables listed for this message.',
    es: 'Variable desconocida {names}. Usa solo las variables de este mensaje.',
  },
  { en: "Keep {names}: this message doesn't work without it.", es: 'Mantén {names}: el mensaje no funciona sin eso.' },
  {
    en: 'Too long for 2 text messages ({info}). Shorten it; emoji and some symbols lower the limit to 134 characters.',
    es: 'Demasiado largo para 2 mensajes de texto ({info}). Acórtalo; los emoji y algunos símbolos bajan el límite a 134 caracteres.',
  },

  // --- Shared zod schemas (packages/shared/src/api) --------------------------
  { en: 'Enter the {length}-digit code', match: { length: '\\d+' }, es: 'Escribe el código de {length} dígitos' },
  { en: 'Use at most {max} characters.', match: { max: '\\d+' }, es: 'Usa como máximo {max} caracteres.' },
  { en: 'Use at most {max} characters', match: { max: '\\d+' }, es: 'Usa como máximo {max} caracteres' },
  { en: "A window can't be longer than {hours} hours", es: 'La ventana de llegada no puede durar más de {hours} horas' },
  { en: 'Show at most {days} days at a time', es: 'Muestra como máximo {days} días a la vez' },
  { en: 'At most ${amount}', es: 'Máximo ${amount}' },
  { en: 'Unknown kind: {kind}', es: 'Tipo desconocido: {kind}' },
  { en: 'Unknown status "{status}"', es: 'Estado desconocido: "{status}"' },

  // --- Zod's default messages (zod/v4/locales/en), by issue code -----------
  // invalid_type
  {
    en: 'Invalid input: expected {expected}, received {received}',
    match: { expected: '\\w+', received: '\\w+' },
    es: (v) => {
      if (v.received === 'undefined' || v.received === 'null') return 'Este campo es obligatorio';
      if (NUMERIC_TYPES.has(v.expected ?? '')) return 'Escribe un número válido';
      return 'Este valor no es válido';
    },
  },
  // invalid_value
  { en: 'Invalid input: expected {value}', es: 'Este valor no es válido' },
  { en: 'Invalid option: expected one of {options}', es: 'Elige una opción válida' },
  { en: 'Invalid discriminator value. Expected {options}', es: 'Elige una opción válida' },
  // too_small / too_big on strings, arrays, sets, maps, files
  {
    en: 'Too small: expected {origin} to have {op}{min} {unit}',
    match: { origin: '\\w+', op: '>=|>|exactly ', min: NUMBER, unit: '\\w+' },
    es: (v) => {
      const n = v.min;
      const exact = v.op === 'exactly ';
      const more = v.op === '>';
      if (v.origin === 'string') {
        if (v.op === '>=' && n === '1') return 'Este campo es obligatorio';
        const unit = plural(n, 'carácter', 'caracteres');
        if (exact) return `Usa exactamente ${n} ${unit}`;
        return more ? `Usa más de ${n} ${unit}` : `Usa al menos ${n} ${unit}`;
      }
      if (COLLECTIONS.has(v.origin ?? '')) {
        if (v.op === '>=' && n === '1') return 'Agrega al menos uno';
        if (exact) return `Deben ser exactamente ${n}`;
        return more ? `Agrega más de ${n}` : `Agrega al menos ${n}`;
      }
      return 'El archivo está vacío o es demasiado pequeño';
    },
  },
  {
    en: 'Too big: expected {origin} to have {op}{max} {unit}',
    match: { origin: '\\w+', op: '<=|<|exactly ', max: NUMBER, unit: '\\w+' },
    es: (v) => {
      const n = v.max;
      const exact = v.op === 'exactly ';
      const less = v.op === '<';
      if (v.origin === 'string') {
        const unit = plural(n, 'carácter', 'caracteres');
        if (exact) return `Usa exactamente ${n} ${unit}`;
        return less ? `Usa menos de ${n} ${unit}` : `Usa como máximo ${n} ${unit}`;
      }
      if (COLLECTIONS.has(v.origin ?? '')) {
        if (exact) return `Deben ser exactamente ${n}`;
        return less ? `Deben ser menos de ${n}` : `Puedes agregar hasta ${n}`;
      }
      return 'El archivo es demasiado grande';
    },
  },
  // too_small / too_big on numbers and dates
  {
    en: 'Too small: expected {origin} to be {op}{min}',
    match: { origin: '\\w+', op: '>=|>|exactly ', min: '\\S+' },
    es: (v) => {
      if (v.origin === 'date') return 'La fecha es demasiado temprana';
      if (v.op === 'exactly ') return `Debe ser exactamente ${v.min}`;
      return v.op === '>' ? `Debe ser mayor que ${v.min}` : `Debe ser ${v.min} o más`;
    },
  },
  {
    en: 'Too big: expected {origin} to be {op}{max}',
    match: { origin: '\\w+', op: '<=|<|exactly ', max: '\\S+' },
    es: (v) => {
      if (v.origin === 'date') return 'La fecha es demasiado tarde';
      if (v.op === 'exactly ') return `Debe ser exactamente ${v.max}`;
      return v.op === '<' ? `Debe ser menor que ${v.max}` : `Debe ser ${v.max} o menos`;
    },
  },
  // invalid_format
  { en: 'Invalid string: must start with "{text}"', es: 'Debe empezar con "{text}"' },
  { en: 'Invalid string: must end with "{text}"', es: 'Debe terminar con "{text}"' },
  { en: 'Invalid string: must include "{text}"', es: 'Debe incluir "{text}"' },
  { en: 'Invalid string: must match pattern {pattern}', es: 'El formato no es válido' },
  // not_multiple_of, unrecognized_keys, invalid_key, invalid_element
  { en: 'Invalid number: must be a multiple of {step}', es: 'Debe ser múltiplo de {step}' },
  { en: 'Unrecognized keys: {keys}', es: 'Campos no reconocidos: {keys}' },
  { en: 'Unrecognized key: {keys}', es: 'Campo no reconocido: {keys}' },
  { en: 'Invalid key in {origin}', match: { origin: '\\w+' }, es: 'Hay una clave no válida' },
  { en: 'Invalid value in {origin}', match: { origin: '\\w+' }, es: 'Hay un valor no válido' },
];

/**
 * Messages that may stay in English: only machines read them (Stripe and
 * Twilio webhooks). The coverage test skips these and nothing else.
 */
export const UNTRANSLATED_DEVELOPER_MESSAGES: readonly string[] = [
  'Stripe webhooks are not configured',
  'Missing Stripe signature',
  'Invalid Stripe signature',
  'Invalid signature',
  'Text messages are not set up',
];
