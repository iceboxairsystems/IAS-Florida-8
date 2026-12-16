# Supabase: la base de datos y los archivos de IAS Florida

Guía para el dueño, en palabras simples. Explica qué vive en Supabase, qué se
creó, cómo está protegido, qué hay que pegar en Render y cómo funcionan las
copias de seguridad. La versión técnica (en inglés) está en `docs/OPERATIONS.md`.

## 1. Qué es Supabase y qué guardamos ahí

Supabase es el servicio que guarda la **base de datos** (clientes, trabajos,
presupuestos, facturas, pagos, mensajes, usuarios) y los **archivos** (fotos de
los trabajos, firmas de los clientes, PDFs y las copias de seguridad cifradas).
Es un PostgreSQL 17 administrado, con copias y servidores en Virginia (EE. UU.,
`us-east-1`), lo más cerca de Miami.

| Dato | Valor |
|---|---|
| Proyecto | **IAS APP** |
| Identificador (ref) | `nuxgncnfmuabxlgfsvvy` |
| Región | us-east-1 (Virginia) |
| Base de datos | PostgreSQL 17 |
| Panel | https://supabase.com/dashboard/project/nuxgncnfmuabxlgfsvvy |

La aplicación (la API y el "worker" que envía mensajes y hace las copias) corre
en **Render** y se conecta a Supabase. Supabase no ejecuta código nuestro: solo
guarda datos y archivos.

Hay un segundo proyecto en la cuenta ("iceboxairsystems's Project", en Londres):
no tiene nada que ver con esta aplicación y no se toca.

## 2. Qué se creó (8 de diciembre de 2026)

Todo esto lo hizo el comando `npm run db:provision` de forma automática. Se
puede volver a ejecutar las veces que haga falta: solo crea lo que falta y no
cambia lo que ya existe.

- **34 tablas** con toda la estructura de la aplicación, y el registro de las 4
  migraciones aplicadas (así, cada vez que Render despliega una versión nueva,
  solo aplica los cambios que falten). La cuarta (16 de diciembre de 2026) añadió
  índices para las búsquedas reales, comprobaciones de cantidades, tasas e
  importes, y relaciones que faltaban entre trabajos, facturas, pagos y planes.
- **Protecciones de integridad** en la base de datos (6 disparadores y 13
  comprobaciones): el historial de auditoría no se puede borrar ni editar, un
  presupuesto firmado no se puede modificar, las líneas de una factura emitida
  quedan congeladas, los montos nunca son negativos, las cantidades siempre son
  positivas.
- **Dos "buckets" privados** de archivos:
  - `ias-files`: fotos, firmas y PDFs (máximo 15 MB por archivo; solo imágenes y PDF).
  - `ias-backups`: copias de seguridad cifradas de la base de datos.
- **Configuración del negocio** con los valores por defecto (tarifa de
  diagnóstico, recargo fuera de horario, impuestos, horario) y la **lista de
  precios**: los planes y servicios propios más la lista importada de Housecall
  Pro (433 artículos, 423 activos). Los costos son solo para el dueño.
- **Dos cuentas de dueño** (sin contraseña todavía):
  - Anthony Acosta, anthonyacosta678@gmail.com
  - Oscar Carmona, oscarcarmona@iasflorida.com

  Cada uno recibe un **enlace de invitación** de un solo uso que vale 72 horas.
  Con él elige su contraseña y configura la verificación en dos pasos (app de
  autenticación en el teléfono). Si el enlace vence, se genera otro con el mismo
  comando y la opción `--reissue-invites`; la cuenta no se pierde.

## 3. Cómo está protegido

- **Solo la aplicación puede leer y escribir.** Supabase trae una "API de datos"
  que permitiría consultar las tablas directamente desde Internet con una llave.
  Esa puerta está cerrada por tres lados (todo lo hace y lo comprueba
  `npm run db:provision`; última ejecución: 16 de diciembre de 2026):
  1. **Row Level Security (RLS)** activada en las 34 tablas, sin ninguna regla
     que deje pasar: para los roles públicos de Supabase no existe ninguna fila.
     Un "disparador de eventos" la activa también en cualquier tabla que se cree
     en el futuro fuera del comando.
  2. A esos roles (`anon`, `authenticated`, `service_role`) y a "todo el mundo"
     (PUBLIC) se les **quitaron todos los permisos**: no pueden ni entrar al
     esquema de la aplicación, ni leer tablas, ni ejecutar funciones, también
     para lo que se cree en el futuro.
  3. La **API de datos está apagada** (lo hizo el comando a través de la API de
     administración de Supabase; antes era un pendiente del dueño).
- La aplicación se conecta con el usuario administrador de la base (`postgres`),
  que es el dueño de las tablas y por eso no lo afecta RLS. Esa contraseña solo
  vive en Render.
- **Conexión cifrada (SSL)** entre Render y Supabase (`sslmode=require`), y la
  base **rechaza cualquier conexión sin cifrar** ("Enforce SSL", activado por el
  comando el 16 de diciembre de 2026).
