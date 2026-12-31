import { timingSafeEqual } from "node:crypto";
import { registryEnabled, WHATSAPP_REGISTRY } from "@/lib/connection-registry";
import { getScopedWhatsAppWebhook, type WhatsAppWebhookScope } from "@/lib/whatsapp/connection-config";
import { parseWhatsAppWebhookPayload } from "@/lib/whatsapp/webhook-types";
import { getWhatsAppWebhookConfiguration } from "@/lib/whatsapp/webhook-config";
import { processWhatsAppWebhookPayload } from "@/lib/whatsapp/webhook-service";
import { verifyWhatsAppWebhookSignature } from "@/lib/whatsapp/webhook-signature";

type WebhookProcessor = typeof processWhatsAppWebhookPayload;
const MAX_WEBHOOK_BYTES = 2_000_000;

async function readWebhookBytes(request: Request) {
  if (Number(request.headers.get("content-length")) > MAX_WEBHOOK_BYTES) throw new Error("Payload too large");
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_WEBHOOK_BYTES) {
          await reader.cancel();
          throw new Error("Payload too large");
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
  }
  return Buffer.concat(chunks, size);
}

function verifyTokenMatches(actual: string | null, expected: string) {
  const a = Buffer.from(actual ?? ""), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function maskIdentifier(value: string | null) {
  if (!value) return null;
  return value.length <= 6 ? "***" : `${value.slice(0, 3)}…${value.slice(-3)}`;
}

function abbreviatedMessageId(value: string | null) {
  if (!value) return null;
  return `${value.slice(0, 10)}…`;
}

export function createWhatsAppWebhookHandlers(options: {
  environment?: NodeJS.ProcessEnv;
  processPayload?: WebhookProcessor;
  logger?: Pick<Console, "info" | "error">;
} = {}) {
  const environment = options.environment ?? process.env;
  const processPayload = options.processPayload ?? processWhatsAppWebhookPayload;
  const logger = options.logger ?? console;

  async function configurationFor(request: Request): Promise<{ verifyToken: string; appSecret: string; scope?: WhatsAppWebhookScope }> {
    const ids = new URL(request.url).searchParams.getAll("connection");
    if (registryEnabled(WHATSAPP_REGISTRY, environment)) {
      if (ids.length !== 1) throw new Error("Connection required");
      return getScopedWhatsAppWebhook(ids[0], environment);
    }
    if (ids.length) throw new Error("Scoped connection unavailable");
    return getWhatsAppWebhookConfiguration(environment);
  }

  async function GET(request: Request) {
    let configuration;
    try {
      configuration = await configurationFor(request);
    } catch {
      logger.error("WhatsApp webhook configuration is incomplete.");
      return new Response("Webhook no configurado.", { status: registryEnabled(WHATSAPP_REGISTRY, environment) ? 403 : 500 });
    }

    const searchParams = new URL(request.url).searchParams;
    const mode = searchParams.get("hub.mode");
    const verifyToken = searchParams.get("hub.verify_token");
    const challenge = searchParams.get("hub.challenge");

    if (mode !== "subscribe" || !verifyTokenMatches(verifyToken, configuration.verifyToken) || challenge === null) {
      return new Response("Forbidden", { status: 403 });
    }

    return new Response(challenge, {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  async function POST(request: Request) {
    let configuration;
    try {
      configuration = await configurationFor(request);
    } catch {
      logger.error("WhatsApp webhook configuration is incomplete.");
      return Response.json({ error: "Webhook no configurado." }, { status: registryEnabled(WHATSAPP_REGISTRY, environment) ? 403 : 500 });
    }

    let rawBody: Uint8Array;
    try { rawBody = await readWebhookBytes(request); }
    catch { return Response.json({ error: "Payload demasiado grande." }, { status: 413 }); }
    const signature = request.headers.get("x-hub-signature-256");
    if (!verifyWhatsAppWebhookSignature(rawBody, signature, configuration.appSecret)) {
      return Response.json({ error: "Firma inválida." }, { status: 401 });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(rawBody));
    } catch {
      return Response.json({ error: "Payload JSON inválido." }, { status: 400 });
    }

    try {
      const scope = configuration.scope;
      if (scope) {
        const events = parseWhatsAppWebhookPayload(payload);
        // Ignore non-routable WABA notifications, but never accept a message/status for another number.
        if (events.some((event) => event.wabaId !== scope.wabaId ||
          (event.kind !== "unsupported" || event.phoneNumberId !== null) && event.phoneNumberId !== scope.phoneNumberId)) {
          return Response.json({ error: "Evento fuera de la conexión." }, { status: 403 });
        }
      }
      const results = await processPayload(payload, { scope });
      for (const result of results) {
        logger.info("WhatsApp webhook processed.", {
          eventType: result.eventType,
          phoneNumberId: maskIdentifier(result.phoneNumberId),
          providerMessageId: abbreviatedMessageId(result.providerMessageId),
          duplicate: result.duplicate,
          handled: result.handled,
        });
      }
      return Response.json({ received: true }, { status: 200 });
    } catch {
      logger.error("WhatsApp webhook persistence failed.");
      return Response.json({ error: "No se pudo persistir el webhook." }, { status: 500 });
    }
  }

  return { GET, POST };
}
