# Demo comercial (fase 4)
 
Demostración interactiva e independiente del despliegue de producción. Replica el recorrido comercial del CRM, pero no ejecuta sus servicios Next/Prisma ni integra Meta, Resend o Neon Auth. No es un piloto real y no debe recibir datos reales.
 
## Cómo levantarla
- Servir `demo/public` como sitio estático, por ejemplo `python -m http.server 4173 --directory demo/public`, y abrir http://localhost:4173.
- No necesita dependencias, base de datos, credenciales, configuración de proveedores ni cambios en el CRM.
- `npm run test:demo-ui` verifica sintaxis y 7 pruebas de lógica. La CI del CRM agrega ese chequeo al job Quality.
- Los cambios se guardan en sessionStorage dentro de la pestaña; Reiniciar restaura datos ficticios. No hay red, envío real ni API.

## Guion (3–5 minutos)
1. Iniciar recorrido, abrir Lucía Herrera (Restaurante Ejemplo): ficha, empresa, grupo, autorización.
2. Abrir conversación WhatsApp y escribir una respuesta simulada.
3. Crear un pedido desde la conversación (6 cajas × $12.500 = $75.000). Mostrar vínculo, confirmación, preparación, listo y completado; marcar pago.
4. Crear un ticket desde una conversación y resolverlo. Mostrar actividad.
5. Preparar y simular campaña por grupo; mostrar que solo se consideran autorizados y que una revocación antes de simular impide el envío. Cerrar con el tablero.

## Alcance
Dataset: seis contactos ficticios, cuatro conversaciones, tres pedidos, dos tickets y una campaña. Email solo lectura, WhatsApp y campañas íntegramente simulados. El sitio permite explorar cada módulo y repetir la demo desde cero. No se implementa autenticación, persistencia de servidor, recepción de webhooks ni manejo de credenciales. El piloto real requiere integración de los PR #1–#3, staging aislado, validación de proveedores y autorización.