- **Pendiente al salir a producción: restricciones de red.** Hoy la base acepta
  intentos de conexión desde cualquier dirección de Internet (solo la contraseña
  los frena). Cuando los servidores de Render existan, el equipo técnico anota sus
  direcciones IP fijas y las registra en Supabase (Project Settings → Database →
  Network Restrictions); desde ese momento solo Render (y la oficina, si se
  añade) puede conectarse. El procedimiento está en `docs/OPERATIONS.md`,
  sección 3.
- **Dueños con verificación en dos pasos** obligatoria; las contraseñas se
  guardan con argon2id; las sesiones, códigos y enlaces se guardan solo como
  huellas (hash). Detalles en `docs/SECURITY.md`.
- Las **llaves de Supabase** (sobre todo la `service_role`) son secretas: solo
  se pegan en Render. Nunca van en las apps del teléfono ni en el código.
- Los archivos son **privados**: la aplicación entrega enlaces temporales (5
  minutos) solo a quien tiene permiso de ver cada foto o PDF.

### Rotar el secreto JWT heredado y la llave `service_role` (acción del dueño, 5 minutos)

El 16 de diciembre de 2026, durante la revisión de calidad, una consulta de solo
lectura a la API de administración de Supabase (`GET …/postgrest`) devolvió,
además del ajuste que se buscaba, el **secreto JWT heredado** del proyecto, y ese
texto quedó en el registro de esa sesión de trabajo. Con ese secreto se pueden
fabricar llaves `service_role`, que hoy no abren ninguna tabla (RLS, sin
permisos, API de datos apagada) pero sí podrían leer o borrar archivos de los
buckets privados el día que haya archivos. Como **todavía no hay nada
desplegado** (Render no existe, Supabase no tiene clientes ni archivos), rotarlo
no interrumpe nada y no hay que avisar a nadie; conviene hacerlo antes de pegar
las llaves en Render:

1. Panel de Supabase → proyecto **IAS APP** → **Project Settings → API** →
   sección **JWT Settings** → **Generate a new JWT secret** (en los paneles más
   nuevos: **Project Settings → JWT Keys → Legacy JWT secret → Rotate**). Confirmar.
   Supabase reinicia su API unos segundos y emite llaves `anon` y `service_role`
   nuevas; las antiguas dejan de servir en el acto.
2. En la misma página copiar la **nueva** `service_role` ("Reveal") y pegarla en
   Render en `SUPABASE_SERVICE_ROLE_KEY` cuando se configure el servicio (si
   Render ya existiera: pegar y volver a desplegar; la aplicación la usa solo para
   los archivos y las copias de seguridad).
3. No hace falta tocar la base de datos, la contraseña de `postgres` ni la
   aplicación: el secreto JWT solo firma las llaves de la API de Supabase.
4. Anotar la fecha en el registro de operaciones. Repetir el procedimiento si
   alguna vez una llave aparece en un chat, un correo o un registro.

Alternativa para más adelante: Supabase ofrece llaves nuevas (`sb_secret_…`)
que se pueden revocar una a una sin rotar el secreto; cambiar la aplicación a
ellas exige probar antes el acceso a Storage con esa llave, así que queda como
mejora, no como requisito.

## 4. Qué hay que pegar en Render (cuando se despliegue)

Render pide "variables de entorno". Estas tres salen de Supabase; el resto las
prepara el equipo técnico (`docs/OPERATIONS.md`, sección 2).

| Variable en Render | Valor | Dónde se encuentra |
|---|---|---|
| `DATABASE_URL` | `postgresql://postgres.nuxgncnfmuabxlgfsvvy:CONTRASEÑA@aws-2-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require` | Reemplazar `CONTRASEÑA` por la contraseña de la base de datos. Está en el panel: **Project Settings → Database**. Si no se recuerda, ahí mismo hay un botón "Reset database password" (la nueva contraseña hay que ponerla en Render). Si la contraseña tiene `@`, `#` o `/`, se escriben como `%40`, `%23` y `%2F`. |
| `SUPABASE_URL` | `https://nuxgncnfmuabxlgfsvvy.supabase.co` | **Project Settings → API → Project URL** |
| `SUPABASE_SERVICE_ROLE_KEY` | la llave larga que empieza por `eyJ...` | **Project Settings → API → Project API keys → `service_role`** (botón "Reveal"). Es secreta: solo en Render. |
| `STORAGE_DRIVER` | `supabase` | Fijo (ya está en `infra/render.yaml`). |

Sobre la `DATABASE_URL`:

- Usa el **"Session pooler", puerto 5432**. En el panel (Connect → Session
  pooler) aparece exactamente esa dirección. No usar el "Transaction pooler"
  (puerto 6543): el worker necesita conexiones de sesión para repartirse las
  tareas sin duplicar mensajes ni copias.
