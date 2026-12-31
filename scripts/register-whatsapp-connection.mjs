import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const workspaceId = process.argv[2]?.trim();
  const wabaId = process.env.WHATSAPP_WABA_ID?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const displayPhoneNumber = process.env.WHATSAPP_DISPLAY_PHONE_NUMBER?.trim() || null;

  if (!workspaceId) throw new Error("Indicá el workspaceId explícitamente como primer argumento.");
  if (!wabaId || !phoneNumberId || !/^\d+$/.test(wabaId) || !/^\d+$/.test(phoneNumberId)) {
    throw new Error("Faltan WHATSAPP_WABA_ID o WHATSAPP_PHONE_NUMBER_ID.");
  }

  const { connection, workspace } = await prisma.$transaction(async (transaction) => {
    // Lock both identifiers to prevent two simultaneous registrations crossing tenants.
    for (const key of [`wa-phone:${phoneNumberId}`, `wa-waba:${wabaId}`].sort()) {
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    }
    const workspace = await transaction.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, name: true } });
    if (!workspace) throw new Error("El Workspace indicado no existe.");
    const foreign = await transaction.whatsAppConnection.findFirst({
      where: { workspaceId: { not: workspaceId }, OR: [{ phoneNumberId }, { wabaId }] }, select: { id: true },
    });
    if (foreign) throw new Error("El teléfono o WABA ya pertenece a otro Workspace.");
    const connection = await transaction.whatsAppConnection.upsert({
      where: { phoneNumberId },
      create: { workspaceId, wabaId, phoneNumberId, displayPhoneNumber, status: "ACTIVE" },
      update: { wabaId, displayPhoneNumber, status: "ACTIVE" },
      select: { id: true, workspaceId: true, status: true },
    });
    return { connection, workspace };
  });

  console.log(JSON.stringify({
    registered: true,
    connectionId: connection.id,
    workspaceId: connection.workspaceId,
    workspaceName: workspace.name,
    status: connection.status,
  }));
}

main()
  .catch((error) => {
    // Prisma errors may include database connection details.
    console.error(error instanceof Error && ["El Workspace indicado no existe.", "El teléfono o WABA ya pertenece a otro Workspace.", "Indicá el workspaceId explícitamente como primer argumento.", "Faltan WHATSAPP_WABA_ID o WHATSAPP_PHONE_NUMBER_ID."].includes(error.message)
      ? error.message : "No se pudo registrar la conexión.");
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
