# Aislamiento multiempresa · Fase 3

La cartera (Workspace) es la frontera de autorización. El servidor resuelve la
conexión activa por ID y workspace, no según credenciales elegidas por el navegador.
Este es onboarding manual operado por Scisoftware, no Embedded Signup autoservicio.

## Modo estricto

Configurar en el gestor de secretos del hosting (p. ej. Vercel, solo servidor,
sin prefijo NEXT_PUBLIC) estas variables, con un array JSON por proveedor.
Los valores de ejemplo son ficticios, no claves válidas:

`CRM_WHATSAPP_CONNECTIONS_JSON`:

```json
[{"connectionId":"ID_CONEXION","workspaceId":"ID_CARTERA","phoneNumberId":"1000000000","wabaId":"2000000000","apiVersion":"v23.0","accessToken":"REEMPLAZAR","verifyToken":"REEMPLAZAR","appSecret":"REEMPLAZAR"}]
```

`CRM_EMAIL_CONNECTIONS_JSON`:

```json
[{"connectionId":"ID_CONEXION","workspaceId":"ID_CARTERA","address":"bandeja@example.test","apiKey":"REEMPLAZAR","webhookSecret":"REEMPLAZAR"}]
```

Agregar otro registro por conexión. El ID, workspace, número/WABA o dirección
deben coincidir con su conexión activa en PostgreSQL. Un WABA no puede pertenecer
a dos carteras; números y direcciones únicos. No se permite reutilizar el mismo
secreto/token entre carteras en este modo manual (cuentas y apps independientes). JSON inválido, registros duplicados
o incompletos se rechazan sin exponer secretos. Una variable con valor no vacío
(incluso `[]`) activa modo estricto: no hay fallback global si falta la conexión
ni si está deshabilitada. Las claves nunca se guardan en DB, UI, auditoría o Git.

## Alta y rotación manual

1. Identificar workspace y obtener autorización de su administrador. Obtener
   claves Meta/Resend con alcance limitado a su cuenta/número/dominio. El proveedor
   debe garantizar el alcance de la clave.
2. Registrar la conexión con scripts existentes: [WhatsApp](whatsapp-webhooks.md)
   y [email](email-inbox.md). Anotar solo connectionId y workspaceId. El alta
   WhatsApp bloquea el registro concurrente por WABA/número y rechaza reasignarlos
   a otra cartera. No ejecutar contra una base equivocada.
3. Actualizar el registro en el gestor de secretos del deployment, nunca en un
   archivo versionado. Configurar el callback Meta
   `/api/webhooks/whatsapp?connection=ID_CONEXION` y el callback Resend
   `/api/webhooks/email?connection=ID_CONEXION` con sus signing secrets. El query
   no es una clave ni sustituye la firma. Mapear y cambiar todos los callbacks
   existentes antes de activar modo estricto. La ruta Meta supone que los eventos
   de mensajes/status del callback corresponden al número registrado; los lotes
   con otro número/WABA se rechazan íntegros. Para WABA multi-número validar el
   routing y soporte real de callbacks en Meta antes de habilitarla.
4. Redeploy y realizar smoke en staging solo con autorización y datos de prueba.
   Rotar el secreto y redeploy; coordinar la rotación de firmas con el proveedor.
   Para revocar, deshabilitar la conexión en DB y retirar el registro.

## Garantías y límites

- Catálogo, campañas, respuestas de Bandeja y descarga de imágenes usan las
  credenciales de su conexión. Un webhook Meta verifica firma sobre bytes
  originales (máximo 2 MB), challenge, WABA y número. Resend verifica Svix y coteja
  destinatario tanto en el evento firmado como en el mensaje consultado. El modo
  estricto no hace fan-out a otras carteras aunque haya múltiples destinatarios;
  la auditoría se deduplica por conexión.
- Sin registro se conserva modo legado: envío Meta exige IDs globales exactos;
  recepción Meta y email usan secretos globales y email legado distribuye por
  destinatario de la cuenta compartida. No vender ese modo como aislamiento de
  credenciales. No se requiere migración de esquema.
- No hay selector multi-número, vault separado por tenant, RLS nueva ni alta
  autoservicio. El administrador de hosting sigue siendo de confianza. El
  servicio de invitaciones de plataforma es independiente de email inbound.
- Falta verificar configuración y callbacks reales de Meta, Resend, Neon Auth y
  Vercel; las pruebas no representan un despliegue de producción.

## QA

`npm run test:multiempresa` usa una base desechable (ver [QA](qa.md)) y también
forma parte de `npm run test:qa`. Usa dos carteras, contactos con el mismo
teléfono/email, grupos seleccionados, casos, invitaciones, campañas, catálogo,
respuestas, webhooks firmados, archivos privados y replays. Peticiones externas
interceptadas con credenciales ficticias; no hay mensajes ni archivos reales.