- No usar la conexión "Direct" (`db.nuxgncnfmuabxlgfsvvy.supabase.co`): solo
  funciona por IPv6 y Render no lo tiene. El pooler funciona por IPv4.

## 5. Copias de seguridad

- **Automáticas, todos los días a las 3:00 AM** (hora de Miami), y cuando se
  pulsa "Hacer copia ahora" en la app del equipo.
- Cada copia es un volcado de **los datos de la aplicación** (las 34 tablas con
  sus protecciones y el registro de migraciones; lo que pertenece a Supabase
  —autenticación, almacenamiento, extensiones— lo recrea Supabase y no hace
  falta copiarlo), **cifrado** con la llave `BACKUP_ENCRYPTION_KEY` antes de
  salir del servidor, y se guarda en el bucket `ias-backups` de Supabase como
  `backups/AÑO/MES/DÍA/ias-FECHA.dump.enc` (con un archivo `.sha256` al lado para
  comprobar que no se dañó).
- Se guardan **35 días** de copias (y siempre las 7 más recientes).
- **La llave `BACKUP_ENCRYPTION_KEY` es lo más importante que hay que guardar**
  (gestor de contraseñas y una copia impresa en un lugar seguro). Sin ella,
  ninguna copia se puede abrir. Lo mismo con `APP_ENCRYPTION_KEY` y
  `APP_HMAC_KEY`: una base de datos restaurada necesita las mismas llaves para
  que la verificación en dos pasos del equipo siga funcionando.
- Las fotos y PDFs están en `ias-files`, que Supabase ya guarda de forma
  duradera; en el plan Pro, Supabase además hace su propia copia diaria del
  proyecto.

**Cómo se restaura** (lo hace el equipo técnico; el detalle está en
`docs/OPERATIONS.md`, sección 5):

1. Se crea una base de datos vacía (en Supabase, un proyecto nuevo o la misma
   base después de vaciarla; para probar, cualquier PostgreSQL 17).
2. Desde una computadora con el repositorio: `npx tsx src/scripts/restore.ts --list`
   muestra las copias; `--key <nombre> --target <base de destino>` descarga la
   copia, comprueba su huella, la descifra y la restaura.
3. Se ejecuta `npm run db:provision` contra la base restaurada (aplica lo que
   falte y vuelve a cerrar la puerta de la API de datos en un proyecto nuevo).
4. Se revisa que los datos estén (clientes, facturas, últimos trabajos), se
   apunta Render a la base restaurada (`DATABASE_URL`) y se vuelve a desplegar.
5. Lo que haya pasado después de la hora de la copia se vuelve a cargar a mano
   (pagos en Stripe y mensajes en Twilio sirven de referencia).

El **simulacro de restauración** se hizo el 16 de diciembre de 2026 con la base
de desarrollo (copia en 1,8 s, restauración en 2 s, las 34 tablas con los mismos
datos); se repite antes de salir a producción con la primera copia real y
después una vez por trimestre (15 minutos). El detalle está en
`docs/OPERATIONS.md`, sección 5.

## 6. El plan de Supabase: gratis hoy, Pro para producción

El proyecto está en el **plan gratuito**: suficiente para probar (500 MB de base
de datos, 1 GB de archivos, 50 MB por archivo), pero **se pausa si pasa una
semana sin tráfico** y no tiene recuperación punto en el tiempo.

Antes de empezar a trabajar con clientes reales conviene pasar a **Pro
(US$25/mes)**: 8 GB de base de datos, 100 GB de archivos, copias diarias de
Supabase (7 días) además de las nuestras, y el proyecto nunca se pausa. Se
cambia en el panel: Organization → Billing → Upgrade. No hay que cambiar nada
en la aplicación; las llaves y direcciones siguen iguales.

## 7. Lista de pendientes del dueño

1. **Rotar el secreto JWT heredado** (sección 3, "Rotar el secreto JWT…") antes
   de pegar la llave `service_role` en Render. (La API de datos ya está apagada:
   lo hizo el comando el 16 de diciembre de 2026.)
2. Tener a mano la **contraseña de la base de datos** (o restablecerla) para
   armar la `DATABASE_URL` de Render.
3. Copiar la **llave `service_role`** (Project Settings → API) en Render, en
   `SUPABASE_SERVICE_ROLE_KEY`. No compartirla por chat ni correo.
4. Guardar las llaves `BACKUP_ENCRYPTION_KEY`, `APP_ENCRYPTION_KEY` y
   `APP_HMAC_KEY` en el gestor de contraseñas (las genera el equipo técnico).
5. Abrir el **enlace de invitación** en cuanto lo reciba (vale 72 horas),
   elegir contraseña, activar la verificación en dos pasos y guardar los
   códigos de recuperación.
6. Pasar a **Pro** antes de salir a producción.
7. Al salir a producción, pedir al equipo técnico las **restricciones de red**
   (sección 3): la base solo aceptará conexiones desde Render.
