'use strict';
const {authMiddleware}=require('../middleware/authMiddleware');
const {isValidRoomId}=require('../middleware/validators');
const {checkRoomAccess,normalizeRoomId}=require('../services/roomPersistence');
const {roleFor}=require('../socket/socketGuard');
const {active}=require('../services/sessions');
const budget=require('../services/generation');
const adapter=require('../services/mapProvider');

module.exports=function mapRoutes(provider) {
  const router=require('express').Router();
  router.use(authMiddleware);
  router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
  router.get('/status',(_req,res)=>res.json({success:true,data:{provider}}));
  router.post('/generate',async (req,res)=>{
    const reject=(status,message)=>res.status(status).json({success:false,message});
    if (provider==='off') return reject(503,'Generation is disabled.');
    const p=req.body||{};
    const roomId=normalizeRoomId(p.roomId);
    if (!isValidRoomId(roomId) || p.provider!==provider || p.consent!==true ||
        !Number.isSafeInteger(p.base) || !Number.isSafeInteger(p.version) ||
        Object.keys(p).some(k=>!['roomId','start','end','text','version','base','consent','provider'].includes(k)))
      return reject(400,'Check the selection and opt in again.');
    const user=req.user._id;
    const controller=new AbortController();
    res.once('close',()=>{if (!res.writableEnded) controller.abort();});
    let reserved=false;
    async function allowed() {
      const {room}=await checkRoomAccess(roomId,user,'roomId createdBy creatorName participants editors restricted notes notesVersion figureVersion');
      if (!room || roleFor(room,user)==='viewer' || !await active(req.session)) return 403;
      if (p.base!==(room.figureVersion||0) || !budget.selection(room,p)) return 409;
      return 200;
    }
    try {
      let status=await allowed();
      if (status===403) return reject(403,'Active editor access required.');
      if (status!==200) return reject(409,'Select a saved excerpt without names, links, identifiers or private information. Refresh if the room changed.');
      reserved=await budget.reserve(user,provider);
      if (!reserved) return reject(429,'Generation limit reached or busy. No retry was sent.');
      if (controller.signal.aborted) return;
      const result=await adapter.generate({provider,key:process.env.GEMINI_API_KEY,text:p.text,signal:controller.signal});
      status=await allowed();
      if (status!==200) return reject(status,'Access or source changed. Select again.');
      if (controller.signal.aborted) return;
      const grant=budget.issue({user,roomId,base:p.base,version:p.version});
      return res.json({success:true,data:{...result,grant,base:p.base,version:p.version,provider}});
    } catch(e) {
      if (!res.destroyed) return reject(e.message==='Provider timeout'?504:502,
        e.message==='Provider timeout'?'Generation timed out.':'Generation unavailable or rejected. No changes applied.');
    } finally {if (reserved) budget.release(user);}
  });
  return router;
};
