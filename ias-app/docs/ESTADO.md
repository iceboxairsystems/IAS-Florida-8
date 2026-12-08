# Estado del proyecto (8 de diciembre de 2026)

Resumen para IAS Florida de lo que está hecho, cómo verlo y lo que falta de su
parte. Las aplicaciones están **en inglés por defecto**; el español queda como
opción de cada cliente o empleado.

## Cómo verlo ahora mismo

Las dos aplicaciones corren en tu computadora con datos de ejemplo, con un
solo comando. La guía paso a paso está en `docs/LOCAL.md`; el resumen:

```bash
cd ias-app
npm install        # solo la primera vez
npm run local      # arranca todo; Ctrl+C para detener
```

- **IAS Team** (oficina y técnicos): <http://localhost:5174>
- **IAS Florida** (clientes): <http://127.0.0.1:5173>
- Cuentas de prueba: `owner@`, `dispatch@`, `carlos@`, `mike@demo.iasflorida.com`
  con la contraseña `IAS-Demo-Pass-2026` (en la versión local no piden la
  verificación en dos pasos; en la real es obligatoria para dueño y despacho). Clientes: teléfono 305-555-0110, sin
  código (en la versión local entran solo con el número; en la real reciben un
  código de seis dígitos por mensaje de texto).

## Qué hay

Dos apps y un servidor, todo en este repositorio (carpeta `ias-app/`):

| Pieza | Para quién | Dónde |
|---|---|---|
| **IAS Team** | Dueño, despachador y técnicos | `apps/team` (web + iPhone + Android) |
| **IAS Florida** | Clientes (hogares y negocios) | `apps/client` (web + iPhone + Android) |
| **Servidor (API)** | Las dos apps | `apps/api` + base de datos PostgreSQL 17 en Supabase |

### IAS Team (equipo)

- **Entrada segura**: correo y contraseña, con verificación en dos pasos
  obligatoria para dueño y despachador.
- **Hoy**: trabajos del día, solicitudes de clientes, registros por aprobar,
  presupuestos pendientes, facturas sin pagar. El dueño ve además lo cobrado.
- **Agenda** por día (columnas por técnico) y por semana, con aviso cuando se
  cruzan horarios.
- **Trabajos**: crear, agendar, asignar uno o varios técnicos, reprogramar,
  cancelar; historial de cada trabajo.
- **Clientes**: hogares y negocios por separado, direcciones, equipos (tipo,
  marca, modelo, serie, toneladas, refrigerante, filtro, instalación,
  ubicación), personas autorizadas, historial completo, importación desde
  Housecall Pro.
- **Etiquetas QR por equipo**: cada equipo tiene su código; al escanearlo, el
  técnico abre el equipo y el cliente ve su casa en 3D con el equipo marcado.
- **Pantalla del técnico**: "Mi día", en camino → empezar → revisar equipos con
  lista de chequeo (bien / atención / reparar), fotos, presupuesto con varias
  opciones desde la lista de precios, **firma del cliente en el teléfono**
  (copia sellada que no se puede cambiar), terminar (la factura se hace sola),
  cobrar con tarjeta, efectivo o cheque.
- **Presupuestos y facturas** con cargos automáticos (diagnóstico, fuera de
  horario, descuento de miembro, impuesto), PDF en blanco y negro, en inglés o
  español.
- **Membresías** Deep Freeze y Glacier, mantenimientos pendientes.
- **Lista de precios real**: los 420 artículos de Housecall Pro (132 servicios y
  288 materiales) ya están cargados, con nombre en inglés y en español
  (detalle y decisiones en `docs/PRECIOS.md`).
- **Equipo de trabajo**, **ajustes** (precios, horarios, feriados), **textos de
  los avisos** (editar o apagar cada uno), **copias de seguridad**,
  **informes** y exportación a Excel (CSV).
- Costos y márgenes: **solo los ve el dueño**.

### IAS Florida (clientes)

- Entrada **sin contraseña** con código por texto o correo; registro nuevo que
  aprueba la oficina; borrar la cuenta desde la app.
- Su casa o edificio **en 3D** (con el kit de modelos de la empresa), con cada
  equipo en su sitio, historial, hallazgos y fotos. Escaneando la etiqueta QR
  de un equipo se abre directamente ese equipo.
- Pedir una visita (con botón de emergencia).
- Ver y **firmar presupuestos**, ver y **pagar facturas** con tarjeta o banco,
  **cobro automático**.
- **Deep Freeze**: ver beneficios, inscribirse, ver su membresía y cancelarla
  en dos toques.

### Automático

- Avisos por texto y correo, en el idioma de cada cliente y solo con su
  permiso: agendado, recordatorio el día antes, técnico en camino, terminado,
  presupuesto, factura, recibo, membresía, mantenimiento pendiente.
