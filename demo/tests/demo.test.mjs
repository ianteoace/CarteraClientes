import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState, metrics, addContact, setConsent, openConversation, reply, createOrder, advanceOrder, setPayment, orderTotal, createTicket, setTicketStatus, createCampaign, simulateCampaign} from '../public/core.js';
const draft={contactId:'c1',origin:'v1',title:'Reposición',description:'Caja',quantity:6,price:12500};
test('datos y métricas iniciales',()=>assert.deepEqual(metrics(initialState()),{contacts:6,authorized:5,unread:2,orders:2,tickets:2,openTotal:175000}));
test('contacto nuevo y conversación simulada',()=>{
 const s=initialState(); const c=addContact(s,{name:'Demo',company:'Comercio ejemplo',group:'Restaurantes'});
 assert.equal(c.optIn,false); const v=openConversation(s,c.id); reply(s,v.id,'Mensaje simulado'); assert.equal(v.messages.length,1);
 assert.equal(openConversation(s,c.id).id,v.id); assert.equal(metrics(s).contacts,7);
});
test('pedido vinculado, cálculo, pago y cierre',()=>{
 const s=initialState(); const v=openConversation(s,'c1'); reply(s,v.id,'Confirmo seis cajas');
 const o=createOrder(s,draft); assert.equal(o.origin,v.id);assert.equal(orderTotal(o),75000);
 for(const expected of ['Confirmado','En preparación','Listo','Completado']){advanceOrder(s,o.id);assert.equal(o.status,expected);}
 setPayment(s,o.id,'Pagado'); assert.equal(o.payment,'Pagado'); assert.throws(()=>advanceOrder(s,o.id));assert.equal(metrics(s).orders,2);
});
test('validación del pedido y vínculo al cliente',()=>{
 const s=initialState();assert.throws(()=>createOrder(s,{...draft,quantity:0}));assert.throws(()=>createOrder(s,{...draft,price:-1}));assert.throws(()=>createOrder(s,{...draft,contactId:'c2'}));assert.equal(s.orders.length,3);
});
test('ticket vinculado, transiciones y cierre',()=>{
 const s=initialState();const input={contactId:'c1',origin:'v1',title:'Coordinar entrega',description:'Confirmar horario'};
 assert.throws(()=>createTicket(s,{...input,contactId:'c2'}));
 const t=createTicket(s,input);assert.throws(()=>setTicketStatus(s,t.id,'Resuelto'));
 for(const status of ['En progreso','Esperando cliente','Resuelto','Cerrado'])setTicketStatus(s,t.id,status);
 assert.equal(t.status,'Cerrado');assert.equal(metrics(s).tickets,2);
});
test('campaña respeta autorización actual y bloquea doble simulación',()=>{
 const s=initialState(); const c=createCampaign(s,{name:'Enero',message:'Hola',group:'Mayoristas'});
 assert.deepEqual(c.recipientIds,['c6']);setConsent(s,'c6',false);simulateCampaign(s,c.id);
 assert.equal(c.sent,0);assert.equal(c.skipped,1);assert.equal(c.status,'Fallida');assert.throws(()=>simulateCampaign(s,c.id));
 assert.throws(()=>createCampaign(s,{name:'Sin destinatarios',message:'Hola',group:'Mayoristas'}));
});
test('correo solo lectura y estado nuevo independiente',()=>{
 const s=initialState();assert.throws(()=>reply(s,'v3','No permitido'));setConsent(s,'c1',false);
 assert.equal(initialState().contacts[0].optIn,true);
});
