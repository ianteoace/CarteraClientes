# QA aislada y CI

El workflow `CRM CI` corre en pull requests a `main`, pushes a `main` y manualmente. Usa Node 24, `npm ci` con lockfile y dos jobs independientes:

- Quality: test del guard de QA, ESLint, generación de tipos Next.js, TypeScript y build.
- Integración: un servicio PostgreSQL 16 descartable en el runner; aplica las migraciones existentes con `prisma migrate deploy` y ejecuta las siete suites con `npm run test:qa` (incluye las ramas de pruebas DB de inbox/webhooks).

No requiere secretos de GitHub, Neon, Vercel, Meta ni Resend. Las credenciales y URL de auth del workflow son ficticias; no hay smoke real, despliegue ni envío de mensajes. Las suites usan fixtures y clientes simulados. CI no verifica la autenticación real de Neon Auth ni los servicios externos.

## Ejecutar localmente

Usá una base **exclusiva de QA**, nunca Production, Preview con datos reales ni un túnel a una base productiva. Los tests escriben fixtures y los eliminan. Ejemplo con un PostgreSQL local nuevo:

```bash
export CRM_QA_DB_HOST=127.0.0.1
export CRM_QA_DB_NAME=crm_qa
export DATABASE_URL='postgresql://qa:TU_CLAVE_LOCAL@127.0.0.1:5432/crm_qa?schema=public'
export DATABASE_URL_UNPOOLED="$DATABASE_URL"
npm ci
npm run test:qa:guard
npm run qa:validate-db
npm exec -- prisma migrate deploy
npm run test:qa
```

`CRM_QA_DB_PORT` permite otro puerto (5432 por defecto). En Windows podés establecer las mismas variables en PowerShell o en un archivo local ignorado, y cargarlo explícitamente con Node. No guardar credenciales en Git.

Para una rama Neon independiente de QA, declarar su host, puerto y nombre exactos, configurar ambas URL directas a esa misma base y establecer `CRM_QA_ALLOW_REMOTE=1` de forma explícita en el entorno local. Antes de correr migraciones o tests, comprobar desde la consola del proveedor que sea realmente una rama descartable y que no contenga datos reales. El guard reduce errores de configuración, no puede certificar el aislamiento de una base remota. En CI no se permite optar por una base remota.

Los runners con integración requieren el guard antes de crear fixtures; `test:inbox` y `test:whatsapp-webhooks` pueden ejecutar únicamente sus casos sin DB si no se activan `INBOX_DB_QA=1` y `WHATSAPP_WEBHOOK_DB_QA=1`. El agregador activa ambas flags. Los procesos hijos eliminan credenciales reales conocidas de proveedores y usan `MESSAGE_PROVIDER=mock`.

Para pruebas de WhatsApp, campañas e email reales, seguir los smoke checks documentados, fuera del CI y con autorización independiente. No ejecutar un smoke en una prueba automática.
