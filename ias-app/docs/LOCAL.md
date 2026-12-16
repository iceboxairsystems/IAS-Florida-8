# La versión local: IAS Florida en tu computadora

Guía para el dueño, paso a paso y sin tecnicismos. Al terminar tendrás las dos
aplicaciones (**IAS Team**, la del equipo, e **IAS Florida**, la de los
clientes) funcionando en tu Mac o PC, con datos de ejemplo, para hacer clic por
todas las pantallas. No hace falta internet después de la instalación, ni
cuentas de ningún servicio, ni tarjeta.

Solo se hace una vez la parte de instalar; después, cada vez que quieras
probarla, es **un solo comando**: `npm run local`.

## 0. La forma más fácil: doble clic

Dentro de la carpeta `ias-app` hay dos archivos pensados para quien no quiere
tocar la Terminal:

- **Mac:** `Start IAS Florida (Mac).command`
- **Windows:** `Start IAS Florida (Windows).cmd`

Doble clic y listo: si la computadora no tiene Node.js, descarga una copia
privada dentro de la carpeta del proyecto (unos 50 MB, una sola vez, sin
instalar nada en el sistema), instala los paquetes la primera vez (unos
minutos) y arranca las dos aplicaciones; el navegador se abre solo. La ventana
que se abre es la que mantiene todo funcionando: para parar, Ctrl+C o cerrarla.

- En Mac, la primera vez puede decir que el archivo es de un desarrollador no
  identificado: clic derecho sobre el archivo → **Abrir** → **Abrir**.
- En Windows, si sale "Windows protegió su PC": **Más información → Ejecutar de
  todas formas**.

Si prefieres hacerlo paso a paso, o algo falla, sigue con las secciones 1 a 5.

---

## 1. Lo que necesitas

- Una Mac (o una PC con Windows 10/11, o Linux).
- **Node.js 22 o más nuevo.** Es el programa que ejecuta la aplicación.
  1. Entra a <https://nodejs.org>.
  2. Descarga la versión marcada **"LTS"** (la recomendada) e instálala como
     cualquier programa (siguiente, siguiente, aceptar).
  3. Para comprobar: abre la Terminal (paso 3 más abajo) y escribe
     `node -v`. Debe responder `v22.…` o un número mayor.
- Unos 3 GB libres en el disco y 10 minutos la primera vez.

## 2. Descargar el proyecto

Elige una de las dos formas.

**Forma fácil (ZIP):**

1. Abre la página del proyecto en GitHub.
2. Botón verde **Code** → **Download ZIP**.
3. Descomprime el archivo (doble clic). Queda una carpeta, por ejemplo
   `IAS-Florida-main`. Muévela a un lugar cómodo, como el Escritorio o
   Documentos.

**Forma para actualizar fácil (git):** si tienes `git` instalado, en la
Terminal:

```bash
git clone <dirección del repositorio>
```

(La dirección sale en el mismo botón **Code** de GitHub.)

## 3. Abrir la Terminal en la carpeta

- **Mac:** abre **Terminal** (Launchpad → Otros → Terminal, o busca
  "Terminal" con la lupa). Escribe `cd ` (con un espacio al final), arrastra la
  carpeta del proyecto desde el Finder hasta la ventana de la Terminal y pulsa
  **Enter**. Así la Terminal "entra" en esa carpeta.
- **Windows:** abre la carpeta del proyecto en el Explorador, haz clic derecho
  en un espacio vacío y elige **Abrir en Terminal** (o escribe `cmd` en la
  barra de dirección y pulsa Enter).

Dentro del proyecto hay una carpeta `ias-app`: la aplicación vive ahí. Entra con:

```bash
cd ias-app
```

## 4. Instalar (solo la primera vez)

```bash
npm install
```

Tarda unos minutos y descarga todo lo que la aplicación necesita, incluida una
base de datos PostgreSQL "portátil" que corre dentro de la carpeta del proyecto
(no instala nada más en tu computadora). Puede mostrar avisos en amarillo:
son normales. Si al final dice `added … packages`, está listo.

## 5. Arrancar

```bash
npm run local
```

Eso es todo. En la ventana verás líneas como estas (en inglés y en español):

```
IAS Florida — local version (demo)

• Creating the local database (first time only, about 10 seconds)…
• Starting PostgreSQL 17 (embedded) on port 54331…
✓ Local database: running.
• Preparing the database…
• Demo data: created (customers, jobs, estimates, invoices, memberships).
• Starting the API and the apps…
✓ Everything is up.
```

y después un recuadro con las dos direcciones y las cuentas de prueba (tal cual
lo imprime el programa, en inglés y en español):

