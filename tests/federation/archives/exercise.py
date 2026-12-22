"""Run only in the isolated container created by run.sh."""
import io
import json
import os
from pathlib import Path
import shutil
import subprocess as sp
import sys
import time

assert Path('/.dockerenv').exists() and Path.cwd() == Path('/lab') and __debug__
sys.path.insert(0, '/lab/scripts')
import archive as a

sender = Path('/sender')
offline = Path('/offline')
host = Path('/etc/trackarr-lab')
script = host / 'archive.py'
guard = ['/usr/bin/test', '-e', '/etc/trackarr-lab/enabled']
enabled = host / 'enabled'
enabled.touch()
recipient = sp.check_output(['age-keygen', '-y', offline/'age.key']).decode().strip()
settings = dict(root=str(sender), recipient=recipient, signingKey='/sender/sign', uploads=True,
                signers=str(host/'signers'), targets={
                    site: dict(host=site, sshConfig='/sender/ssh', clearance=guard) for site in 'bc'})
policy = dict(versions=2, quotaBytes=12000000, retainSeconds=86400, partialSeconds=3600,
              bytesPerSecond=100000000, burstBytes=100000000, writeUntil=time.time()+3600,
              clearance=guard, signers=settings['signers'])


def save(site, **changes):
    path = host / (site+'.json')
    path.write_text(json.dumps(dict(policy, root='/'+site) | changes))
    path.chmod(0o644)


def execute(op, cfg, *args, refuse=False):
    path = offline / 'test.json'
    path.write_text(json.dumps(cfg))
    program = '/lab/scripts/archive.py' if op == 'pack' else script
    result = sp.run(['python3', '-I', program, op, path, *args], stdout=sp.PIPE,
                    stderr=sp.PIPE if refuse else None)
    assert (result.returncode != 0) == refuse, (op, args, result.returncode)
    return result.stdout.decode().strip()


def denied(fn, *args):
    try:
        fn(*args)
    except ValueError:
        return
    raise AssertionError('unexpected authorization')


def reader(site):
    return dict(host=site, sshConfig='/offline/ssh', root='/offline',
                signers='/offline/signers', maxBytes=12000000)


for site in 'bc':
    save(site)
execute('pack', settings | {'recipient': ''}, refuse=True)
env = Path('.env')
original = env.read_bytes()
env.write_bytes(b'')
execute('pack', settings, refuse=True)
env.write_bytes(original)
Path('uploads').rename('absent')
execute('pack', settings, refuse=True)
Path('absent').rename('uploads')
def sql(statement):
    sp.run(['runuser', '-u', 'postgres', '--', 'psql', '-v', 'ON_ERROR_STOP=1', '-qc', statement], check=True)


sql('ALTER TABLE users RENAME TO original_users; CREATE TABLE users (id integer)')
execute('pack', settings, refuse=True)
sql('DROP TABLE users; ALTER TABLE original_users RENAME TO users')
assert not list(sender.glob('*/index'))
key = execute('pack', settings)
assert a.ID.fullmatch(key)
bundle = sender / key
raw = (bundle/'index').read_bytes()
payload = (bundle/'payload').read_bytes()
assert b'synthetic-secret-only' not in payload and b'987654321' not in payload
assert b'trackarr-env' not in raw and b'migration' not in raw
target = settings['targets']['b']
assert len(payload) > a.BLOCK
for invalid in [b'', b'plain dump', payload[:-1]]:
    (bundle/'payload').write_bytes(invalid)
    execute('send', settings, key, 'b', refuse=True)
(bundle/'payload').write_bytes(payload)
assert not list(Path('/b').iterdir())
print('OK fresh encrypted generation only, rejects empty, incomplete and plaintext inputs')
disabled = host / 'disabled'
enabled.rename(disabled)
execute('send', settings, key, 'b', refuse=True)
denied(a.rpc, target, key, 'begin', raw)
disabled.rename(enabled)
denied(a.rpc, target, key, 'index')
denied(a.rpc, reader('b'), key, 'begin', raw)
denied(a.rpc, reader('b'), key, 'index')
denied(a.rpc, target, key, 'begin', raw.replace(b'"bytes":', b'"bytes":1'))
assert a.rpc(target, key, 'begin', raw) == b'[0,1]'
denied(a.rpc, target, key, 'put', b'corrupt', 0)
save('b', bytesPerSecond=1, burstBytes=a.BLOCK)
Path('/b/.budget').write_text(json.dumps(dict(at=time.time(), left=0)))
denied(a.rpc, target, key, 'put', payload[:a.BLOCK], 0)
# Repeating an accepted index is a transfer too.
denied(a.rpc, target, key, 'begin', raw)
Path('/b/.budget').unlink()
save('b')
assert a.rpc(target, key, 'put', payload[:a.BLOCK], 0) == b'ok'
denied(a.rpc, target, key, 'commit')
assert not (Path('/b')/key).exists()
assert a.rpc(target, key, 'begin', raw) == b'[1]'
enabled.rename(disabled)
denied(a.rpc, target, key, 'put', payload[a.BLOCK:], 1)
disabled.rename(enabled)
execute('send', settings, key, 'b')
execute('send', settings, key, 'b')
execute('send', settings, key, 'c')
print('OK forced roles, both gates, signature, transfer budget, partial commit refused, resume and replay')
for site in 'bc':
    folder = Path('/'+site)/key
    assert (folder/'index').read_bytes() == raw
    assert (folder/'0').read_bytes() + (folder/'1').read_bytes() == payload
    user = 'vault' if site == 'b' else 'vaultc'
    assert sp.run(['runuser', '-u', user, '--', 'test', '-r', '/offline/age.key']).returncode != 0
    assert sp.run(['runuser', '-u', user, '--', 'test', '-r', '/sender/sign']).returncode != 0
