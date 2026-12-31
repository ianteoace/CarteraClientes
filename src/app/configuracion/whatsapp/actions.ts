"use server";

import { WorkspacePermission } from "@prisma/client";
import { AuthorizationError, getAuthorizationContext, requirePermission } from "@/lib/authorization";
import {
  WhatsAppCloudApiClient,
  WhatsAppApiError,
  WhatsAppInputError,
} from "@/lib/whatsapp/client";
import { PhoneNormalizationError } from "@/lib/phone";
import { WhatsAppConfigurationError } from "@/lib/whatsapp/config";
import { getConfiguredWhatsAppConnections } from "@/lib/whatsapp/connection-config";

export type WhatsAppTestResult =
  | { success: true; messageId: string; to: string }
  | {
      success: false;
      error: string;
      httpStatus?: number;
      metaCode?: number;
    };

export async function sendWhatsAppTestAction(formData: FormData): Promise<WhatsAppTestResult> {
  let workspaceId: string;
  try {
    const context = await getAuthorizationContext();
    requirePermission(context, WorkspacePermission.WORKSPACE_SETTINGS_EDIT);
    workspaceId = context.workspaceId;
  } catch (error) {
    return { success: false, error: error instanceof AuthorizationError ? error.message : "No tenés acceso a esta cartera." };
  }
  const type = String(formData.get("type") ?? "template");
  const to = String(formData.get("to") ?? "");

  if (type !== "template" && type !== "text") {
    return { success: false, error: "Seleccioná un tipo de mensaje válido." };
  }

  try {
    const configured = await getConfiguredWhatsAppConnections(workspaceId);
    // The old form has no connection selector. Do not guess when more than one is configured.
    if (configured.length !== 1) return { success: false, error: "Debe haber exactamente una conexión WhatsApp configurada en esta cartera." };
    const client = new WhatsAppCloudApiClient(configured[0].configuration);
    const result =
      type === "text"
        ? await client.sendTextMessage({
            to,
            text: String(formData.get("text") ?? ""),
          })
        : await client.sendTemplateMessage({
            to,
            templateName: String(formData.get("templateName") ?? ""),
            languageCode: String(formData.get("languageCode") ?? ""),
          });

    return { success: true, messageId: result.messageId, to: result.to };
  } catch (error) {
    if (error instanceof WhatsAppApiError) {
      return {
        success: false,
        error: "Meta rechazó la solicitud.",
        httpStatus: error.httpStatus,
        metaCode: error.metaCode,
      };
    }

    if (
      error instanceof WhatsAppConfigurationError ||
      error instanceof PhoneNormalizationError ||
      error instanceof WhatsAppInputError
    ) {
      return { success: false, error: error.message };
    }

    return {
      success: false,
      error: "No se pudo conectar con WhatsApp Cloud API. Intentá nuevamente.",
    };
  }
}