```
┌────────────────────────────────────────────────────────────────────────┐
│ IAS Florida is running on this computer (demo data)                    │
│ IAS Florida está funcionando en esta computadora (datos de ejemplo)    │
│                                                                        │
│ IAS Team     staff app / app del equipo      http://localhost:5174     │
│ IAS Florida  customer app / app de clientes  http://127.0.0.1:5173     │
│                                                                        │
│ IAS Team sign-in — password / contraseña: IAS-Demo-Pass-2026           │
│   owner@demo.iasflorida.com       owner / dueño                        │
│   dispatch@demo.iasflorida.com    dispatcher / despacho                │
│   carlos@demo.iasflorida.com      technician / técnico                 │
│   mike@demo.iasflorida.com        technician / técnico                 │
│                                                                        │
│ IAS Florida (customers) sign-in — phone / teléfono:                    │
│   (305) 555-0110  María Rodríguez    customer / cliente                │
│   (305) 555-0150  Patricia Morales   sign-up to approve / por aprobar  │
│   Customers sign in with the phone number alone in this demo (no code).│
│   En esta demo los clientes entran solo con el número de teléfono (sin │
│   código).                                                             │
│                                                                        │
│ Stop: press Ctrl+C in this window.   Detener: Ctrl+C en esta ventana.  │
└────────────────────────────────────────────────────────────────────────┘
```

Debajo del recuadro el programa recuerda que en esta demo la verificación en
dos pasos está apagada y que los mensajes que el sistema "envía" (textos y
correos) van apareciendo en esa misma ventana.

El navegador se abre solo con las dos aplicaciones. Si no se abre, escribe
las direcciones a mano:

- **IAS Team** (equipo): <http://localhost:5174>
- **IAS Florida** (clientes): <http://127.0.0.1:5173>

(La app de clientes usa `127.0.0.1` y la del equipo `localhost` a propósito: el
navegador guarda una sesión por cada nombre, así puedes tener las dos abiertas a
la vez en el mismo navegador sin que entrar en una te saque de la otra.)

La primera vez tarda entre 20 y 40 segundos. Las siguientes, unos 10.
**Deja esa ventana de la Terminal abierta** mientras uses las aplicaciones:
es la que las mantiene funcionando.

## 6. Entrar a IAS Team (la app del equipo)

Todas las cuentas de prueba usan la misma contraseña: **`IAS-Demo-Pass-2026`**.
Todas abren **en inglés**, que es el idioma por defecto de la aplicación; solo
Carlos tiene su perfil en español, para que veas la versión en español con una
cuenta real. Cualquiera cambia de idioma con el botón **EN / ES**.

| Cuenta                         | Quién es                          | Para qué sirve                                                                                                |
| ------------------------------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `carlos@demo.iasflorida.com`   | Carlos Ruiz, técnico (perfil en español) | La forma más rápida de entrar: solo contraseña. Ve sus trabajos del día, fotos, firmas, facturas en campo. |
| `mike@demo.iasflorida.com`     | Mike Johnson, técnico             | Igual que Carlos, en inglés.                                                                                  |
| `dispatch@demo.iasflorida.com` | Ana Morales, despacho             | Agenda, clientes, solicitudes, aprobar registros.                                                             |
| `owner@demo.iasflorida.com`    | Luis Herrera, dueño               | Todo, incluidos costos, márgenes, reportes, lista de precios y configuración.                                 |

**Verificación en dos pasos.** En la versión local está **desactivada**: todas
las cuentas entran solo con la contraseña, para que veas todo rápido. En la
versión real es **obligatoria para dueño y despacho**: la primera vez que entran,
la aplicación muestra un código QR que se escanea con Google Authenticator (o
Microsoft Authenticator, Authy, 1Password) y desde entonces pide el número de 6
dígitos que da la app del teléfono. Si quieres probarla en local, cualquier
cuenta puede activarla desde **Mi cuenta** dentro de IAS Team.

## 7. Entrar a IAS Florida (la app de los clientes)

En la versión real, los clientes entran con su número de teléfono y un **código
de 6 dígitos que les llega por mensaje de texto** (o por correo). En la versión
local **no hace falta el código**: entran solo con el número, y la propia app lo
dice ("Versión de prueba: no se envía ningún mensaje de texto ni correo").

1. En IAS Florida escribe el teléfono **305-555-0110** (María Rodríguez, una
   clienta con casa, equipos, visitas y facturas) y pulsa **Entrar**.
2. Entras directo, sin escribir nada más: no llega ningún SMS ni correo.

