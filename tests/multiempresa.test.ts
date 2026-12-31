import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { Webhook } from "svix";
import { GroupScopeMode, WorkspaceRole, type Workspace } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { grantMemberGroupAccess, type AuthorizationContext } from "@/lib/authorization";
import { getEffectivePermissions } from "@/lib/permission-presets";
import { createClient, getClientDetails, listClients, updateClientAuthorization } from "@/lib/client-repository";
import { addClientsToGroup, createGroup, getGroupDetails } from "@/lib/group-repository";
import { createManualCampaign, getCampaignDetails, markCampaignReady } from "@/lib/campaign-repository";
import { getCampaignMetaAvailability, getCampaignTemplateCatalog } from "@/lib/campaign-template-service";
import { sendCampaign } from "@/lib/campaign-send-service";
import { createCase, getCaseById } from "@/lib/case-service";
import { createWorkspaceInvitation, listWorkspaceInvitations, revokeWorkspaceInvitation } from "@/lib/invitation-repository";
import { getConversationDetails, linkConversationContact } from "@/lib/conversation-repository";
import { getConversationAttachment } from "@/lib/whatsapp/image-attachment-repository";
import { createWhatsAppWebhookHandlers } from "@/lib/whatsapp/webhook-handler";
import { processWhatsAppWebhookPayload } from "@/lib/whatsapp/webhook-service";
import { processInboundImage } from "@/lib/whatsapp/image-attachment-service";
import { sendConversationReply } from "@/lib/whatsapp/conversation-send-service";
import { WhatsAppCloudApiClient } from "@/lib/whatsapp/client";
import { resolveWhatsAppConnection, getScopedWhatsAppWebhook } from "@/lib/whatsapp/connection-config";
import { createEmailWebhookHandler } from "@/lib/email-inbound/webhook-handler";
import { getEmailConnections } from "@/lib/email-connection-repository";