second = execute('pack', settings)
assert second != key
save('b', quotaBytes=5500000)
execute('send', settings, second, 'b', refuse=True)
save('b', versions=1)
execute('send', settings, second, 'b', refuse=True)
save('b')
assert a.rpc(target, second, 'begin', (sender/second/'index').read_bytes()) == b'[0,1]'
pending = Path('/b')/(second+'.pending')
os.utime(pending, (0, 0))
sp.run(['runuser', '-u', 'vault', '--', 'python3', '-I', script, 'clean', host/'b.json'], check=True)
assert not pending.exists()
save('b', retainSeconds=1)
# Old enough for retention, so only the last-copy check can refuse.
os.utime(Path('/b')/key, (0, 0))
pruned = sp.run(['runuser', '-u', 'vault', '--', 'python3', '-I', script,
                 'prune', host/'b.json', key], stderr=sp.PIPE)
assert pruned.returncode != 0 and b'no newer verified generation' in pruned.stderr, pruned.stderr
assert (Path('/b')/key/'index').read_bytes() == raw
print('OK quotas, expiry and last-copy protection on both complete stores')

def check_restore(dest):
    checked = sp.check_output(['bash', '/offline/clean/scripts/restore.sh', '--verify',
                               next(dest.glob('*.sql.gz.age')), '--identity', offline/'age.key',
                               '--uploads', next(dest.glob('*.tar.gz.age'))])
    assert b'2 tables, 1000 users, 1 torrents' in checked, checked


size, header = len(payload), len(raw)
relay = os.getenv('V3_RELAY') == '1'
if relay:
    signers = (offline/'signers').read_bytes()
    print('ARCHIVE', key, len(signers), len(raw), len(payload), flush=True)
    sys.stdout.buffer.write(signers + raw + payload)
    sys.stdout.buffer.flush()
    assert sys.stdin.buffer.readline() == b'ack\n'
    del payload, raw

# Simulate losing the entire origin. Only the offline kit and custodians remain.
sp.run(['pg_dropcluster', '--stop', '17', 'main'], check=True)
os.chdir('/')
shutil.rmtree('/lab')
shutil.rmtree(sender)
enabled.unlink()
sp.run(['pg_createcluster', '--start', '17', 'main'], check=True, stdout=sp.DEVNULL)
os.environ['PATH'] = '/offline/clean/bin:' + os.environ['PATH']
if relay:
    print('ORIGIN_REMOVED', flush=True)
    for site in ('first-host', 'second-host'):
        index = a.verify(sys.stdin.buffer.read(header),
                         offline/'signers', key)
        ciphertext = sys.stdin.buffer.read(size)
        for i in range(len(index['blocks'])):
            a.check_block(index, i, ciphertext[i*a.BLOCK:(i+1)*a.BLOCK])
        dest = offline/site
        dest.mkdir()
        a.unpack(io.BytesIO(ciphertext), key, offline/'age.key', dest)
        check_restore(dest)
        print('OK restore.sh --verify from VPS', site)
for site in 'bc':
    config = reader(site)
    execute('recover', config, key, offline/'age.key', refuse=True)
    save(site, release=key, releaseUntil=time.time()-1)
    denied(a.rpc, config, key, 'index')
    save(site, release=second, releaseUntil=time.time()+120)
    denied(a.rpc, config, key, 'index')
    save(site, release=key, releaseUntil=time.time()+120)
    if site == 'b':
        part = Path('/b')/key/'1'
        correct = part.read_bytes()
        part.write_bytes(correct[:-1])
        execute('recover', config, key, offline/'age.key', refuse=True)
        assert not (offline/key).exists()
        partial = offline / ('.'+key+'.partial') / 'payload'
        assert partial.stat().st_size == a.BLOCK
        # Neither store can serve a whole copy during this attempt.
        other = Path('/c')/key/'0'
        first = other.read_bytes()
        other.write_bytes(b'broken')
        save('c', release=key, releaseUntil=time.time()+120)
        execute('recover', reader('c'), key, offline/'age.key')
        check_restore(offline/key)
        (offline/key).rename(offline/'combined')
        assert not partial.exists()
        print('OK resumed the same generation across stores with complementary damage')
        part.write_bytes(correct)
        other.write_bytes(first)
        save('c')
    execute('recover', config, key, offline/'wrong.key', refuse=True)
    assert not (offline/key).exists()
    execute('recover', config, key, offline/'age.key')
    execute('recover', config, key, offline/'age.key', refuse=True)
    dest = offline/key
    metadata = json.loads((dest/'manifest.json').read_bytes())
    assert metadata['id'] == key and len(metadata['files']) == 3
    assert metadata['postgres'].startswith('17.') and metadata['pgDump'].startswith('pg_dump')
    for entry in metadata['files']:
        name = entry['name']
        output = sp.check_output(['age', '-d', '-i', offline/'age.key', dest/name])
        if 'env-' in name:
            assert output == original
        elif 'db-' in name:
            assert b'987654321' in sp.check_output(['gzip', '-dc'], input=output)
        else:
            assert sp.check_output(['tar', 'tzf', '-'], input=output).splitlines() == [b'uploads/', b'uploads/legacy.bin']
    check_restore(dest)
    print('OK restore.sh --verify from', site, 'in a fresh PostgreSQL cluster')
    dest.rename(offline/('verified-'+site))
print('OK origin removed, release by generation, wrong identity and corruption refused, DB + env + legacy uploads recovered twice')
print('Verified ciphertext bytes per site', size, 'index bytes', header, 'parts', 2)
