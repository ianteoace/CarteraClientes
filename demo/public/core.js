export const DEMO_VERSION = 1;
export const ORDER_STEPS = ["Borrador", "Confirmado", "En preparación", "Listo", "Completado"];
export const TICKET_STEPS = ["Abierto", "En progreso", "Esperando cliente", "Resuelto", "Cerrado"];
export const GROUPS = ["Restaurantes", "Almacenes", "Mayoristas"];
export const RESTAURANT_GROUPS = ["Habituales", "Delivery", "Nuevos"];
export const groupsFor = state => state.mode === "restaurant" ? RESTAURANT_GROUPS : GROUPS;
export const workspaceName = state => state.mode === "restaurant" ? "Restaurante Demo" : "Distribuidora Demo";
export const isRestaurant = state => state.mode === "restaurant";
const stamp = () => new Date().toISOString();
const uid = () => globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
const seedTime = (minutes = 0) => new Date(Date.now() - minutes * 60000).toISOString();
export function initialState(mode="distributor") {
  const state = { version: DEMO_VERSION, mode:"distributor",
    contacts: [
      { id:"c1", name:"Lucía Herrera", company:"Restaurante Ejemplo", email:"lucia@example.test", phone:"DEM-001", group:"Restaurantes", optIn:true, notes:"Prefiere entregas por la mañana." },
      { id:"c2", name:"Mateo Ríos", company:"Almacén del Parque (demo)", email:"mateo@example.test", phone:"DEM-002", group:"Almacenes", optIn:true, notes:"Compra semanal." },
      { id:"c3", name:"Camila Torres", company:"Mercado Ejemplo", email:"camila@example.test", phone:"DEM-003", group:"Mayoristas", optIn:false, notes:"No autorizó mensajes promocionales." },
      { id:"c4", name:"Nicolás Paz", company:"Bistró Demo", email:"nicolas@example.test", phone:"DEM-004", group:"Restaurantes", optIn:true, notes:"Consulta por precios por volumen." },
      { id:"c5", name:"Sofía Vidal", company:"Despensa Demo", email:"sofia@example.test", phone:"DEM-005", group:"Almacenes", optIn:true, notes:"Retiro en local." },
      { id:"c6", name:"Bruno Díaz", company:"Compras Mayoristas Demo", email:"bruno@example.test", phone:"DEM-006", group:"Mayoristas", optIn:true, notes:"Solicita presupuesto." }
    ],
    conversations: [
      { id:"v1", contactId:"c1", channel:"WhatsApp", unread:true, archived:false, messages:[
        {id:"m1", direction:"in", text:"¡Hola! ¿Tenés disponibles cajas de aderezos surtidos para esta semana?", at:seedTime(22)},
        {id:"m2", direction:"out", text:"¡Hola Lucía! Sí, tenemos stock. ¿Cuántas cajas necesitás?",at:seedTime(18)},
        {id:"m3", direction:"in", text:"Necesito 2 cajas de mayonesa, 3 de ketchup y 1 de mostaza, con entrega el viernes. ¿Me pasás el valor?",at:seedTime(8)}
      ]},
      { id:"v2", contactId:"c2", channel:"WhatsApp", unread:true, archived:false, messages:[{id:"m4",direction:"in",text:"Buen día, ¿puedo retirar mi pedido mañana?",at:seedTime(40)}]},
      { id:"v3", contactId:"c4", channel:"Email", unread:false, archived:false, messages:[{id:"m5",direction:"in",text:"Quisiera conocer la lista de productos para mi local.",at:seedTime(75)}]},
      { id:"v4", contactId:"c5", channel:"WhatsApp", unread:false, archived:false, messages:[{id:"m6",direction:"in",text:"Gracias, recibimos todo perfecto.",at:seedTime(140)},{id:"m7",direction:"out",text:"¡Gracias por elegirnos!",at:seedTime(135)}]}
    ],
    orders:[
      {id:"p1",number:101,contactId:"c2",title:"Reposición semanal",items:[{description:"Caja de aderezos surtidos",quantity:4,price:12500}],status:"Listo",payment:"Pagado",fulfillment:"Retiro",origin:"v2",at:seedTime(240)},
      {id:"p2",number:102,contactId:"c5",title:"Pedido de insumos",items:[{description:"Caja de sobres individuales",quantity:3,price:11200}],status:"Completado",payment:"Pagado",fulfillment:"Entrega",origin:"v4",at:seedTime(420)},
      {id:"p3",number:103,contactId:"c6",title:"Reposición mayorista",items:[{description:"Caja de aderezos surtidos",quantity:10,price:12500}],status:"En preparación",payment:"Pendiente",fulfillment:"Entrega",origin:null,at:seedTime(100)}
    ],
    tickets:[
      {id:"t1",number:104,contactId:"c4",title:"Enviar lista de precios",description:"Cliente solicitó información por correo.",status:"Abierto",priority:"Normal",origin:"v3",at:seedTime(70)},
      {id:"t2",number:105,contactId:"c2",title:"Coordinar retiro",description:"Confirmar horario de retiro con el cliente.",status:"En progreso",priority:"Normal",origin:"v2",at:seedTime(40)}
    ],
    campaigns:[{id:"a1",name:"Reposición de enero",message:"Hola {{nombre}}, tenemos disponibilidad de reposición para tu local. ¿Querés consultar?",group:"Restaurantes",recipientIds:["c1","c4"],status:"Lista",sent:0,skipped:0,at:seedTime(90)}],
    activity:[
      {id:"l1",text:"Lucía Herrera envió una nueva consulta",at:seedTime(8),kind:"Bandeja"},
      {id:"l2",text:"Pedido #101 marcado como listo",at:seedTime(39),kind:"Pedido"},
      {id:"l3",text:"Campaña Reposición de enero preparada",at:seedTime(90),kind:"Campaña"},
      {id:"l4",text:"Ticket #104 creado para Nicolás Paz",at:seedTime(70),kind:"Ticket"}
    ], nextNumber:106 };
  if(mode !== "restaurant") {
    state.orders[0].items=[{description:"Caja de mayonesa",quantity:2,price:12000},{description:"Caja de ketchup",quantity:2,price:13000}];
    return state;
  }
  state.mode="restaurant";
  const profiles=[
    ["Habituales","Prefiere hamburguesas sin cebolla."],
    ["Delivery","Suele pedir para retirar."],
    ["Nuevos","Todavía no autorizó promociones."],
    ["Habituales","Consulta por opciones vegetarianas."],
    ["Delivery","Cliente frecuente de los viernes."],
    ["Nuevos","Primer pedido."]
  ];
  state.contacts=state.contacts.map((c,i)=>({...c,company:"Consumidor final",group:profiles[i][0],notes:profiles[i][1]}));
  state.conversations[0].messages=[
    {id:"m1",direction:"in",text:"¡Hola! ¿Están tomando pedidos para delivery?",at:seedTime(22)},
    {id:"m2",direction:"out",text:"¡Hola Lucía! Sí, decime qué te gustaría pedir.",at:seedTime(18)},
    {id:"m3",direction:"in",text:"Quiero 2 hamburguesas clásicas, 1 porción de papas fritas y 2 gaseosas. Sin cebolla en una hamburguesa, por favor.",at:seedTime(8)}
  ];
  state.conversations[1].messages[0].text="¡Buenas! ¿Mi pedido de pizza está listo para retirar?";
  state.conversations[2].messages[0].text="¿Tienen opciones vegetarianas en el menú?";
  state.conversations[3].messages[0].text="Gracias, llegó todo perfecto.";
  state.orders=[
    {...state.orders[0],title:"Pizza y bebida",items:[{description:"Pizza muzzarella",quantity:1,price:12500},{description:"Gaseosa",quantity:2,price:2000}]},
    {...state.orders[1],title:"Combo para dos",items:[{description:"Hamburguesa clásica",quantity:2,price:8000},{description:"Papas fritas",quantity:1,price:4000}]},
    {...state.orders[2],title:"Cena · Delivery",items:[{description:"Milanesa con guarnición",quantity:2,price:10500},{description:"Agua",quantity:2,price:1800}],fulfillmentNotes:"Una milanesa sin sal."}
  ];
  state.tickets[0]={...state.tickets[0],title:"Consulta por menú vegetariano",description:"Enviar opciones disponibles al cliente."};
  state.tickets[1]={...state.tickets[1],title:"Confirmar horario de retiro",description:"Verificar que el cliente pueda pasar a buscar la pizza."};
  state.campaigns[0]={...state.campaigns[0],name:"Promo del fin de semana",message:"Hola {{nombre}}, este fin de semana tenemos un combo especial de hamburguesas. ¿Querés conocerlo?",group:"Habituales"};
  state.activity[2].text="Campaña Promo del fin de semana preparada";
  return state;
}
const requireText = (value,label) => {
  const text = String(value ?? "").trim();
  if (!text || text.length > 500) throw Error(label + " es obligatorio y debe tener hasta 500 caracteres.");
  return text;
};
const lookup = (arr,id) => {const item=arr.find(item=>item.id===id);if(!item)throw Error("Registro no encontrado.");return item;};
export const contactOf = (state,id) => state.contacts.find(c=>c.id===id);
// Convert decimal inputs to scaled integers before multiplying. This avoids rounding
// errors in line totals and mirrors the backend's quantity(3)/unitPrice(2) scales.
function scaled(value, scale, label) {
  const text=String(value??"").trim();
  if(!/^\d+(?:\.\d+)?$/.test(text))throw Error(label+" no es válido.");
  const [whole,frac=""]=text.split(".");
  if(frac.length>scale)throw Error(label+" admite hasta "+scale+" decimales.");
  return BigInt(whole)*10n**BigInt(scale)+BigInt(frac.padEnd(scale,"0")||"0");
}
export function normalizeLine(line) {
  const description=requireText(line.description,"El producto");
  if(description.length>300)throw Error("El producto admite hasta 300 caracteres.");
  const qty=scaled(line.quantity,3,"La cantidad"), price=scaled(line.price,2,"El precio unitario");
  if(qty<=0n||qty>9999000n||price>10000000000n)throw Error("Revisá cantidad y precio unitario.");
  return {description,quantity:Number(qty)/1000,price:Number(price)/100};
}
export function lineCents(line) {
  const qty=scaled(line.quantity,3,"La cantidad"),price=scaled(line.price,2,"El precio unitario");
  if(qty<=0n||qty>9999000n||price>10000000000n)throw Error("Revisá cantidad y precio unitario.");
  return Number((qty*price+500n)/1000n);
}
export const lineTotal = line => lineCents(line)/100;
export const orderTotal = order => order.items.reduce((sum,line)=>sum+lineCents(line),0)/100;
export const money = value => new Intl.NumberFormat("es-AR",{style:"currency",currency:"ARS",minimumFractionDigits:Number.isInteger(value)?0:2,maximumFractionDigits:2}).format(value);
export const activeOrders = state => state.orders.filter(x=>!["Completado","Cancelado"].includes(x.status));
export const activeTickets = state => state.tickets.filter(x=>!["Resuelto","Cerrado"].includes(x.status));
export const metrics = state => ({
  contacts:state.contacts.length,authorized:state.contacts.filter(c=>c.optIn).length,
  unread:state.conversations.filter(c=>c.unread&&!c.archived).length,orders:activeOrders(state).length,
  tickets:activeTickets(state).length,openTotal:activeOrders(state).reduce((s,o)=>s+orderTotal(o),0)
});
export function log(state,kind,text){state.activity.unshift({id:uid(),kind,text,at:stamp()});}
export function addContact(state,input){
  const name=requireText(input.name,"El nombre"), company=isRestaurant(state)?String(input.company||"Consumidor final").trim()||"Consumidor final":requireText(input.company,"La empresa");
  if(!groupsFor(state).includes(input.group))throw Error("Seleccioná un grupo.");
  const contact={id:uid(),name,company,email:input.email||"Sin email",phone:input.phone||"DEM-"+String(state.contacts.length+1).padStart(3,"0"),group:input.group,optIn:input.optIn===true,notes:String(input.notes||"").slice(0,500)};
  state.contacts.push(contact);log(state,"Contacto",name+" agregado a la cartera");return contact;
}
export function setConsent(state,id,optIn){const contact=lookup(state.contacts,id);contact.optIn=!!optIn;log(state,"Contacto",contact.name+(optIn?" autorizó":" retiró autorización de")+" campañas");}
export function openConversation(state,contactId){
  lookup(state.contacts,contactId);let conv=state.conversations.find(c=>c.contactId===contactId&&!c.archived);
  if(!conv){conv={id:uid(),contactId,channel:"WhatsApp",unread:false,archived:false,messages:[]};state.conversations.unshift(conv);}
  conv.unread=false;return conv;
}
export function readConversation(state,id){const conv=lookup(state.conversations,id);conv.unread=false;return conv;}
export function reply(state,id,text){
  const conv=lookup(state.conversations,id);if(conv.archived)throw Error("Reabrí la conversación para responder.");
  if(conv.channel!=="WhatsApp")throw Error("Correo disponible solo para lectura en esta demo.");
  conv.messages.push({id:uid(),direction:"out",text:requireText(text,"El mensaje"),at:stamp()});
  log(state,"Bandeja","Respuesta simulada a "+lookup(state.contacts,conv.contactId).name);return conv;
}
export function normalizeItems(items) {
  if(!Array.isArray(items)||!items.length||items.length>50)throw Error("Agregá entre 1 y 50 productos.");
  return items.map((line,i)=>{try{return normalizeLine(line);}catch(error){throw Error("Producto "+(i+1)+": "+error.message);}});
}
export function createOrder(state,input){
  const contact=lookup(state.contacts,input.contactId);
  const items=normalizeItems(input.items??[{description:input.description,quantity:input.quantity,price:input.price}]);
  const title=requireText(input.title,"El título");
  if(input.origin&&lookup(state.conversations,input.origin).contactId!==contact.id)throw Error("La conversación debe pertenecer al contacto.");
  const notes=String(input.fulfillmentNotes??"").trim();
  if(notes.length>500)throw Error("Las notas admiten hasta 500 caracteres.");
  const fulfillment=["Retiro","Entrega"].includes(input.fulfillment)?input.fulfillment:"Entrega";
  const order={id:uid(),number:state.nextNumber++,contactId:contact.id,title,items,status:"Borrador",payment:"Pendiente",fulfillment,fulfillmentNotes:notes,origin:input.origin||null,at:stamp()};
  state.orders.unshift(order);log(state,"Pedido","Pedido #"+order.number+" creado para "+contact.name);return order;
}
export function replaceItems(state,id,items){
  const order=lookup(state.orders,id);
  if(!["Borrador","Confirmado"].includes(order.status))throw Error("Los productos solo pueden editarse en pedidos borrador o confirmados.");
  order.items=normalizeItems(items);
  log(state,"Pedido","Productos del pedido #"+order.number+" actualizados");
  return order;
}
export function advanceOrder(state,id){const order=lookup(state.orders,id),i=ORDER_STEPS.indexOf(order.status);if(i<0||i===ORDER_STEPS.length-1)throw Error("El pedido no tiene otro estado.");order.status=ORDER_STEPS[i+1];log(state,"Pedido","Pedido #"+order.number+" · "+order.status);return order;}
export function setPayment(state,id,status){if(!["Pendiente","Parcial","Pagado","Reembolsado","Cancelado"].includes(status))throw Error("Estado inválido.");const order=lookup(state.orders,id);order.payment=status;log(state,"Pedido","Pago #"+order.number+" · "+status);}
export function createTicket(state,input){
  const contact=lookup(state.contacts,input.contactId);
  if(input.origin&&lookup(state.conversations,input.origin).contactId!==contact.id)throw Error("La conversación debe pertenecer al contacto.");
  const ticket={id:uid(),number:state.nextNumber++,contactId:contact.id,title:requireText(input.title,"El asunto"),description:requireText(input.description,"La descripción"),priority:input.priority==="Alta"?"Alta":"Normal",status:"Abierto",origin:input.origin||null,at:stamp()};
  state.tickets.unshift(ticket);log(state,"Ticket","Ticket #"+ticket.number+" creado para "+contact.name);return ticket;
}
export const ticketTransitions={"Abierto":["En progreso","Cerrado"],"En progreso":["Abierto","Esperando cliente","Resuelto","Cerrado"],"Esperando cliente":["En progreso","Resuelto","Cerrado"],"Resuelto":["En progreso","Cerrado"],"Cerrado":["Abierto","En progreso"]};
export function setTicketStatus(state,id,status){const t=lookup(state.tickets,id);if(!ticketTransitions[t.status].includes(status))throw Error("La transición no está permitida.");t.status=status;log(state,"Ticket","Ticket #"+t.number+" · "+status);}
export function createCampaign(state,input){
  if(!groupsFor(state).includes(input.group))throw Error("Seleccioná un grupo.");
  const campaign={id:uid(),name:requireText(input.name,"El nombre"),message:requireText(input.message,"El mensaje"),group:input.group,recipientIds:state.contacts.filter(c=>c.group===input.group&&c.optIn).map(c=>c.id),status:"Lista",sent:0,skipped:0,at:stamp()};
  if(!campaign.recipientIds.length)throw Error("No hay contactos autorizados en este grupo.");state.campaigns.unshift(campaign);log(state,"Campaña",campaign.name+" preparada");return campaign;
}
export function simulateCampaign(state,id){const c=lookup(state.campaigns,id);if(c.status!=="Lista")throw Error("La campaña ya se simuló.");c.sent=c.recipientIds.filter(id=>contactOf(state,id)?.optIn).length;c.skipped=c.recipientIds.length-c.sent;c.status=c.sent===0?"Fallida":c.skipped?"Parcial":"Simulada";log(state,"Campaña",c.name+" · "+c.sent+" envíos simulados, "+c.skipped+" omitidos");return c;}
