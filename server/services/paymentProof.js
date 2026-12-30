const multer = require('multer');
const sharp = require('sharp');
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:4*1024*1024,files:1,fields:4,fieldSize:1024}});
function receiveProof(req,res,next) {
  upload.single('screenshot')(req,res,err=>{
    if(err || !req.file?.buffer) return res.status(400).json({error:'A payment screenshot (JPG or PNG up to 4 MB) is required.'});
    const ref=String(req.body.transactionRef || '').trim();
    if(ref.length<3 || ref.length>120 || /[\x00-\x1f]/.test(ref))
      return res.status(400).json({error:'Valid transaction reference ID is required'});
    req.paymentRef=ref;
    next();
  });
}
async function cleanProof(buffer) {
  try {
    const image=sharp(buffer,{limitInputPixels:20000000,failOn:'warning'});
    const meta=await image.metadata();
    if(!['jpeg','png'].includes(meta.format) || meta.pages>1) return null;
    return await image.rotate().resize({width:2400,height:2400,fit:'inside',withoutEnlargement:true})
      .flatten({background:'#fff'}).jpeg({quality:90}).toBuffer();
  } catch {return null;}
}
module.exports={receiveProof,cleanProof};
