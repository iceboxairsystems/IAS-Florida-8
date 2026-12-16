# Por confirmar

Preguntas abiertas para IAS Florida. Cada punto dice qué decidimos mientras tanto, para que la app funcione desde ya. Todo lo marcado como "ajustable" se cambia desde **Ajustes** sin tocar código.

## Diferencias entre la especificación y la página web

| Tema | Especificación | Página web | Qué hace la app hoy |
|---|---|---|---|
| Cold Snap | Lavado profundo, $500 una vez | Tune-up anual, $159 | $500 (gana la especificación). Ajustable en la lista de precios. |
| Diagnóstico | $105.93 | $99 | $99 + 7% de impuesto = $105.93. Son el mismo precio; confirmar que el diagnóstico paga impuesto. |
| Horario normal (para el cargo fuera de horario) | Oficina L–V 8–5 y sábados 8–3 | "Fuera de horario: entre semana después de las 5 PM, fines de semana y feriados" | El cargo de $175 se aplica fuera de L–V 8–5 (sábado cuenta como fuera de horario). La oficina sí atiende sábados 8–3. Ajustable. |
| Licencia | En trámite | La web dice "Licensed" y "Class A" | La app no muestra número de licencia hasta que exista. **Revisar la web: no debe decir "licensed" si la licencia está en trámite.** |
| Zona | Miami-Dade y Broward | Miami-Dade y Broward | Igual. |

## Negocio

1. **Impuesto de ventas.** Usamos 7% (Miami-Dade y Broward). ¿Qué se cobra con impuesto? Hoy: diagnóstico y materiales sí; mano de obra y cargo fuera de horario no. Confirmar con el contador.
2. **Hora de inicio de emergencias.** Se despacha "todos los días hasta las 10 PM". ¿Desde qué hora? Pusimos 7 AM (ajustable).
3. **Feriados** que cuentan como fuera de horario (lista de fechas, ajustable).
4. **Glacier (comercial):** ¿se cobra con tarjeta automática como Deep Freeze, o con factura mensual/trimestral? Hoy: el precio y la frecuencia se escriben por contrato y se facturan desde la oficina.
5. **Cobro de diagnóstico a negocios:** la especificación habla del diagnóstico "en hogares". Para comerciales no se aplica ningún cargo automático (va según contrato). ¿Correcto?
6. **Precio del cargo fuera de horario para miembros:** la web dice que los miembros no lo pagan en emergencias después de 30 días. Así está programado.
7. **Lista de precios (288 artículos):** enviar el archivo (Excel o CSV) con código, nombre, nombre en español, categoría, unidad, precio, costo y si paga impuesto. Se importa desde la app.
8. **Clientes de Housecall Pro:** enviar la exportación de clientes (CSV) para importarlos.
9. **Programa de contabilidad** (QuickBooks, Xero...): hoy exportamos CSV genéricos; con el nombre del programa se puede adaptar el formato.
10. **Promociones por mensaje:** no están incluidas (solo avisos de servicio). Las promociones por SMS necesitan otro tipo de permiso del cliente.

## Personal

11. Número exacto de técnicos y sus correos.
12. **Turnos de guardia, fichaje de jornada, vacaciones y ausencias:** no incluidos en esta versión. Hoy se registra "en camino", inicio y fin de cada trabajo.
13. **Chat interno:** no incluido.

## Clientes

14. **Reserva directa con horarios libres** desde la app del cliente: hoy el cliente pide la visita y la oficina la confirma (como pidieron). Se puede añadir después.
15. ¿Qué texto legal debe aceptar el cliente al registrarse y al activar el cobro automático? Usamos el de los Términos de la web.

## Teléfono e IA

16. **IA para el teléfono:** última fase, no incluida. Primero hay que resolver con Corporate Phone que las llamadas reenviadas lleguen con el número real del cliente.

## Diseño

17. ~~**Logotipo oficial:** el del banner no coincide con el de la web, la camioneta y los uniformes. La app usa un logotipo provisional fácil de cambiar.~~ **Resuelto (8 dic 2026):** el dueño entregó el logotipo oficial (`docs/brand/logo-official.jpg`: asterisco cian de ocho brazos, barra naranja, "IAS / FLORIDA LLC"). Ya está en vector en las dos apps, los PDF, los correos, las etiquetas QR y los iconos de las apps. Archivos para la web, los uniformes y la imprenta en `docs/brand/` (SVG y PNG de 2000 px); reglas de uso en `docs/DESIGN.md` § Logo.

## Cuentas que necesita el dueño (para publicar)