- Cobro mensual de Deep Freeze y cobro automático de facturas (Stripe).
- Copia de seguridad cifrada todos los días a las 3:00 AM, guardada en Supabase.

### Diseño

Logotipo oficial vectorizado (`docs/brand/`), los colores y letras de la página
web, modo oscuro y modo claro **"sol"** para usar al aire libre, animaciones y
vistas 3D, todo en inglés y español. Capturas de pantalla:

- Equipo (oficina): `docs/screens/team-v2/`
- Técnico: `docs/screens/field/`
- Clientes: `docs/screens/client-v2/`
- Etiquetas QR y 3D: `docs/screens/qr-3d/`
- Marca: `docs/screens/brand/`
- Video de recorrido en iPhone: `docs/screens/ias-iphone-preview.mp4`

## Base de datos: Supabase, ya preparada

La base de datos real del negocio está creada y protegida en Supabase
(proyecto **IAS APP**, Virginia, PostgreSQL 17). Todo lo hizo un comando que
se puede repetir sin riesgo. Detalle en `docs/SUPABASE.md`.

- 34 tablas, protecciones de integridad y acceso cerrado por filas en todas.
- Dos carpetas privadas de archivos (fotos/firmas/PDF y copias de seguridad).
- Precios y horarios de la empresa cargados en Ajustes; lista de precios
  completa (420 artículos de Housecall Pro).
- **Dos cuentas de dueño** creadas: `anthonyacosta678@gmail.com` y
  `oscarcarmona@iasflorida.com`. El enlace de invitación dura 72 horas; si
  caducó, se vuelve a generar en el momento de publicar (sección 3 de
  `docs/OPERATIONS.md`, opción `--reissue-invites`).
- Los archivos de Housecall Pro con los **costos** de la empresa **no están en
  GitHub** (el repositorio es público): se cargaron directamente a la base de
  datos.

## Calidad

- Más de 1.000 pruebas automáticas: servidor (seguridad, permisos, precios,
  facturas, copias), apps y **25 recorridos completos** en navegador (del
  registro del cliente hasta el cobro, incluidos QR, 3D, español y modo sol).
- Dos revisiones de seguridad hechas (`docs/SECURITY.md`, secciones 10 y 11):
  cada rol solo ve lo suyo, un técnico no puede abrir trabajos de otro, un
  cliente no puede ver datos de otro cliente, los costos nunca salen del dueño.
- Revisión final de calidad de las dos apps (`docs/QA.md`).
- GitHub revisa todo automáticamente en cada cambio.

## Qué necesitamos de ustedes

Lo técnico está listo. Falta lo que solo ustedes pueden hacer o decidir:

1. **Supabase, un clic**: en el panel del proyecto IAS APP, *Project Settings →
   Data API*, **apagar "Enable Data API"**. La aplicación no lo usa y así la
   base de datos solo se puede tocar desde el servidor.
2. **Responder `docs/POR-CONFIRMAR.md`** (62 puntos: precios, horarios,
   decisiones tomadas mientras tanto). Los más importantes son los del
   diagnóstico (puntos 56 y 57) y los nombres en español de los artículos
   (punto 61, se corrigen desde la app).
3. **Impuestos**: hoy nada cobra impuesto, como pidieron. Cuando pasen la regla
   se ajusta desde Ajustes y la lista de precios.
4. **Publicar el servidor (Render)**, cuando quieran: hay que pegar en Render la
   contraseña de la base de datos y la llave `service_role` de Supabase
   (pasos en `docs/SUPABASE.md` y `docs/OPERATIONS.md`, sección 3).
5. **Cuentas** para mensajes y pagos: Stripe (pagos), Twilio (mensajes de
   texto, con registro A2P 10DLC) y un proveedor de correo. Apple Developer
   ($99/año) y Google Play ($25) para las apps en las tiendas.
   Costo mensual estimado: **$41–65** (`docs/OPERATIONS.md`, sección 7).
6. **Exportación de clientes** de Housecall Pro para importarlos.
7. Una Mac con Xcode para compilar la app de iPhone (Android puede compilarse
   en cualquier computadora con Android Studio).
8. **Repositorio privado**: el código no contiene claves, pero conviene mover
   el repositorio de público a privado antes de publicar las apps.

## Fuera de esta versión (como pidieron, "por confirmar")

Asistente con IA para el teléfono, reserva directa con horarios libres, turnos
de guardia, fichaje, vacaciones, chat interno, inventario en camión, pedidos a
proveedores, promociones por mensaje, conexión con el programa de contabilidad
(hoy se exporta en CSV).