La app de clientes también abre en inglés. Con el botón **EN / ES** de arriba se
cambia a español, y ese idioma queda guardado en el perfil del cliente: sus
mensajes de texto y correos le llegan en el idioma que eligió.

También puedes probar con **305-555-0150** (Patricia Morales): es un registro
nuevo que está esperando aprobación. Verás la pantalla de "esperando
aprobación"; en IAS Team, con la cuenta de despacho, puedes aprobarla en
**Registros**.

Los mensajes que el sistema "enviaría" (recordatorios de visita, recibos, el
aviso de "el técnico va en camino", el código de entrada) aparecen en la ventana
de la Terminal, en gris. Así ves exactamente qué texto le llegaría a cada cliente.

## 8. Detener

En la ventana de la Terminal pulsa **Ctrl + C** (la tecla Control y la C a la
vez, también en Mac). Verás:

```
• Stopping…
✓ Stopped. See you next time!
```

Se apaga todo: las aplicaciones y la base de datos. Puedes cerrar la ventana.
Los datos de ejemplo (y lo que hayas cambiado) **se conservan** para la
próxima vez.

## 9. Volver a arrancar, empezar de cero, actualizar

- **Volver a arrancar:** abre la Terminal en la carpeta `ias-app` (pasos 3 y 5) y escribe `npm run local`. Esta vez tarda unos 10 segundos.
- **Empezar de cero** (borrar lo que cambiaste y recargar los datos de
  ejemplo): `npm run local -- --reset` (ojo: dos guiones, espacio, dos guiones).
- **Actualizar a la última versión:**
  - Si descargaste el ZIP: descarga el ZIP nuevo, descomprímelo y repite los
    pasos 3, 4 y 5 en la carpeta nueva. Puedes borrar la carpeta vieja.
  - Si usaste `git clone`: en la carpeta `ias-app`, con las aplicaciones
    detenidas (Ctrl+C), escribe `git pull` y luego `npm install` y
    `npm run local`. La base de datos local se actualiza sola al arrancar.
- **Sin abrir el navegador automáticamente:** `npm run local -- --no-open`.

## 10. Si algo falla

Cada error sale en inglés y debajo en español, con lo que hay que hacer. Los
casos más comunes:

| Lo que ves                                                                     | Qué pasa                                                                            | Qué hacer                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `This program needs Node.js 22 or newer`                                       | Node.js es viejo o no está instalado.                                               | Instala la versión LTS de <https://nodejs.org>, **cierra la Terminal, abre una nueva** y repite.                                                                                                                      |
| `npm: command not found` / `'npm' no se reconoce`                              | Node.js no quedó instalado o la Terminal era anterior a la instalación.             | Instala Node.js; abre una ventana nueva de Terminal.                                                                                                                                                                  |
| `The project's packages are not installed yet`                                 | Falta el paso `npm install`.                                                        | El programa ofrece instalarlos: responde `y` (sí). O ejecuta `npm install`.                                                                                                                                           |
| `Port 5174 (the IAS Team app) is already in use`                               | Algo ya usa ese "puerto": casi siempre otra copia de este programa en otra ventana. | Busca la otra ventana de Terminal y pulsa Ctrl+C ahí. Si no la encuentras, reinicia la computadora. O usa otro puerto: `npm run local -- --team-port 5274` (hay `--api-port`, `--client-port` y `--db-port` también). |
| `IAS Florida is already running in another Terminal window`                    | Ya está arrancado en otra ventana.                                                  | Usa esa ventana (el navegador funciona igual) o pulsa Ctrl+C allí.                                                                                                                                                    |
| Mac pregunta si permitir que **node** acepte conexiones de red                 | Es el cortafuegos de macOS; la aplicación solo escucha dentro de tu computadora.    | Pulsa **Permitir**. Si pulsaste "Denegar", funciona igual (solo usa `localhost`).                                                                                                                                     |
| Mac dice que no se puede abrir un programa de un desarrollador no identificado | Protección Gatekeeper sobre algún archivo descargado.                               | Preferencias del Sistema → Privacidad y seguridad → **Abrir de todas formas**, y repite `npm run local`.                                                                                                              |
| Windows: "Windows protegió su PC" o aviso del Firewall                         | Igual que en Mac.                                                                   | **Más información → Ejecutar de todas formas** / **Permitir acceso**.                                                                                                                                                 |
| El navegador dice que no puede conectar con `localhost:5174`                   | Las aplicaciones no están arrancadas o se detuvieron.                               | Mira la ventana de la Terminal: si no está el recuadro, ejecuta `npm run local` de nuevo.                                                                                                                             |
| `The local database did not start`                                             | Quedó algo a medias de una vez anterior, o el disco está lleno.                     | Vuelve a ejecutar `npm run local` (el programa limpia lo que quedó). Si sigue, `npm run local -- --reset`; como último recurso borra la carpeta `ias-app/.local` y arranca de nuevo.                                  |
| `api stopped unexpectedly` (o `worker`, `team`, `client`)                      | Una pieza se cerró sola. Las últimas líneas de su registro salen en pantalla.       | Vuelve a arrancar. Si se repite, manda la carpeta `ias-app/.local/local-launcher` (tiene los registros: `api.log`, `worker.log`, `team.log`, `client.log`) al equipo técnico.                                         |
| Pulsé Ctrl+C y no termina                                                      | Está cerrando las piezas en orden (hasta 10 segundos).                              | Espera. Si pulsas Ctrl+C otra vez, cierra todo a la fuerza.                                                                                                                                                           |