- **Stripe** (pagos con tarjeta y banco, cobro automático de Deep Freeze).
- **Twilio** (mensajes de texto) con registro A2P 10DLC del número.
- **Proveedor de correo** (SMTP: Postmark, Amazon SES, Resend...).
- **Cloudflare R2** (fotos, firmas y copias de seguridad).
- **Servidor** (Render, Railway o Fly.io) y **base de datos** (Neon o Supabase).
- **Apple Developer** ($99/año) y **Google Play Console** ($25 una vez) para publicar las apps y enviar notificaciones.

## Repositorio

18. El código está dentro del repositorio público de la página web (carpeta `ias-app/`). No contiene contraseñas ni claves, pero **recomendamos moverlo a un repositorio privado** antes de publicar.

## Decisiones tomadas durante la construcción (revisar)

Cada una funciona así hoy; dígannos si quieren otra cosa.

### Agenda y técnicos
19. Una visita de mantenimiento cuenta para la membresía solo si el trabajo es de tipo mantenimiento y está ligado a la membresía (las reparaciones no cuentan).
20. Un trabajo que ya empezó no se puede cancelar (se termina). Reprogramar solo antes de empezar.
21. Se puede asignar a cualquier persona activa del equipo (también al dueño), no solo a técnicos.
22. Las fotos del técnico las ve el cliente, salvo que el técnico desmarque la foto.
23. Un técnico ve las fotos de equipos en las direcciones donde tiene o tuvo un trabajo.
24. Los técnicos pueden registrar pagos en efectivo o cheque, solo en sus propios trabajos.
25. Si el cliente firma un presupuesto **después** de cerrar el trabajo, la factura ya emitida no lo incluye: la oficina anula esa factura y la vuelve a generar desde el trabajo. La app avisa al técnico antes de cerrar si hay un presupuesto enviado sin firmar.

### Clientes
26. Si se cambia el teléfono de un cliente, se borra el permiso de mensajes de texto hasta que se confirme de nuevo.
27. Cuando el cliente activa o desactiva los mensajes en su app, se aplica también a su ficha y a los contactos con el mismo número.
28. Al importar desde Housecall Pro, el permiso de texto solo se importa si el archivo trae esa columna.
29. El motivo por el que la oficina rechaza una solicitud de visita se le muestra al cliente.
30. Archivar un cliente no le quita el acceso a su app.
31. El cliente puede añadir direcciones desde su app sin aprobación.
32. Máximo 10 solicitudes de visita por cliente al día.
33. El condado se deduce del código postal.
34. ¿Aprobar automáticamente a quien se registra con un teléfono o correo que ya está en un cliente? Hoy siempre lo aprueba la oficina.
35. Cuando un cliente borra su cuenta, ¿se retira también el permiso de mensajes en su ficha? ¿Cuántos años hay que guardar facturas y trabajos? (Hoy se guardan; solo se borran sus datos de acceso.)

### Precios, presupuestos y facturas
36. Si el cliente paga los $99 de diagnóstico y aprueba el trabajo después, en otra visita, ¿se le descuentan los $99? Hoy lo hace la oficina a mano.
37. ¿Cold Snap paga impuesto? Hoy no.
38. El diagnóstico y los planes no se pueden poner como línea de un presupuesto (los aplica el sistema solo, para no cobrarlos dos veces).
39. Exportar datos (Excel/CSV): solo el dueño. ¿También el despachador?
40. Dirección en presupuestos y facturas: "7901 4th St N, #9110, St. Petersburg, FL 33702" (de los Términos). ¿Es "#9110" o "Ste 9110"? ¿Es correcta esa dirección para una empresa de Miami?
41. Las facturas se pagan al recibirlas; se marcan como vencidas un día después.

### Pagos y membresías (según los Términos de la web)
42. El primer cobro de Deep Freeze se hace el 4.º día hábil después de inscribirse; los beneficios empiezan con ese primer pago.
43. El primer mantenimiento de Deep Freeze se programa después del 3.er pago y luego cada 6 meses.
44. Si el cliente cancela, termina al final del mes pagado; si cancela antes del primer cobro, termina en el acto.
45. Si falla un pago, los beneficios siguen 2 días.
46. El cobro automático de facturas espera 1 hora después de emitirla y reintenta a los 1, 3 y 5 días.
47. Glacier se cobra con facturas normales (que pueden pagarse con cobro automático), no con suscripción.
48. **No está hecho:** el cargo de $25/mes por cada sistema adicional en Deep Freeze (si aplica, hay que definirlo).
49. Si el dueño cambia el precio de Deep Freeze, los miembros actuales siguen con el precio anterior hasta que se les avise (10 días según los Términos).
50. Cobro con tarjeta en el teléfono del técnico: se escribe la tarjeta en la app (no es Tap to Pay / lector Stripe Terminal).

