import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { archiveBinding } from '../server/federation/archive';
import { requestSchema } from '../server/federation/protocol';

describe('private archive storage', () => {
  it('pins an exact local agreement and keeps deposit rights off the catalogue channel', () => {
    const binding = { id: 'a'.repeat(64), generation: randomUUID() };
    expect(archiveBinding.safeParse(binding).success).toBe(true);
    for (const change of [{ id: 'b.example' }, { generation: '' }, { generation: '*' }, { role: 'read' }]) {
      expect(archiveBinding.safeParse({ ...binding, ...change }).success).toBe(false);
    }
    for (const action of ['begin', 'put', 'commit', 'prune', 'get', 'release']) {
      expect(requestSchema.safeParse({ ...binding, action }).success).toBe(false);
    }
  });

  const python = (body: string) => spawnSync('python3', ['-I', '-c', `
import importlib.util, json, os, signal, sys, tempfile, time
from pathlib import Path
spec = importlib.util.spec_from_file_location('archive', sys.argv[1])
sys.dont_write_bytecode = True
archive = importlib.util.module_from_spec(spec)
spec.loader.exec_module(archive)
${body}`, resolve('scripts/archive.py')], { encoding: 'utf8', timeout: 20000 });

  it('recovers from a reservation interrupted before its index is written', () => {
    const run = python(`
root = Path(tempfile.mkdtemp()).resolve()
root.chmod(0o700)
key = 'a' * 32
policy = dict(root=str(root), signers='', writeUntil=time.time() + 60, quotaBytes=10**6, versions=2,
              partialSeconds=600, bytesPerSecond=10**8, burstBytes=10**8)
archive.clearance = lambda config: None
archive.verify = lambda raw, signers, name: json.loads(raw)['index']
body = json.dumps({'index': {'bytes': 10, 'blocks': [{}]}}).encode()
begin = lambda: archive.handle(policy, 'write', {'id': key, 'op': 'begin'}, body)
write = archive.atomic
def crash(path, data):
    if path.name == 'index':
        os._exit(9)
    write(path, data)
if os.fork() == 0:
    archive.atomic = crash
    begin()
assert os.WEXITSTATUS(os.wait()[1]) == 9
assert not (root / (key + '.pending')).exists()
archive.handle(policy, 'maintain', {'id': key, 'op': 'clean'}, b'')
assert json.loads(begin()) == [0]
assert sorted(p.name for p in root.iterdir() if p.is_dir()) == [key + '.pending']
archive.shutil.rmtree(root)
print('ok')`);
    expect(run.stderr).toBe('');
    expect(run.stdout.trim()).toBe('ok');
  });

  it('turns a storage timeout into an ordinary refusal and stops the SSH client', () => {
    const run = python(`
popen, started = archive.sp.Popen, []
def slow(cmd, **options):
    started.append(popen(['sleep', '30'], **options))
    return started[0]
archive.sp.Popen = slow
alarm = signal.alarm
archive.signal.alarm = lambda seconds: alarm(min(seconds, 1))
try:
    archive.rpc({'host': 'b', 'sshConfig': '/dev/null'}, 'a' * 32, 'get')
except OSError as error:
    print(type(error).__name__, started[0].poll() is not None)`);
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe('TimeoutError True');
  });
});
