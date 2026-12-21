import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, realpath, statfs, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import bencode from 'bencode';
import { MAX_TORRENT_BYTES, prepareSeed } from '../../shared/utils/release/crossSeed';

export type Owned = { path:string; identity:string };
export class InvalidData extends Error {}
type Part = {path:string; size:number};
type Info = { files?:{path:Uint8Array[];length:number}[]; pieces:Uint8Array; 'piece length':number };

export async function layout(root:string, hash:string) {
  const path = join(root,hash+'.torrent');
  if ((await lstat(path)).size>MAX_TORRENT_BYTES) throw new Error('Oversized metadata');
  const seed = prepareSeed(await readFile(path),'rescue','');
  if (seed.hash!==hash) throw new Error('Wrong torrent');
  const info:Info = bencode.decode(seed.torrent).info;
  const parts:Part[] = info.files?.map(f=>({
    path:join(seed.name,...f.path.map(p=>Buffer.from(p).toString('utf8'))), size:f.length,
  })) ?? [{path:seed.name,size:seed.size}];
  return {seed,parts,pieces:Buffer.from(info.pieces),pieceLength:info['piece length']};
}
export type Layout = Awaited<ReturnType<typeof layout>>;

export async function directory(root:string) {
  if (await realpath(root)!==root || !(await lstat(root)).isDirectory()) throw new Error('Unsafe directory');
}

export async function mounted(root:string, id:string) {
  await directory(root);
  const marker = join(root,'.trackarr-volume');
  if (!(await lstat(marker)).isFile() || (await readFile(marker,'utf8')).trim()!==id) throw new Error('Wrong volume');
}

export async function space(root:string, size:number) {
  const stats = await statfs(root,{bigint:true});
  if (stats.bavail*stats.bsize<BigInt(size)*12n/10n) throw new Error('Insufficient disk space');
}

const identity = (s:{dev:bigint;ino:bigint}) => s.dev+':'+s.ino;
export async function intact(file:Owned) {
  const s = await lstat(file.path,{bigint:true});
  if (!s.isFile() || s.nlink!==1n || identity(s)!==file.identity ||
      await realpath(file.path)!==file.path) throw new Error('Managed file replaced');
}

export async function removeOwned(file:Owned) {
  try { await intact(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code==='ENOENT') return;
    throw error;
  }
  await unlink(file.path);
}

// Read the original v1 byte stream, including pieces spanning several files.
// A second pass from disk without a sink is the restore probe. No entire
// torrent or piece is buffered. The rate applies even to verification reads.
export async function stream(layout:Layout, source:string, rate:number,
  guard:()=>Promise<void>, output?:string, owned:Owned[]=[]) {
  const {parts,pieces,pieceLength} = layout;
  const buffer = Buffer.alloc(Math.min(64*1024,Math.floor(rate/2)));
  let piece = createHash('sha1'), position = 0, index = 0;
  await directory(source);
  for (const part of parts) {
    await guard();
    const path = join(source,part.path);
    if (await realpath(path)!==path || !(await lstat(path)).isFile()) throw new Error('Unsafe source');
    const input = await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
    try {
      const stats = await input.stat();
      if (!stats.isFile() || stats.size!==part.size) throw new InvalidData('Incomplete file');
      const target = output && join(output,part.path);
      if (target) {
        await mkdir(dirname(target),{recursive:true,mode:0o700});
        await directory(dirname(target));
      }
      const sink = target ? await open(target,'wx',0o600) : undefined;
      try {
        if (sink && target) owned.push({path:target,identity:identity(await sink.stat({bigint:true}))});
        let remaining = part.size;
        while (remaining>0) {
          const n = Math.min(buffer.length,remaining,pieceLength-position);
          await sleep(Math.ceil(n*1000/rate));
          await guard();
          if ((await input.read(buffer,0,n,null)).bytesRead!==n) throw new Error('Short read');
          piece.update(buffer.subarray(0,n));
          position+=n;
          remaining-=n;
          if (position===pieceLength) {
            if (!piece.digest().equals(pieces.subarray(index,index+20))) throw new InvalidData('Invalid piece');
            piece=createHash('sha1');
            index+=20;
            position=0;
          }
          if (sink && (await sink.write(buffer,0,n,null)).bytesWritten!==n) throw new Error('Short write');
        }
        await sink?.sync();
      } finally { await sink?.close(); }
    } finally { await input.close(); }
  }
  if (position && !piece.digest().equals(pieces.subarray(index,index+20))) throw new InvalidData('Invalid last piece');
  await guard();
}
