'use strict';
const {randomUUID}=require('node:crypto');
const {authorId}=require('../services/sessions');
const {findActiveRoom,saveCollaboration}=require('../services/roomPersistence');
const {roleFor,registerChange,invalidateRoomAccessCache,consumeSocketRateLimit,requireJoinedRoomMember}=require('./socketGuard');
const selection='roomId participants createdBy restricted editors doubts figures';
function view(room) {
  const seen=new Set();
  const members=[];
  for (const p of room.participants||[]) {
    const id=String(p.user);
    if (!p.user || seen.has(id)) continue;
    seen.add(id);
    members.push({name:p.userName,id:authorId(room.roomId,id),role:roleFor(room,id)});
  }
  const figures=new Map((room.figures||[]).map(f=>[f.id,f]));
  const doubts=(room.doubts||[]).map(d=>({...d,orphan:!figures.has(d.figureId),
    title:figures.get(d.figureId)?.title||d.title}));
  return {roomId:room.roomId,members,doubts,restricted:!!room.restricted};
}
async function publish(io,id) {
  const room=await findActiveRoom(id,selection);
  if (room) io.to(id).emit('collaboration',view(room));
}
function attach(io,socket) {
  socket.on('get-collaboration',async (id,ack)=>{
    const reply=typeof ack==='function'?ack:()=>{};
    if (!consumeSocketRateLimit(socket,'roomOps')) return reply({ok:false,error:'Rate limited'});
    try {
      const check=await requireJoinedRoomMember(socket,id);
      if (!check.ok) return reply(check);
      const room=await findActiveRoom(check.roomId,selection);
      if (!room) return reply({ok:false,error:'Expired'});
      const state=view(room);
      socket.emit('collaboration',state);
      reply({ok:true,...state});
    } catch { if (typeof ack==='function') ack({ok:false,error:'Cannot load access'}); }
  });
  registerChange(socket,'set-role',async (p,ack,room)=>{
    const id=room.roomId;
    const target=room.participants.find(m=>authorId(id,String(m.user))===p.member);
    if (!target || String(target.user)===room.createdBy || !['editor','viewer'].includes(p.role))
      return ack({ok:false,error:'Choose an editor or viewer other than the owner'});
    const editors=new Set(room.restricted?room.editors:room.participants.map(m=>String(m.user)));
    if (p.role==='editor') editors.add(String(target.user));
    else editors.delete(String(target.user));
    if (!await saveCollaboration(id,{restricted:true,editors:[...editors]}))
      return ack({ok:false,error:'Room expired'});
    invalidateRoomAccessCache(id);
    console.info(JSON.stringify({event:'role-change',role:p.role,actorRole:'owner',at:new Date().toISOString()}));
    await publish(io,id);
    ack({ok:true});
  });
  registerChange(socket,'doubt-change',async (p,ack,access)=>{
    const id=access.roomId;
    const room=await findActiveRoom(id,'doubts figures');
    if (!room) return ack({ok:false,error:'Room expired'});
    const list=structuredClone(room.doubts||[]);
    const text=typeof p.text==='string'?p.text.trim():'';
    const by=authorId(id,socket.data.userId);
    const message={text,by,name:socket.data.username,at:Date.now()};
    const thread=list.find(d=>d.id===p.thread);
    if (p.action==='resolve' && thread && typeof p.resolved==='boolean') {
      thread.resolved=p.resolved;
    } else if (!text || text.length>800) {
      return ack({ok:false,error:'Use 1–800 characters'});
    } else if (p.action==='ask') {
      const f=room.figures?.find(item=>item.id===p.figureId);
      if (!f || list.length>=64) return ack({ok:false,error:'Choose an existing figure. Limit 64 threads.'});
      list.unshift({id:randomUUID(),figureId:f.id,title:f.title,resolved:false,messages:[message]});
    } else if (p.action==='reply' && thread && !thread.resolved && thread.messages.length<40) {
      thread.messages.push(message);
    } else return ack({ok:false,error:'Thread unavailable, resolved or full'});
    if (Buffer.byteLength(JSON.stringify(list))>262144) return ack({ok:false,error:'Discussion storage full'});
    if (!await saveCollaboration(id,{doubts:list})) return ack({ok:false,error:'Room expired'});
    await publish(io,id);
    ack({ok:true});
  });
}
module.exports={attach,publish};
