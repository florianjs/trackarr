// No host port or external route. Relay only HTTP tracker requests via stdin/stdout.
import {createServer} from 'node:http';
import {createInterface} from 'node:readline';
const active=new Map();
let number=0;
createInterface({input:process.stdin}).on('line',line=>{
  const {id,body}=JSON.parse(line);
  const response=active.get(id);
  if (!response) return;
  active.delete(id);
  response.writeHead(200,{'Content-Type':'text/plain','Cache-Control':'no-store'});
  response.end(Buffer.from(body,'base64'));
}).on('close',()=>process.exit(0));
createServer((req,res)=>{
  const address=req.socket.remoteAddress;
  if (req.method!=='GET'||!/^\/(announce|scrape)\?/.test(req.url)||req.url.length>2048||
      !/^198\.51\.100\.(11|12|13|14)$/.test(address)||active.size>8) {
    res.writeHead(403);res.end();return;
  }
  const id=++number;
  active.set(id,res);
  res.on('close',()=>active.delete(id));
  res.setTimeout(8000,()=>res.destroy());
  console.log(JSON.stringify({id,address,path:req.url}));
}).listen(8080,'0.0.0.0',()=>console.log('ready'));