### Seguridad
51. Si el dueño pierde el teléfono y los códigos de recuperación, solo se puede recuperar con acceso al servidor. Recomendamos un segundo usuario dueño de respaldo.
52. Una cuenta del personal se bloquea 15 minutos tras 5 intentos fallidos.

### Mensajes
53. Si un cliente responde a un mensaje de texto, recibe "llámenos al (786) 372-7744". ¿Prefieren que la respuesta llegue a alguien de la oficina?
54. No se envían mensajes que no son urgentes entre las 9 PM y las 8 AM (se envían a las 8 AM).
55. En los mensajes de texto en español se quitan los acentos á, í, ó, ú (se mantienen ñ, é, ¿ y ¡) para que cada mensaje ocupe menos y cueste menos.

## Lista de precios (8 de diciembre)

Se cargaron los dos archivos de Housecall Pro (132 servicios y 288 materiales) en Supabase. Detalles y supuestos en `docs/PRECIOS.md`. Decisiones tomadas mientras tanto (el dueño pidió "ponlo como creas y me dices"):

56. **Diagnóstico residencial: $105.93** (el artículo "Diagnostic / Estimate Visit"), que coincide con la especificación y la web. El archivo trae además "Diagnostic Service (Residential)" a **$150**; se importó como artículo pero no se usa como cargo automático. Confirmar con quien pasó los datos cuál es el bueno.
57. **Cargo fuera de horario: $175** (web y Términos). El archivo trae "Diagnostic Service (Residential Emergency)" a $350, que sugeriría otra cifra; se importó como artículo informativo.
58. **Diagnóstico comercial $450 y comercial de emergencia $600**: guardados en Ajustes como referencia; a los negocios no se les cobra nada automático (va por contrato).
59. **Impuestos: nada paga impuesto por ahora**, como viene en los archivos (incluido el diagnóstico). Cuando el dueño pase la regla de impuestos se ajusta desde Ajustes y la lista de precios.
60. **Descuento de miembro (10%)**: se aplica a reparaciones, materiales, mantenimiento, ductos, drenaje, termostatos y calidad del aire; no a diagnósticos, planes, instalaciones ni artículos comerciales.
61. **Nombres en español**: traducidos por nosotros para los 420 artículos; conviene que el equipo los repase desde la app (se editan ahí).
62. **Idioma por defecto: inglés** en las dos apps y en los avisos; el español queda como opción del cliente o del empleado.

## Revisión completa (16 de diciembre)

Decisiones que tomamos al corregir lo que encontró la revisión; cualquiera se puede cambiar.

63. **Facturas vencidas**: se consideran vencidas desde el día siguiente a la fecha de vencimiento (hora de Miami). Antes había 24 horas de gracia.
64. **Factura de $0**: un borrador sin líneas no se puede emitir (la app avisa). Un borrador cuyas líneas quedan en $0 por descuento sí se puede emitir.
65. **Firma tardía**: si el cliente firma un presupuesto después de que el técnico cerró la visita, la app crea la factura del trabajo aprobado, salvo que la visita ya tenga una factura no anulada.
66. **Membresías**: cambiar el precio o cancelar una membresía es solo del dueño; despacho puede crear membresías, agendar y anotar mantenimientos.
67. **Registro de clientes**: solo el contacto que recibe el código (el teléfono si lo dio; si no, el correo) sirve para entrar. Si escribió además un correo o un teléfono, queda como información para la oficina hasta que el cliente lo verifique.
68. **Clientes rechazados o desactivados**: si intentan entrar con un código válido ven "No pudimos abrir tu cuenta" con el teléfono de la oficina, y reciben un mensaje una sola vez cuando la oficina rechaza el registro.
69. **"En camino" y "Empezar"**: solo el día de la visita agendada (hora de Miami); el cargo fuera de horario se decide por la ventana agendada con el cliente, no por la hora en que el técnico pulsa Empezar.
70. **Artículos "cotizar en sitio"**: el técnico pone el precio al añadirlos; un presupuesto con líneas sin precio no se puede enviar ni firmar.
71. **Texto del modelo 3D** ("Arrastre para girar… Toque un equipo…", en usted): es el texto literal del kit que nos pasaron; el resto de la app tutea. ¿Lo pasamos a tú?
72. **Sistema adicional en Deep Freeze**: $25 al mes por cada equipo extra, ahora es un ajuste en Configuración.
73. **Secreto JWT de Supabase**: recomendamos regenerarlo antes de publicar (pasos en `docs/SUPABASE.md`, sección 3); nada depende de él todavía.
74. **Supabase Free se pausó** tras 7 días sin uso (lo reactivamos el 16 de diciembre). Para datos reales recomendamos el plan Pro ($25 al mes): sin pausas y con copias diarias de la plataforma.
