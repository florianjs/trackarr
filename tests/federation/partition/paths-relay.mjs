// Socket to TCP bridges between the disposable containers and the SSH mounts.
import {createConnection,createServer} from 'node:net';
import {once} from 'node:events';

process.umask(0o077);
const local=port=>({host:'127.0.0.1',port});
for(const [from,to] of [[{path:'/io/http-near'},local(8080)],
  [local(5433),{path:'/io/pg-far'}],[local(6380),{path:'/io/redis-far'}]]) {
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