const run = randomUUID();
const pass = (name: string) => console.log(`PASS multiempresa: ${name}`);
const ids: string[] = [];
const secretKeys = ["CRM_WHATSAPP_CONNECTIONS_JSON", "CRM_EMAIL_CONNECTIONS_JSON", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_WABA_ID", "WHATSAPP_API_VERSION", "WHATSAPP_WEBHOOK_VERIFY_TOKEN", "META_APP_SECRET", "RESEND_INBOUND_API_KEY", "RESEND_INBOUND_WEBHOOK_SECRET"];
const oldEnv = Object.fromEntries(secretKeys.map((key) => [key, process.env[key]]));
const realFetch = globalThis.fetch;
const logger = { info() {}, error() {} };
const sharedPhone = "5491100000001";
const sharedEmail = "persona@example.test";
const image = Buffer.from([255, 216, 255, 224, 0, 1, 255, 217]);
const imageId = "987654321";
const stamp = () => String(Math.floor(Date.now() / 1000));

async function context(workspace: Workspace, role: WorkspaceRole = "OWNER", groupScopeMode: GroupScopeMode = "ALL"): Promise<AuthorizationContext> {
  const userId = `qa-tenant-${randomUUID()}`;
  const member = await prisma.workspaceMember.create({ data: { workspaceId: workspace.id, userId, role, groupScopeMode } });
  return { workspace, workspaceId: workspace.id, userId, memberId: member.id, role, groupScopeMode, permissions: getEffectivePermissions(role, []) } as AuthorizationContext;
}

async function main() {
  try {
    const a = await prisma.workspace.create({ data: { name: `QA tenant A ${run}` } }); ids.push(a.id);
    const b = await prisma.workspace.create({ data: { name: `QA tenant B ${run}` } }); ids.push(b.id);
    const contexts = await Promise.all([context(a), context(b)]);
    const [ownerA, ownerB] = contexts;
    await prisma.workspaceModule.createMany({ data: ids.flatMap(workspaceId => ["CAMPAIGNS", "INBOX"].map(key => ({ workspaceId, key, enabled: true }))) });
    const input = { name: "Mismo contacto", phone: sharedPhone, email: sharedEmail, company: "", notes: "", optIn: true };
    const [clientA, clientB] = await Promise.all(contexts.map(owner => createClient(owner, input)));
    const [groupA, groupB] = await Promise.all(contexts.map(owner => createGroup(owner, { name: "Grupo", description: "" })));
    await addClientsToGroup(ownerA, groupA.id, [clientA.id]);
    await addClientsToGroup(ownerB, groupB.id, [clientB.id]);
    assert.equal((await listClients(ownerA)).length, 1);
    assert.equal(await getClientDetails(ownerA, clientB.id), null);
    assert.equal(await getGroupDetails(ownerB, groupA.id), null);
    await assert.rejects(addClientsToGroup(ownerA, groupA.id, [clientB.id]));
    await assert.rejects(updateClientAuthorization(ownerA, clientB.id, false));
    assert.equal((await prisma.client.findUniqueOrThrow({ where: { id: clientB.id } })).optIn, true);
    const scoped = await context(a, "AGENT", "SELECTED");
    const scopedContact = await createClient(ownerA, { ...input, name: "No asignado", phone: "5491100000002" });
    await prisma.$transaction(t => grantMemberGroupAccess(t, scoped.memberId, groupA.id));
    assert.deepEqual((await listClients(scoped)).map(c => c.id), [clientA.id]);
    assert.equal(await getClientDetails(scoped, scopedContact.id), null);
    pass("contacts, groups, selected permissions and cross-tenant mutation");

    const caseA = await createCase(ownerA, { type: "TICKET", title: "Caso A", contactId: clientA.id });
    const caseB = await createCase(ownerB, { type: "TICKET", title: "Caso B", contactId: clientB.id });
    assert.equal(caseA.number, caseB.number, "Each workspace has its own sequence");
    assert.equal(await getCaseById(ownerB, caseA.id), null);
    await assert.rejects(createCase(ownerA, { type: "TICKET", title: "Forbidden", contactId: clientB.id }));
    const inv = await createWorkspaceInvitation(ownerA, { email: "invited@example.test", role: "AGENT", groupScopeMode: "SELECTED", groupIds: [groupA.id] }, "owner@example.test");
    assert.equal((await listWorkspaceInvitations(ownerB)).length, 0);
    await assert.rejects(revokeWorkspaceInvitation(ownerB, inv.invitation.id));
    await assert.rejects(createWorkspaceInvitation(ownerA, { email: "other@example.test", role: "AGENT", groupScopeMode: "SELECTED", groupIds: [groupB.id] }, "owner@example.test"));
    pass("cases, per-tenant numbering, invitations and group scope");

    const nums = Date.now().toString();
    const wa = await Promise.all(ids.map((workspaceId, i) => prisma.whatsAppConnection.create({ data: { workspaceId, phoneNumberId: nums + i + "1", wabaId: nums + i + "2" } })));
    const email = await Promise.all(ids.map((workspaceId, i) => prisma.emailConnection.create({ data: { workspaceId, provider: "RESEND", address: `tenant-${i}-${run}@example.test` } })));
    const waEntries = wa.map((c, i) => ({ connectionId: c.id, workspaceId: c.workspaceId, phoneNumberId: c.phoneNumberId, wabaId: c.wabaId, apiVersion: "v23.0", accessToken: `qa-meta-${i}-${run}`, verifyToken: `qa-verify-${i}-${run}`, appSecret: `qa-sign-${i}-${run}` }));
    const emailEntries = email.map((c, i) => ({ connectionId: c.id, workspaceId: c.workspaceId, address: c.address, apiKey: `qa-email-${i}-${run}`, webhookSecret: `whsec_${Buffer.from(`qa-${i}-${run}`).toString("base64")}` }));
    const setWa = (entries: unknown) => { process.env.CRM_WHATSAPP_CONNECTIONS_JSON = JSON.stringify(entries); };
    const setEmail = (entries: unknown) => { process.env.CRM_EMAIL_CONNECTIONS_JSON = JSON.stringify(entries); };
    setWa(waEntries); setEmail(emailEntries);
    // A legacy credential is intentionally present. It must never be used in strict mode.
    Object.assign(process.env, { WHATSAPP_ACCESS_TOKEN: "qa-legacy", WHATSAPP_PHONE_NUMBER_ID: wa[1].phoneNumberId, WHATSAPP_WABA_ID: wa[1].wabaId, WHATSAPP_API_VERSION: "v23.0", WHATSAPP_WEBHOOK_VERIFY_TOKEN: "qa-legacy", META_APP_SECRET: "qa-legacy", RESEND_INBOUND_API_KEY: "qa-legacy", RESEND_INBOUND_WEBHOOK_SECRET: emailEntries[0].webhookSecret });
    const posts: { tenant: number; type: string }[] = [];
    const catalogCalls: number[] = [], downloads: number[] = [], emailCalls: number[] = [];
    const emailRaw = new Map<string, Record<string, unknown>>();
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const auth = new Headers(init?.headers).get("Authorization");
      if (url.hostname === "graph.facebook.com") {
        if (url.pathname.endsWith("/message_templates")) {
          const i = waEntries.findIndex(e => url.pathname === `/v23.0/${e.wabaId}/message_templates`);
          assert.ok(i >= 0); assert.equal(auth, `Bearer ${waEntries[i].accessToken}`); catalogCalls.push(i);
          return Response.json({ data: [{ id: `tpl-${i}`, name: `tenant_${i}`, language: "es_AR", category: "MARKETING", status: "APPROVED", components: [{ type: "BODY", text: `Hola empresa ${i}` }] }] });
        }
        if (url.pathname.endsWith("/messages")) {
          const i = waEntries.findIndex(e => url.pathname === `/v23.0/${e.phoneNumberId}/messages`);
          assert.ok(i >= 0); assert.equal(auth, `Bearer ${waEntries[i].accessToken}`);
          const payload = JSON.parse(String(init?.body));
          if (payload.type === "template") assert.equal(payload.template.name, `tenant_${i}`);
          posts.push({ tenant: i, type: payload.type });
          return Response.json({ contacts: [{ wa_id: sharedPhone }], messages: [{ id: `wamid.qa.${run}.${posts.length}` }] });
        }
        assert.equal(url.pathname, `/v23.0/${imageId}`);
        const i = waEntries.findIndex(e => url.searchParams.get("phone_number_id") === e.phoneNumberId);
        assert.ok(i >= 0); assert.equal(auth, `Bearer ${waEntries[i].accessToken}`); downloads.push(i);
        return Response.json({ id: imageId, url: `https://lookaside.fbsbx.com/qa-${i}`, mime_type: "image/jpeg", file_size: image.length });
      }
      if (url.hostname === "lookaside.fbsbx.com") {
        const i = Number(url.pathname.slice(-1)); assert.equal(auth, `Bearer ${waEntries[i].accessToken}`);
        return new Response(image, { headers: { "content-type": "image/jpeg", "content-length": String(image.length) } });
      }
      if (url.hostname === "api.resend.com") {
        const i = emailEntries.findIndex(e => auth === `Bearer ${e.apiKey}`);
        assert.ok(i >= 0, "Unexpected Resend credential"); emailCalls.push(i);
        const id = url.pathname.split("/").at(-1)!;
        assert.ok(emailRaw.has(id)); return Response.json(emailRaw.get(id));
      }
      throw new Error("Unexpected external request blocked by tenant QA");
    };
    assert.throws(() => new WhatsAppCloudApiClient());
    await assert.rejects(getCampaignTemplateCatalog(ownerA, wa[1].id));
    setWa([waEntries[0]]);
    assert.equal((await getCampaignMetaAvailability(ownerB)).available, false, "Legacy matching token must not be used");
    process.env.CRM_WHATSAPP_CONNECTIONS_JSON = "{malformed qa-secret";
    assert.throws(() => resolveWhatsAppConnection(wa[0]), error => error instanceof Error && !error.message.includes("qa-secret"));
    setWa([waEntries[0], { ...waEntries[1], wabaId: waEntries[0].wabaId }]);
    assert.throws(() => resolveWhatsAppConnection(wa[0]), "WABA shared between tenants rejected");
    setWa([{ ...waEntries[0], workspaceId: b.id }, waEntries[1]]);
    assert.throws(() => resolveWhatsAppConnection(wa[0]));
    setWa([waEntries[0], { ...waEntries[1], accessToken: waEntries[0].accessToken }]);
    assert.throws(() => resolveWhatsAppConnection(wa[0]), "Shared tenant credentials rejected");
    setWa(waEntries);
    for (const [i, owner] of contexts.entries()) {
      assert.equal((await getCampaignMetaAvailability(owner)).connectionId, wa[i].id);
      assert.equal((await getCampaignTemplateCatalog(owner, wa[i].id))[0].name, `tenant_${i}`);
    }
    pass("exact registry/credentials, malformed registry and no global fallback");

    const campaigns = [];
    for (const [i, owner] of contexts.entries()) {
      const campaign = await createManualCampaign(owner, { name: `Campaña ${i}`, message: "Prueba", deliveryMode: "META_WHATSAPP", template: { connectionId: wa[i].id, templateName: `tenant_${i}`, language: "es_AR", mapping: {} } }, [i ? clientB.id : clientA.id]);
      await markCampaignReady(owner, campaign.id);
      campaigns.push(campaign);
      assert.equal((await sendCampaign(owner, campaign.id)).accepted, 1);
    }
    assert.equal(await getCampaignDetails(ownerB, campaigns[0].id), null);
    await assert.rejects(createManualCampaign(ownerA, { name: "Foreign", message: "QA" }, [clientB.id]));
    assert.deepEqual(posts.map(p => p.tenant), [0, 1]);
    assert.ok(catalogCalls.includes(0) && catalogCalls.includes(1));
    pass("campaign template catalog and dispatch use correct credentials");

    const storage = { async stat() { return null; }, async upload(path: string, bytes: Uint8Array) {
      assert.ok(path.startsWith(`whatsapp/${a.id}/`)); assert.deepEqual(Buffer.from(bytes), image);
    } };
    const handlers = createWhatsAppWebhookHandlers({ logger, processPayload: (payload, options) => processWhatsAppWebhookPayload(payload, { ...options,
      processImage: (id, phone, deps) => processInboundImage(id, phone, { ...deps, storage }),
    }) });
    const waUrl = "https://example.test/api/webhooks/whatsapp";
    const waPayload = (i: number, mid: string, type = "text") => ({ object: "whatsapp_business_account", entry: [{ id: wa[i].wabaId, changes: [{ field: "messages", value: {
      metadata: { phone_number_id: wa[i].phoneNumberId }, messages: [{ id: mid, from: sharedPhone, timestamp: stamp(), type, text: { body: "QA" }, image: { id: imageId, mime_type: "image/jpeg" } }],
    } }] }] });
    const signedWa = (route: number | null, signer: number, payload: unknown) => {
      const body = JSON.stringify(payload);
      return new Request(waUrl + (route === null ? "" : `?connection=${wa[route].id}`), { method: "POST", body, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", waEntries[signer].appSecret).update(body).digest("hex")}` } });
    };
    const challenge = (route: number, signer: number) => new Request(`${waUrl}?connection=${wa[route].id}&hub.mode=subscribe&hub.verify_token=${waEntries[signer].verifyToken}&hub.challenge=42`);
    assert.equal((await handlers.GET(challenge(0, 0))).status, 200);
    assert.equal(await (await handlers.GET(challenge(1, 1))).text(), "42");
    assert.equal((await handlers.GET(challenge(0, 1))).status, 403);
    const badId = `wa-bad-${run}`;
    assert.equal((await handlers.POST(signedWa(0, 1, waPayload(0, badId)))).status, 401);
    assert.equal((await handlers.POST(signedWa(0, 0, waPayload(1, badId)))).status, 403);
    assert.equal((await handlers.POST(signedWa(null, 0, waPayload(0, badId)))).status, 403);
    assert.equal(await prisma.whatsAppMessage.count({ where: { providerMessageId: badId } }), 0);
    const mixed = { entry: [...waPayload(0, badId).entry, ...waPayload(1, badId).entry] };
    assert.equal((await handlers.POST(signedWa(0, 0, mixed))).status, 403);
    assert.equal((await handlers.POST(new Request(`${waUrl}?connection=${wa[0].id}`, { method: "POST", body: "x".repeat(2_000_001) }))).status, 413);
    pass("signed WhatsApp webhooks reject cross-tenant routes, mixed payloads, missing scope, oversized body");

    const inboundIds = [`wa-a-${run}`, `wa-b-${run}`];
    for (let i = 0; i < 2; i++) {
      const response = await handlers.POST(signedWa(i, i, waPayload(i, inboundIds[i])));
      assert.equal(response.status, 200);
      assert.equal((await handlers.POST(signedWa(i, i, waPayload(i, inboundIds[i])))).status, 200);
      const message = await prisma.whatsAppMessage.findUniqueOrThrow({ where: { providerMessageId: inboundIds[i] } });
      assert.equal(message.workspaceId, ids[i]); assert.equal(message.clientId, i ? clientB.id : clientA.id);
    }
    const [convA, convB] = await Promise.all(wa.map(c => prisma.conversation.findFirstOrThrow({ where: { whatsappConnectionId: c.id } })));
    assert.equal(await getConversationDetails(ownerA, convB.id), null);
    await assert.rejects(linkConversationContact(ownerA, convA.id, clientB.id));
    await assert.rejects(sendConversationReply(ownerA, { conversationId: convB.id, body: "Foreign", clientRequestId: randomUUID() }));
    for (const [i, owner] of contexts.entries()) {
      const result = await sendConversationReply(owner, { conversationId: i ? convB.id : convA.id, body: "QA reply", clientRequestId: randomUUID() });
      assert.equal(result.status, "ACCEPTED");
    }
    assert.deepEqual(posts.filter(p => p.type === "text").map(p => p.tenant), [0, 1]);
    await prisma.whatsAppConnection.update({ where: { id: wa[0].id }, data: { status: "DISABLED" } });
    await assert.rejects(sendConversationReply(ownerA, { conversationId: convA.id, body: "Disabled", clientRequestId: randomUUID() }));
    assert.equal((await handlers.POST(signedWa(0, 0, waPayload(0, badId)))).status, 403);
    await prisma.whatsAppConnection.update({ where: { id: wa[0].id }, data: { status: "ACTIVE" } });
    pass("WhatsApp inbound contact isolation, inbox reply and disabled connection");

    const mediaId = `wa-image-${run}`;
    assert.equal((await handlers.POST(signedWa(0, 0, waPayload(0, mediaId, "image")))).status, 200);
    const message = await prisma.whatsAppMessage.findUniqueOrThrow({ where: { providerMessageId: mediaId }, include: { attachments: true } });
    assert.equal(message.attachments[0].status, "READY");
    assert.deepEqual(downloads, [0]);
    assert.equal(await getConversationAttachment(ownerB, message.attachments[0].id), null);
    assert.ok(await getConversationAttachment(ownerA, message.attachments[0].id));
    const scopeB = (await getScopedWhatsAppWebhook(wa[1].id)).scope;
    await processInboundImage(mediaId, wa[0].phoneNumberId, { scope: scopeB, storage });
    assert.deepEqual(downloads, [0]);
    pass("tenant media credentials and private attachment access");

    const emailHandler = createEmailWebhookHandler({ logger });
    const emailId = randomUUID();
    const eventId = `qa-${run}`;
    const addresses = email.map(c => c.address);
    emailRaw.set(emailId, { id: emailId, from: sharedEmail, to: addresses, cc: [], message_id: `<${emailId}@example.test>`, subject: "QA", text: "QA email", html: null, created_at: new Date().toISOString(), headers: {}, attachments: [] });
    const signedEmail = (route: number | null, signer: number, to: string[], eid = emailId, svixId = eventId) => {
      const body = JSON.stringify({ type: "email.received", data: { email_id: eid, to } });
      const now = new Date(); const timestamp = String(Math.floor(now.getTime() / 1000));
      return new Request("https://example.test/api/webhooks/email" + (route === null ? "" : `?connection=${email[route].id}`), {
        method: "POST", body, headers: { "svix-id": svixId, "svix-timestamp": timestamp, "svix-signature": new Webhook(emailEntries[signer].webhookSecret).sign(svixId, now, body) },
      });
    };
    assert.equal((await emailHandler(signedEmail(null, 0, [addresses[0]]))).status, 403);
    assert.equal((await emailHandler(signedEmail(0, 1, [addresses[0]]))).status, 401);
    assert.equal((await emailHandler(signedEmail(0, 0, [addresses[1]]))).status, 403);
    assert.deepEqual(emailCalls, []);
    setEmail([emailEntries[0]]);
    assert.equal((await emailHandler(signedEmail(1, 1, [addresses[1]]))).status, 403);
    setEmail([emailEntries[0], { ...emailEntries[1], apiKey: emailEntries[0].apiKey }]);
    assert.equal((await emailHandler(signedEmail(0, 0, addresses))).status, 403);
    setEmail(emailEntries);
    assert.equal((await emailHandler(signedEmail(0, 0, addresses))).status, 200);
    assert.equal((await emailHandler(signedEmail(0, 0, addresses))).status, 200);
    assert.equal(await prisma.emailMessage.count({ where: { workspaceId: b.id } }), 0);
    assert.equal((await emailHandler(signedEmail(1, 1, addresses))).status, 200);
    assert.deepEqual(emailCalls, [0, 1]);
    const emails = await prisma.emailMessage.findMany({ where: { providerMessageId: emailId } });
    assert.equal(emails.length, 2);
    assert.equal(await getConversationDetails(ownerB, emails.find(m => m.workspaceId === a.id)!.conversationId), null);
    assert.equal((await getEmailConnections(ownerA))[0].id, email[0].id);
    assert.equal(await prisma.emailWebhookEvent.count({ where: { providerMessageId: emailId } }), 2, "Event IDs are scoped");
    pass("independent email signature and API keys, replay isolation, no fan-out");

    const mismatchId = randomUUID();
    emailRaw.set(mismatchId, { ...emailRaw.get(emailId), id: mismatchId, to: [addresses[1]] });
    assert.equal((await emailHandler(signedEmail(0, 0, [addresses[0]], mismatchId, eventId + "-mismatch"))).status, 500);
    assert.equal(await prisma.emailMessage.count({ where: { providerMessageId: mismatchId } }), 0);
    pass("email fetched payload cannot contradict the signed recipient");

    const audit = await Promise.all([prisma.activity.findMany({ where: { workspaceId: { in: ids } } }), prisma.whatsAppWebhookEvent.findMany({ where: { workspaceId: { in: ids } } }), prisma.emailWebhookEvent.findMany({ where: { workspaceId: { in: ids } } })]);
    const serialized = JSON.stringify(audit);
    assert.ok([...waEntries.flatMap(e => [e.accessToken, e.appSecret, e.verifyToken]), ...emailEntries.flatMap(e => [e.apiKey, e.webhookSecret])].every(secret => !serialized.includes(secret)));
    pass("provider credentials never persisted in audit");
  } finally {
    globalThis.fetch = realFetch;
    for (const key of secretKeys) { if (oldEnv[key] === undefined) delete process.env[key]; else process.env[key] = oldEnv[key]; }
    await prisma.whatsAppWebhookEvent.deleteMany({ where: { workspaceId: { in: ids } } });
    await prisma.emailWebhookEvent.deleteMany({ where: { workspaceId: { in: ids } } });
    await prisma.workspace.deleteMany({ where: { id: { in: ids } } });
    assert.equal(await prisma.workspace.count({ where: { id: { in: ids } } }), 0);
    console.log("Tenant QA cleanup complete.");
  }
}

main().catch(error => {
  // Fixtures use only fake credentials, but do not emit connection strings or raw provider responses.
  console.error("Multiempresa QA failed:", error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "[DB URL]").slice(0, 1200) : "Unknown error");
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
