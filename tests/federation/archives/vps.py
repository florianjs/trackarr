"""Relay the isolated exercise to two temporary VPS stores. No host mounts."""
from contextlib import ExitStack
from pathlib import Path
import os
import secrets
import shlex
import subprocess as sp
import sys

# Run inside an existing operator SSH session. No change to sshd, user keys,
# application configuration or databases. EOF releases this temporary store.
REMOTE = r"""
import json, os, signal, sys, tempfile, time
from pathlib import Path
def stop(*args):
    raise SystemExit(1)
signal.signal(signal.SIGHUP, stop)
signal.signal(signal.SIGTERM, stop)
signal.signal(signal.SIGALRM, stop)
signal.alarm(300)
os.umask(0o077)
stream=sys.stdin.buffer
with tempfile.TemporaryDirectory(dir='/tmp',prefix='trackarr-archive-') as name:
    root=Path(name)
    kit=root/'kit'/'scripts'
    kit.mkdir(parents=True)
    (kit/'archive.py').write_bytes(stream.read(int(stream.readline())))
    sys.path.insert(0,str(kit))
    import archive as a
    key=stream.readline().decode().strip()
    if not a.ID.fullmatch(key): raise ValueError()
    signers=root/'signers'
    signers.write_bytes(stream.readline())
    folder=root/'private'
    folder.mkdir()
    cfg=dict(root=str(folder),signers=str(signers),clearance=['/usr/bin/test','-e',str(signers)],
             writeUntil=time.time()+180,quotaBytes=12000000,versions=1,retainSeconds=3600,
             partialSeconds=180,bytesPerSecond=10000000,burstBytes=12000000)
    def call(role,op,data=b'',n=None):
        return a.handle(cfg,role,dict(id=key,op=op,n=n),data)
    raw=stream.read(int(stream.readline()))
    index=a.verify(raw,signers,key)
    for n in json.loads(call('write','begin',raw)):
        call('write','put',stream.read(min(a.BLOCK,index['bytes']-n*a.BLOCK)),n)
    call('write','commit')
    print('stored',flush=True)
    if stream.readline()!=b'release\n': raise ValueError()
    cfg.update(release=key,releaseUntil=time.time()+90)
    sys.stdout.buffer.write(call('read','index'))
    for i in range(len(index['blocks'])):
        sys.stdout.buffer.write(call('read','get',n=i))
    sys.stdout.buffer.flush()
print('released',flush=True)
"""


def main():
    hosts = sys.argv[1:]
    if len(set(hosts)) != 2 or len(hosts) != 2 or any(not h or h.startswith('-') for h in hosts):
        raise SystemExit('Usage: vps.py first-ssh-alias second-ssh-alias')
    name = 'trackarr-archive-' + secrets.token_hex(5)
    sources = ['scripts/archive.py','scripts/backup.sh','scripts/restore.sh','package.json',
               'tests/federation/archives/setup.sh','tests/federation/archives/exercise.py',
               *sorted(Path('server/db/migrations').glob('[0-9]*.sql'))]
    bundle = sp.check_output(['tar','--format=ustar','-cf','-',*sources],
                             env=dict(os.environ,COPYFILE_DISABLE='1'))
    command = f'head -c {len(bundle)} >/tmp/source.tar; tar xf /tmp/source.tar; bash tests/federation/archives/setup.sh'
    with ExitStack() as stack:
        lab = sp.Popen(['docker','run','--name',name,'--rm','--network','none','--memory','640m',
                        '--pids-limit','160','--cpus','1.5','-e','V3_RELAY=1','-i','trackarr-archive-lab:v3',
                        'bash','-ec',command], stdin=sp.PIPE, stdout=sp.PIPE)
        stack.enter_context(lab)
        stack.callback(sp.run, ['docker','stop','-t','2',name], stdout=sp.DEVNULL,stderr=sp.DEVNULL)
        lab.stdin.write(bundle)
        lab.stdin.flush()
        stores=[]
        done=False
        for line in iter(lab.stdout.readline,b''):
            if line.startswith(b'ARCHIVE '):
                _,key,signers,header,length=line.split()
                packet=lab.stdout.read(int(signers)+int(header)+int(length))
                size=int(header)+int(length)
                script=Path('scripts/archive.py').read_bytes()
                for host in hosts:
                    remote=stack.enter_context(sp.Popen(['ssh','-T','-oBatchMode=yes','-oForwardAgent=no',
                        '-oConnectTimeout=10',host,'python3 -I -c '+shlex.quote(REMOTE)],
                        stdin=sp.PIPE,stdout=sp.PIPE))
                    stores.append((host,remote))
                    remote.stdin.write(str(len(script)).encode()+b'\n'+script+key+b'\n'+
                                       packet[:int(signers)]+header+b'\n'+packet[int(signers):])
                    remote.stdin.flush()
                    assert remote.stdout.readline()==b'stored\n'
                    print('Verified deposit on',host,size,'bytes',flush=True)
                lab.stdin.write(b'ack\n')
                lab.stdin.flush()
            elif line==b'ORIGIN_REMOVED\n':
                assert len(stores)==2
                for host,peer in stores:
                    peer.stdin.write(b'release\n')
                    peer.stdin.flush()
                    body=peer.stdout.read(size)
                    assert len(body)==size and peer.stdout.readline()==b'released\n' and peer.wait()==0
                    lab.stdin.write(body)
                    lab.stdin.flush()
                    print('Retrieved and released',host,flush=True)
                done=True
            else:
                print(line.decode().strip(),flush=True)
        assert lab.wait()==0 and done


if __name__=='__main__':
    assert __debug__
    main()
