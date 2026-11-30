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

17. **Logotipo oficial:** el del banner no coincide con el de la web, la camioneta y los uniformes. La app usa un logotipo provisional fácil de cambiar.

## Cuentas que necesita el dueño (para publicar)

- **Stripe** (pagos con tarjeta y banco, cobro automático de Deep Freeze).
- **Twilio** (mensajes de texto) con registro A2P 10DLC del número.
- **Proveedor de correo** (SMTP: Postmark, Amazon SES, Resend...).
- **Cloudflare R2** (fotos, firmas y copias de seguridad).
- **Servidor** (Render, Railway o Fly.io) y **base de datos** (Neon o Supabase).
- **Apple Developer** ($99/año) y **Google Play Console** ($25 una vez) para publicar las apps y enviar notificaciones.

## Repositorio

18. El código está dentro del repositorio público de la página web (carpeta `ias-app/`). No contiene contraseñas ni claves, pero **recomendamos moverlo a un repositorio privado** antes de publicar.
