# Estado del proyecto

Resumen para IAS Florida de lo que está hecho, lo que falta y lo que necesitamos de ustedes.

## Qué hay

Dos apps y un servidor, todo en este repositorio (carpeta `ias-app/`):

| Pieza | Para quién | Dónde |
|---|---|---|
| **IAS Team** | Dueño, despachador y técnicos | `apps/team` (web + iPhone + Android) |
| **IAS Florida** | Clientes (hogares y negocios) | `apps/client` (web + iPhone + Android) |
| **Servidor (API)** | Las dos apps | `apps/api` + base de datos PostgreSQL |

### IAS Team (equipo)

- **Entrada segura**: correo y contraseña, con verificación en dos pasos obligatoria para dueño y despachador.
- **Hoy**: trabajos del día, solicitudes de clientes, registros por aprobar, presupuestos pendientes, facturas sin pagar. El dueño ve además lo cobrado.
- **Agenda** por día (columnas por técnico) y por semana, con aviso cuando se cruzan horarios.
- **Trabajos**: crear, agendar, asignar uno o varios técnicos, reprogramar, cancelar; historial de cada trabajo.
- **Clientes**: hogares y negocios por separado, direcciones, equipos (tipo, marca, modelo, serie, toneladas, refrigerante, filtro, instalación, ubicación), personas autorizadas, historial completo, importación desde Housecall Pro.
- **Pantalla del técnico**: "Mi día", en camino → empezar → revisar equipos con lista de chequeo (bien / atención / reparar), fotos, presupuesto con varias opciones desde la lista de precios, **firma del cliente en el teléfono** (copia sellada que no se puede cambiar), terminar (la factura se hace sola), cobrar con tarjeta, efectivo o cheque.
- **Presupuestos y facturas** con cargos automáticos (diagnóstico, fuera de horario, descuento de miembro, impuesto), PDF en blanco y negro, en inglés o español.
- **Membresías** Deep Freeze y Glacier, mantenimientos pendientes.
- **Lista de precios** (importación del archivo de 288 artículos), **equipo de trabajo**, **ajustes** (precios, horarios, feriados), **textos de los avisos** (editar o apagar cada uno), **copias de seguridad**, **informes** y exportación a Excel (CSV).
- Costos y márgenes: **solo los ve el dueño**.

### IAS Florida (clientes)

- Entrada **sin contraseña** con código por texto o correo; registro nuevo que aprueba la oficina; borrar la cuenta desde la app.
- Su casa o edificio con cada equipo, historial, hallazgos y fotos.
- Pedir una visita (con botón de emergencia).
- Ver y **firmar presupuestos**, ver y **pagar facturas** con tarjeta o banco, **cobro automático**.
- **Deep Freeze**: ver beneficios, inscribirse, ver su membresía y cancelarla en dos toques.

### Automático

- Avisos por texto y correo, en el idioma de cada cliente y solo con su permiso: agendado, recordatorio el día antes, técnico en camino, terminado, presupuesto, factura, recibo, membresía, mantenimiento pendiente.
- Cobro mensual de Deep Freeze y cobro automático de facturas (Stripe).
- Copia de seguridad cifrada todos los días a las 3:00 AM.

### Diseño

Mismos colores y letras de la página web, modo oscuro y modo claro **"sol"** para usar al aire libre, todo en inglés y español. Capturas de pantalla:

- Equipo (oficina): `docs/screens/team/`
- Técnico: `docs/screens/field/`
- Clientes: `docs/screens/client/`
- Sistema de diseño: `docs/design/`

## Calidad

- Unas 1.000 pruebas automáticas: servidor, apps y 15 recorridos completos de un día de trabajo (del registro del cliente hasta el cobro).
- Revisión de seguridad hecha (ver `docs/SECURITY.md`): cada rol solo ve lo suyo, un técnico no puede abrir trabajos de otro, un cliente no puede ver datos de otro cliente, los costos nunca salen del dueño.
- GitHub revisa todo automáticamente en cada cambio.

## Qué falta para publicarla

Lo técnico está listo para instalarse; falta lo que solo ustedes pueden crear o decidir:

1. **Responder `docs/POR-CONFIRMAR.md`** (precios, impuestos, horarios, decisiones tomadas mientras tanto).
2. **Cuentas** (instrucciones en `docs/OPERATIONS.md` y `docs/MOBILE.md`):
   - Stripe (pagos), Twilio (mensajes de texto, con registro A2P 10DLC), proveedor de correo.
   - Servidor (Render) y base de datos PostgreSQL 17 (Render o Neon), Cloudflare R2 (fotos y copias).
   - Apple Developer ($99/año) y Google Play ($25) para las apps.
   - Costo mensual estimado: **$41–65**.
3. **Archivos**: lista de precios (288 artículos) y exportación de clientes de Housecall Pro.
4. **Logotipo oficial**.
5. Una Mac con Xcode para compilar la app de iPhone (Android puede compilarse en cualquier computadora con Android Studio).

## Fuera de esta versión (como pidieron, "por confirmar")

IA para el teléfono, reserva directa con horarios libres, turnos de guardia, fichaje, vacaciones, chat interno, inventario en camión, pedidos a proveedores, promociones por mensaje, conexión con el programa de contabilidad (hoy se exporta en CSV).

## Recomendación importante

El repositorio es **público**. El código no contiene claves, pero conviene moverlo a un repositorio **privado** antes de publicar las apps.