Dónde quedan las cosas, por si hace falta borrarlas o enviarlas: dentro de
`ias-app/.local/` están la base de datos local (`pg-embedded`) y los registros
(`local-launcher`). Esa carpeta no va a GitHub.

## 11. Modo Supabase: ver los datos reales

Normalmente la versión local usa datos de ejemplo que viven en tu computadora.
Con el **modo Supabase**, las mismas aplicaciones se conectan a la base de datos
**real** del negocio en Supabase (proyecto `nuxgncnfmuabxlgfsvvy`, ver
`docs/SUPABASE.md`), para ver y trabajar con los datos de verdad desde tu
computadora.

```bash
npm run local -- --supabase
```

- **Hace falta internet** y dos secretos del panel de Supabase, que el programa
  pide **la primera vez** (lo que escribes no se ve en pantalla):
  1. La **contraseña de la base de datos**: panel de Supabase → **Project
     Settings → Database**. Si no la tienes, ahí mismo está el botón **Reset
     database password** (después hay que ponerla también en Render).
  2. La llave **`service_role`**: **Project Settings → API → Project API keys →
     `service_role` → Reveal**. Es larga y empieza por `eyJ`.
  3. Opcional: las dos llaves de la aplicación del servidor
     (`APP_ENCRYPTION_KEY` y `APP_HMAC_KEY`, en Render → Environment). Con
     ellas, la verificación en dos pasos configurada en el servidor sirve
     también aquí. Si las omites (Enter), aquí se usan las llaves de tu
     computadora y tendrías que configurar la verificación de nuevo.
- Se guardan en el archivo privado `ias-app/apps/api/.env.supabase`
  (solo tu usuario puede leerlo; nunca va a GitHub). Para cambiarlos, borra
  ese archivo y vuelve a ejecutar el comando.
- **Los cambios son reales**: un cliente, un trabajo o una factura que crees
  aquí queda guardado en la base de datos del negocio. El recuadro lo recuerda
  en rojo: "Supabase: REAL data".
- Entras a IAS Team con **tu propia cuenta** (la del enlace de invitación), no
  con las de prueba. No hay datos de ejemplo.
- Los mensajes de texto y correos (incluidos los códigos de los clientes) **los
  envía el servidor**, no tu computadora: no aparecen en la ventana.
- `--reset` **no se permite** en este modo: el programa se niega, para que nadie
  pueda borrar la base de datos real por error.
- Si la base de datos está "por detrás" de la versión de la aplicación (faltan
  actualizaciones de estructura), el programa lo avisa y pregunta si aplicarlas
  (es lo mismo que hace un despliegue; no borra nada). Si respondes que no,
  arranca igual pero alguna pantalla puede fallar.
- Mensajes típicos y qué hacer:
  - `The database password was not accepted` → la contraseña está mal. Borra
    `apps/api/.env.supabase` y vuelve a ejecutar el comando (o restablece la
    contraseña en Supabase).
  - `Cannot reach the database: check your internet connection…` → sin
    internet, o el proyecto de Supabase está **pausado** (plan gratuito, una
    semana sin uso): abre el panel de Supabase y pulsa **Restore**.
  - `This database has no tables yet` → la base de datos nunca se preparó:
    lo hace el equipo técnico con `npm run db:provision` (ver
    `docs/OPERATIONS.md`, sección 3).

## 12. Resumen de un vistazo

```bash
cd ias-app          # entrar en la carpeta de la aplicación
npm install         # solo la primera vez (o después de actualizar)
npm run local       # arrancar; Ctrl+C para detener
npm run local -- --reset        # volver a los datos de ejemplo
npm run local -- --supabase     # conectarse a los datos reales
npm run local -- --help         # todas las opciones
```
