// Inside a network-disabled, disposable container. Only the two SSH
// socket mounts can reach the coordinator's temporary databases.
import {createConnection,createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';

const loopback='127.0.0.1';
async function relay(from,to) {
  const server=createServer(client=>{
    const upstream=createConnection(to);
    const close=()=>{client.destroy();upstream.destroy();};
    client.on('error',close).on('close',close);
    upstream.on('error',close).on('close',close);
    client.pipe(upstream).pipe(client);
  });
  server.listen(from);
  await once(server,'listening');
}

process.umask(0o077);
const input=createInterface({input:process.stdin});
const lines=input[Symbol.asyncIterator]();
const env=JSON.parse((await lines.next()).value);
await relay({host:loopback,port:5432},{path:'/pg.sock'});
await relay({host:loopback,port:6379},{path:'/redis.sock'});
await relay({path:'/run/lab/http'},{host:loopback,port:8080});
await relay({path:'/run/lab/internal'},{host:loopback,port:8090});
const tracker=spawn('/tracker',[],{env,stdio:'ignore'});
tracker.on('exit',code=>process.exit(code??1));
console.log('READY');
// EOF also arrives on disconnect. The container has a second hard timeout.
await lines.next();
tracker.kill('SIGTERM');
setTimeout(()=>process.exit(1),15_000).unref();
