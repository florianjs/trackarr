import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createConnection, createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

// The operator assigns one envelope per second to B. C can send three
// until the fifth item, then only one. Rotate recipients at equal priority.
export function assignment(index:number,recipient:number) {
  assert(Number.isInteger(index) && index>=0 && index<8);
  assert(recipient===0 || recipient===1);
  const slow=index>=4;
  const slot=slow ? (index+recipient)%2 : index%2 ? 1 : (index/2+recipient)%2;
  const perSecond=slot===1 && !slow ? 3 : 1;
  return {slot,perSecond};
}

// Serialize each sender separately. A slow transfer cannot create a burst
// of overdue sends and C never borrows a slot from B.
export function pacer() {
  const last=[-Infinity,-Infinity];
  const pending=[Promise.resolve(),Promise.resolve()];
  return async function transfer(slot:number,perSecond:number,body:Buffer) {
    assert(body.length>0 && body.length<=64*1024);
    const previous=pending[slot]!;
    let release!:()=>void;
    pending[slot]=new Promise<void>(resolve=>{release=resolve;});
    try {
      await previous;
      const due=last[slot]!+1000/perSecond;
      while(performance.now()<due) await sleep(due-performance.now());
      const server=createServer(socket=>socket.end(body)).listen(0,'127.0.0.1');
      await once(server,'listening');
      try {
        const address=server.address();
        assert(address && typeof address!=='string');
        const socket=createConnection(address.port,'127.0.0.1');
        socket.setTimeout(1500,()=>socket.destroy(new Error('Delivery timeout')));
        const chunks:Buffer[]=[];
        for await(const chunk of socket) chunks.push(Buffer.from(chunk));
        const received=Buffer.concat(chunks);
        assert(body.equals(received));
        const atMs=performance.now();
        assert(atMs>=due);
        last[slot]=atMs;
        return {received,atMs};
      } finally { server.close(); }
    } finally { release(); }
  };
}
