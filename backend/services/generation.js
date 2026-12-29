'use strict';
const {randomUUID}=require('node:crypto');
const mongoose=require('mongoose');
const {getStorageMode}=require('./roomPersistence');
const {authorId}=require('./sessions');
const grants=new Map();
const users=new Map();
const active=new Set();
let lastDay='',total=0;
// Global cap also bounds unique mock users and active preview grants.
// Live calls require MongoDB so restarting the process cannot reset the cap.
const Budget=mongoose.model('MapBudget',new mongoose.Schema({
  _id:String,count:Number,users:mongoose.Schema.Types.Mixed,expiresAt:{type:Date,expires:0}
}));
async function reserve(user,provider) {
  const day=new Date().toISOString().slice(0,10);
  if (active.has(user) || active.size>=2) return false;
  active.add(user);
  let allowed=false;
  try {
    if (provider==='gemini') {
      if (getStorageMode()!=='mongodb') return false;
      const field='users.'+authorId('budget-'+day,user);
      await Budget.updateOne({_id:day},{$setOnInsert:{count:0,users:{},expiresAt:new Date(Date.now()+172800000)}},{upsert:true});
      const result=await Budget.updateOne({_id:day,count:{$lt:20},$or:[{[field]:{$lt:3}},{[field]:{$exists:false}}]},
        {$inc:{count:1,[field]:1}});
      allowed=!!result.matchedCount;
    } else {
      if (day!==lastDay) {users.clear();total=0;lastDay=day;}
      const used=users.get(user)||0;
      if (total<20 && used<3) {users.set(user,used+1);total++;allowed=true;}
    }
    return allowed;
  } finally {if (!allowed) active.delete(user);}
}
function release(user) {active.delete(user);}
function issue(record) {
  const id=randomUUID();
  grants.set(id,{...record,until:Date.now()+120000});
  setTimeout(()=>grants.delete(id),120000).unref();
  return id;
}
function verify(id,user,roomId,base,consume=false) {
  const item=grants.get(id);
  if (!item || item.user!==user || item.roomId!==roomId || item.base!==base || Date.now()>=item.until) return null;
  if (consume) grants.delete(id);
  return item;
}
function selection(room,p) {
  const {start,end,text,version}=p;
  if (!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||
    end>room.notes.length || version!==(room.notesVersion||0) || typeof text!=='string' ||
    text!==room.notes.slice(start,end) || text.length>1200 || Buffer.byteLength(text)>3600 ||
    text.trim().length<8 || text.trim()===room.notes.trim()) return false;
  const normal=s=>String(s||'').normalize('NFKC').toLowerCase();
  const value=normal(text);
  const names=[room.creatorName,...room.participants.map(m=>m.userName)];
  if (names.some(n=>n && value.includes(normal(n))) || value.includes(normal(room.roomId))) return false;
  // Prefer false positives over exporting contact details, IDs, reference codes or credentials.
  if (/[^\p{L}\p{M}\p{N} .,!?()'’\n\r\-→]/u.test(text) ||
      /(?:password|secret|bearer|token|api[ -]?key|https?|www\.|\d{5}|[a-z0-9-]{28,}|[a-z0-9-]+\.[a-z]{2,}\b)/iu.test(value)) return false;
  return true;
}
module.exports={reserve,release,issue,verify,selection};
