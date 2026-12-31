import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState, metrics, addContact, setConsent, openConversation, reply, createOrder, advanceOrder, setPayment, orderTotal, createTicket, setTicketStatus, createCampaign, simulateCampaign, lineTotal, replaceItems, groupsFor, workspaceName} from '../public/core.js';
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

test("pedido de restaurante con tres productos y precios diferentes",()=>{
 const s=initialState("restaurant");
 const items=[{description:"Hamburguesa clásica",quantity:2,price:8000},{description:"Papas fritas",quantity:1,price:4000},{description:"Gaseosa",quantity:2,price:2000}];
 const o=createOrder(s,{contactId:"c1",origin:"v1",title:"Delivery",items,fulfillment:"Entrega",fulfillmentNotes:"Una sin cebolla"});
 assert.deepEqual(o.items.map(lineTotal),[16000,4000,4000]); assert.equal(orderTotal(o),24000);
 assert.equal(o.fulfillmentNotes,"Una sin cebolla"); assert.equal(o.origin,"v1");
});
test("cantidades decimales y redondeo por producto a centavos",()=>{
 const s=initialState();const o=createOrder(s,{...draft,items:[{description:"A",quantity:"1.005",price:"1.00"},{description:"B",quantity:"1.005",price:"1.00"},{description:"C",quantity:"2.5",price:"12.34"}]});
 assert.deepEqual(o.items.map(lineTotal),[1.01,1.01,30.85]);assert.equal(orderTotal(o),32.87);
});
test("alta y edición de productos múltiples, validación atómica y bloqueo al preparar",()=>{
 const s=initialState(); const o=createOrder(s,{...draft,items:[{description:"Caja A",quantity:3,price:100},{description:"Caja B",quantity:2,price:200}]});
 assert.equal(orderTotal(o),700);assert.throws(()=>replaceItems(s,o.id,[{description:"Caja A",quantity:3,price:100},{description:"",quantity:1,price:200}]));
 assert.equal(orderTotal(o),700);advanceOrder(s,o.id);
 replaceItems(s,o.id,[{description:"Caja A",quantity:1,price:100}]);assert.equal(orderTotal(o),100);
 advanceOrder(s,o.id);assert.throws(()=>replaceItems(s,o.id,[{description:"A",quantity:2,price:100}]));assert.equal(orderTotal(o),100);
});
test("rechaza productos vacíos, cero, precios negativos y precisión inválida",()=>{
 const s=initialState(); const base={description:"A",quantity:1,price:100};
 for(const items of [[],[{...base,quantity:0}],[{...base,price:-1}],[{...base,price:""}],[{...base,price:"1.001"}],[{...base,quantity:"1.0001"}],Array.from({length:51},()=>base)]){
  assert.throws(()=>createOrder(s,{...draft,items}));
 }
 assert.equal(s.orders.length,3);assert.equal(s.nextNumber,106);
});
test("rubros independientes, grupos y campañas de restaurante",()=>{
 const restaurant=initialState("restaurant"), distributor=initialState();
 assert.equal(workspaceName(restaurant),"Restaurante Demo");assert.equal(workspaceName(distributor),"Distribuidora Demo");
 assert.deepEqual(groupsFor(restaurant),["Habituales","Delivery","Nuevos"]);
 const c=addContact(restaurant,{name:"Persona Demo",group:"Delivery"});assert.equal(c.company,"Consumidor final");
 assert.throws(()=>addContact(restaurant,{name:"Otro",group:"Mayoristas"}));
 assert.equal(distributor.contacts.length,6);
 const a=createCampaign(restaurant,{name:"Promo",message:"Hola",group:"Habituales"});
 assert.deepEqual(a.recipientIds,["c1","c4"]);assert.equal(simulateCampaign(restaurant,a.id).sent,2);
});
