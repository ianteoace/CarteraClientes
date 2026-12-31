import { persistWhatsAppWebhookEvent, type WhatsAppWebhookProcessResult } from "@/lib/whatsapp/webhook-repository";
import { parseWhatsAppWebhookPayload } from "@/lib/whatsapp/webhook-types";
import { processInboundImage } from "@/lib/whatsapp/image-attachment-service";
import { registryEnabled, WHATSAPP_REGISTRY } from "@/lib/connection-registry";
import type { WhatsAppWebhookScope } from "@/lib/whatsapp/connection-config";

export type WhatsAppWebhookPersister = (
  event: ReturnType<typeof parseWhatsAppWebhookPayload>[number],
  receivedAt: Date,
  scope?: WhatsAppWebhookScope,
) => Promise<WhatsAppWebhookProcessResult>;

export async function processWhatsAppWebhookPayload(
  payload: unknown,
  options: {
    receivedAt?: Date;
    persist?: WhatsAppWebhookPersister;
    processImage?: typeof processInboundImage;
    scope?: WhatsAppWebhookScope;
  } = {},
) {
  const receivedAt = options.receivedAt ?? new Date();
  const persist = options.persist ?? persistWhatsAppWebhookEvent;
  const scope = options.scope;
  if (!scope && registryEnabled(WHATSAPP_REGISTRY)) throw new Error("Webhook connection required");
  const parsed = parseWhatsAppWebhookPayload(payload);
  if (scope && parsed.some((event) => event.wabaId !== scope.wabaId ||
      (event.kind !== "unsupported" || event.phoneNumberId !== null) && event.phoneNumberId !== scope.phoneNumberId)) {
    throw new Error("Webhook outside connection");
  }
  const events = scope ? parsed.filter((event) => event.phoneNumberId === scope.phoneNumberId) : parsed;
  const results: WhatsAppWebhookProcessResult[] = [];

  for (const event of events) {
    const scopedEvent = scope ? { ...event, eventKey: `connection:${scope.connectionId}:${event.eventKey}` } : event;
    const result = await persist(scopedEvent, receivedAt, scope);
    results.push(result);
    // DB persistence has committed. No transaction is held during network/storage IO.
    // This runs for duplicate events too, so FAILED/expired PROCESSING media can resume.
    if (result.handled && event.kind === "message" && event.messageType === "IMAGE" && event.phoneNumberId) {
      await (options.processImage ?? processInboundImage)(event.providerMessageId, event.phoneNumberId, { scope });
    }
  }

  return results;
}
