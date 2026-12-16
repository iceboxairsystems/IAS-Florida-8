# Demo privada en Render (prueba con el equipo)

Guía para publicar una copia de prueba de las dos apps, con datos ficticios, que
cuatro personas pueden abrir desde cualquier lugar en el móvil o el ordenador.
Se crea desde el panel de Render con el archivo `render.yaml` de la raíz del
repositorio. No hace falta dar ninguna clave de API a nadie.

**No es la versión real.** No toca Supabase ni datos reales, no envía mensajes
de texto ni correos, no cobra nada. La configuración real de producción está en
`ias-app/infra/render.yaml` y este archivo no la crea ni la cambia.

## Qué se crea (todo en el plan gratuito de Render)

| Recurso | Qué es |
|---|---|
| `ias-demo-db` | Base de datos PostgreSQL gratuita, solo para la demo. Cerrada a internet. Render la borra a los 30 días. |
| `ias-demo-team` | IAS Team (oficina y técnicos) con su API en la misma dirección, y el trabajador de fondo. Carga los datos de ejemplo la primera vez. |
| `ias-demo-client` | IAS Florida (clientes) con su API en la misma dirección. |

Cada app y sus peticiones usan una sola dirección, así que las sesiones
funcionan sin relajar ninguna protección de las cookies. Las dos apps comparten
la base de datos y las fotos.

## Protección

- **Código de acceso** (`DEMO_GATE_SECRET`): antes de ver cualquier página,
  archivo o dato, las dos apps piden este código. Solo la comprobación de salud
  de Render responde sin él. Mínimo 12 caracteres.
- **Contraseña de las cuentas de prueba** (`SEED_DEMO_PASSWORD`): la de las
  cuatro cuentas del equipo. Debe tener 12 caracteres o más, no ser una
  contraseña común y no contener nombres ni correos de la demo (por ejemplo, no
  puede llevar "demo", "owner" ni "Luis Herrera").
- Los dos valores se escriben en el panel de Render y no están en el
  repositorio. Si falta el código, los servicios no arrancan. Si falta la
  contraseña o es débil, la demo no se carga.
- Las claves de cifrado las genera Render solo (`DEMO_KEY_SEED`); nadie las
  escribe ni las ve.
- La contraseña de la versión local que aparece en `LOCAL.md` **no sirve** en
  esta demo.

## Pasos en el panel de Render

1. **New → Blueprint**, elige el repositorio `IAS-Florida-8` y la rama
   `claude/gracious-thompson-e1q3fe`. Render encuentra `render.yaml` en la raíz.
2. Render pide tres valores:
   - `DEMO_GATE_SECRET` de **ias-demo-team** y `DEMO_GATE_SECRET` de
     **ias-demo-client**: escribe **el mismo código** en los dos.
   - `SEED_DEMO_PASSWORD` de **ias-demo-team**: la contraseña de las cuentas.
3. Pulsa **Apply**. La primera construcción tarda unos 10 a 15 minutos por
   servicio. Cuando los dos estén en verde ("Live"), la demo está lista.
4. Las direcciones aparecen arriba en cada servicio, normalmente
   `https://ias-demo-team.onrender.com` y `https://ias-demo-client.onrender.com`.
   Si Render añadió letras al nombre, usa las que muestre el panel.

El despliegue automático está apagado. Para publicar un cambio nuevo de la
rama: en cada servicio, **Manual Deploy → Deploy latest commit**.

## Cómo entra cada persona

Abre la dirección, escribe el código de acceso y pulsa **Enter · Entrar**. El
navegador lo recuerda 7 días.

| Rol | App | Cómo entra |
|---|---|---|
| Dueño (demo) | IAS Team | `owner@demo.iasflorida.com` + la contraseña de las cuentas |
| Oficina | IAS Team | `dispatch@demo.iasflorida.com` + la misma contraseña |
| Técnico | IAS Team | `mike@demo.iasflorida.com` + la misma contraseña (o `carlos@…`, en español) |
| Cliente | IAS Florida | Teléfono **305-555-0110** (María Rodríguez) y **Sign in / Entrar** |

En esta demo no hay verificación en dos pasos ni códigos por SMS: la app de
clientes lo dice en pantalla ("Test version: no text message or email is
sent"). Cada persona usa su propio navegador o móvil, así que las cuatro
sesiones conviven sin cerrarse unas a otras.

**Cómo compartirlo:** manda las dos direcciones por un canal, y el código de
acceso y la contraseña por otro privado (por ejemplo, en persona o en un
mensaje aparte). No publiques el código en grupos abiertos.

## Recorrido sugerido para las cuatro personas

1. **Cliente** (IAS Florida): Request a visit → describe el problema → Send.
2. **Oficina** (IAS Team → Requests): abre la solicitud, crea el trabajo para
   hoy y asígnalo a Mike.
3. **Técnico** (IAS Team en el móvil → My day): On my way → Start →
   presupuesto desde la lista de precios → Send.
4. **Cliente**: Billing → aprueba y firma el presupuesto.
5. **Técnico**: Complete job → cobra en efectivo o cheque.
6. **Dueño** (IAS Team): Invoices, Today y Reports muestran la factura pagada.

El pago con tarjeta no funciona en la demo (no hay Stripe); efectivo y cheque
sí. Los mensajes que la app enviaría quedan en el registro del servicio
(Logs), no le llegan a nadie.

## Límites del plan gratuito

- Cada servicio se duerme tras 15 minutos sin uso. La primera visita después
  tarda alrededor de un minuto en cargar; luego va normal.
- La base de datos gratuita dura 30 días. Render solo permite una base
  gratuita por cuenta: si ya tienes otra, el Blueprint fallará al crearla.
- 512 MB de memoria por servicio; suficiente para cuatro personas.

## Cuando termine la prueba

En el panel, borra el Blueprint y sus tres recursos (o suspéndelos). No queda
nada más fuera de Render.

## Qué solo se puede comprobar en Render

Todo lo demás se ensayó en local con el mismo arranque, la misma compilación,
HTTPS y cuatro navegadores a la vez (`node scripts/demo-hosted-rehearsal.cjs`).
En Render falta ver:

- Que el panel acepta el Blueprint tal cual (nombres de servicio libres, una
  sola base gratuita en la cuenta).
- Que la construcción Docker termina dentro de los límites del plan gratuito.
- Las direcciones reales: si Render añade letras a los nombres, los enlaces
  entre apps (por ejemplo, el de un QR impreso) apuntan a la otra app por su
  nombre esperado. Se corrige poniendo `DEMO_OTHER_APP_URL` en cada servicio con
  la dirección exacta de la otra app.
- La espera al despertar tras 15 minutos sin uso.
