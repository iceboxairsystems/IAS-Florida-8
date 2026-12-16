# Estado del proyecto (16 de diciembre de 2026)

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

## Revisión completa del 16 de diciembre

Pediste que se revisara cada apartado, cada línea y la base de datos, y que no quedara ningún
fallo. Así se hizo:

- **8 agentes de revisión** probaron las dos apps, la API y Supabase (pantallas en teléfono y
  computadora, los dos temas, los dos idiomas, y el código de cada área). Encontraron **122 cosas**:
  0 críticas, 13 medias, 46 menores y 63 de pulido. El detalle está en `docs/QA.md` ("Wave 3").
- **5 agentes de corrección** (base de datos e infraestructura, API, app del equipo, app de
  clientes, textos en español) arreglaron todo lo que no era una decisión de negocio; las decisiones
  que tomamos mientras tanto están en `docs/POR-CONFIRMAR.md`, puntos 63 a 74.
- Lo más importante que cambió:
  - **Registro de clientes más seguro**: solo el contacto que recibe el código sirve para entrar; un
    registro con el correo de otro cliente ya no engaña a la oficina ni al cliente.
  - **Base de datos cerrada del todo**: Data API apagado, conexiones solo cifradas, permisos
    revocados a los roles públicos, nuevas validaciones e índices, y copias de seguridad que **sí se
    pueden restaurar** (probado con una restauración real).
  - **Dinero**: cancelar una membresía al final del periodo funciona, no se emiten facturas de $0,
    los artículos "cotizar en sitio" exigen precio, el cargo fuera de horario sigue la hora agendada,
    los pagos repetidos por error se ignoran (clave de idempotencia).
  - **Apps**: una sola forma de escribir importes ("89,99" ya no es $8.999), pantallas de 360 px sin
    desbordes, títulos de pestaña, avisos de cuenta cerrada, horas reales de la oficina, el técnico
    ve los trabajos cancelados, puede reabrir trabajos la oficina, y decenas de textos corregidos en
    inglés y español.
  - **Lista de precios**: los 420 artículos con nombre y descripción en español.
- **Cómo probarla con tu equipo**: la versión de doble clic (`docs/LOCAL.md`, sección 0) en cada
  computadora, o la **demo privada en Render** (siguiente sección) para que cuatro personas en sitios
  distintos entren desde el móvil o el ordenador. El video en inglés explica cada sección.

## Demo privada en Render (prueba con cuatro personas)

- Se crea desde el panel de Render con **New → Blueprint**, rama `claude/gracious-thompson-e1q3fe`,
  usando el `render.yaml` de la raíz del repositorio. Sin clave de API para nadie y en el plan
  gratuito. Guía paso a paso: `docs/DEMO-RENDER.md`.
- Es **privada**: antes de ver nada pide un código de acceso que se escribe en el panel. Las cuatro
  cuentas de prueba usan una contraseña que también se escribe en el panel; ninguna de las dos está
  en el repositorio.
- Base de datos propia y temporal, sin datos reales, sin mensajes reales y sin cobros. No toca
  Supabase ni la configuración de producción.
- Ensayada en local tal como corre en Render (misma compilación, mismo arranque, HTTPS y cuatro
  navegadores a la vez): ver `docs/QA.md`, sección 9.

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

- Unas 1.300 pruebas automáticas: servidor (924: seguridad, permisos, precios, facturas, copias,
  registro, membresías, reglas del técnico), apps y paquetes (330) y los recorridos completos en
  navegador (del registro del cliente hasta el cobro, incluidos QR, 3D, español y modo sol).
- Tres revisiones de seguridad (`docs/SECURITY.md`, secciones 10 a 12): cada rol solo ve lo suyo, un
  técnico no puede abrir trabajos de otro, un cliente no puede ver datos de otro cliente, los costos
  nunca salen del dueño, los enlaces y códigos no quedan en los registros.
- Revisión completa de las dos apps por 8 agentes independientes (`docs/QA.md`).
- GitHub revisa todo automáticamente en cada cambio.

## Qué necesitamos de ustedes

Lo técnico está listo. Falta lo que solo ustedes pueden hacer o decidir:

1. **Para la prueba del equipo**: crear la demo privada desde el panel de Render (New → Blueprint,
   rama `claude/gracious-thompson-e1q3fe`) y escribir allí el código de acceso y la contraseña de
   las cuentas de prueba. No hace falta ninguna clave de API. Guía: `docs/DEMO-RENDER.md`.
2. **Responder `docs/POR-CONFIRMAR.md`** (74 puntos; los nuevos son 63 a 74). Los más importantes:
   el diagnóstico (56 y 57), los nombres en español (61) y las facturas vencidas (63).
3. **Impuestos**: hoy nada cobra impuesto, como pidieron. Cuando pasen la regla se ajusta desde
   Ajustes y la lista de precios.
4. **Supabase**: el Data API ya está apagado y la base cerrada. Quedan dos pasos del dueño antes de
   publicar: regenerar el secreto JWT (`docs/SUPABASE.md`, sección 3) y pasar al plan Pro cuando
   haya datos reales (el plan Free se pausa tras 7 días sin uso).
5. **Publicar la versión real (Render)**, cuando quieran: pegar en Render la contraseña de la base
   de datos y la llave `service_role` de Supabase (`docs/OPERATIONS.md`, sección 3), y después
   restringir el acceso a la base de datos a las IP de Render.
6. **Cuentas** para mensajes y pagos: Stripe (pagos), Twilio (mensajes de texto, con registro A2P
   10DLC) y un proveedor de correo. Apple Developer ($99/año) y Google Play ($25) para las tiendas.
   Costos detallados en `docs/COSTOS.md`.
7. **Exportación de clientes** de Housecall Pro para importarlos.
8. Una Mac con Xcode para compilar la app de iPhone (Android se compila en cualquier computadora).
9. **Repositorio privado**: el código no contiene claves, pero conviene mover el repositorio de
   público a privado antes de publicar las apps.

## Fuera de esta versión (como pidieron, "por confirmar")

Asistente con IA para el teléfono, reserva directa con horarios libres, turnos
de guardia, fichaje, vacaciones, chat interno, inventario en camión, pedidos a
proveedores, promociones por mensaje, conexión con el programa de contabilidad
(hoy se exporta en CSV).
