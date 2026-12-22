#!/usr/bin/env python3
"""Trackarr private backup pilot. See doc/guide/archive-storage.md."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import subprocess as sp
import sys
import tempfile
import time

PROJECT = Path(__file__).resolve().parents[1]
BLOCK = 4 * 1024 * 1024
MAX_BLOCKS = 16384
MAX_INDEX = 2 * 1024 * 1024
AGE = b'age-encryption.org/v1\n'
NAMESPACE = 'trackarr-archive-v1'
ID = re.compile('[0-9a-f]{32}')
DIGEST = re.compile('[0-9a-f]{64}')


class Refused(ValueError):
    """Fixed operator-facing reasons only."""


def require(ok, reason='invalid archive'):
    if not ok:
        raise Refused(reason)


def encode(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def number(value, maximum=2**60):
    require(type(value) is int and 0 < value <= maximum, 'invalid limit')
    return value


def private(path):
    path = Path(path)
    require(path.is_absolute() and not path.is_symlink(), 'use an absolute private path')
    path = path.resolve()
    require(path != PROJECT and PROJECT not in path.parents, 'keep archive data outside the application')
    return path


def storage(path):
    path = private(path)
    mode = path.stat()
    require(path.is_dir() and mode.st_uid == os.geteuid() and not mode.st_mode & 0o077,
            'storage must be owned by this account and private')
    return path


def run(cmd, **kwargs):
    return sp.run(cmd, check=True, stderr=sp.DEVNULL, **kwargs)


def clearance(config):
    # The command is administrator configuration, never part of a request.
    cmd = config['clearance']
    require(isinstance(cmd, list) and cmd and os.path.isabs(cmd[0]), 'missing clearance command')
    run(cmd, stdin=sp.DEVNULL, stdout=sp.DEVNULL, timeout=15)


def verify(raw, signers, expected):
    require(0 < len(raw) <= MAX_INDEX)
    record = json.loads(raw)
    require(encode(record) == raw and set(record) == {'index', 'signature'})
    index = record['index']
    require(set(index) == {'id', 'bytes', 'blocks', 'format'} and index['format'] == NAMESPACE)
    require(ID.fullmatch(expected) and index['id'] == expected)
    size = number(index['bytes'], MAX_BLOCKS * BLOCK)
    hashes = index['blocks']
    require(isinstance(hashes, list) and len(hashes) == (size + BLOCK - 1) // BLOCK)
    require(all(DIGEST.fullmatch(h) for h in hashes))
    with tempfile.NamedTemporaryFile() as signature:
        signature.write(record['signature'].encode('ascii'))
        signature.flush()
        run(['ssh-keygen', '-Y', 'verify', '-I', 'trackarr', '-n', NAMESPACE,
             '-f', signers, '-s', signature.name], input=encode(index), stdout=sp.DEVNULL, timeout=10)
    return index


def filenames(stamp, uploads):
    require(re.fullmatch(r'[0-9]{8}-[0-9]{6}', stamp) and type(uploads) is bool)
    result = [f'trackarr-db-{stamp}.sql.gz.age', f'trackarr-env-{stamp}.age']
    if uploads:
        result.append(f'trackarr-uploads-{stamp}.tar.gz.age')
    return result


def pack(config):
    root = storage(config['root'])
    recipient = config['recipient']
    require(re.fullmatch('age1[a-z0-9]{58,200}', recipient) and not (PROJECT / recipient).exists(),
            'a single native age recipient is required')
    require((PROJECT / '.env').read_bytes().strip(), 'empty configuration')
    uploads = config['uploads']
    require(type(uploads) is bool)
    # A gzip file and even a valid pg_dump can describe an empty database.
    check = ['docker', 'compose', '-f', 'docker-compose.prod.yml', 'exec', '-T', 'postgres',
             'sh', '-c', 'PGPASSWORD="$POSTGRES_PASSWORD" exec psql -X -v ON_ERROR_STOP=1 '
             '-U "$POSTGRES_USER" -d "$POSTGRES_DB" -At']
    query = b"SELECT current_setting('server_version') WHERE EXISTS (SELECT 1 FROM public.users) AND to_regclass('public.torrents') IS NOT NULL;"
    postgres = run(check, cwd=PROJECT, input=query, stdout=sp.PIPE).stdout.decode().strip()
    require(postgres, 'missing application schema or empty member table')
    key = secrets.token_hex(16)
    with tempfile.TemporaryDirectory(dir=root) as work:
        scratch = Path(work)
        source = scratch / 'source'
        source.mkdir()
        # Only the successful output of this fresh, encrypted execution is
        # eligible for signing. Never glob the local or hosted backup history.
        env = dict(os.environ, BACKUP_DIR=str(source), BACKUP_RETENTION_DAYS='0',
                   BACKUP_AGE_RECIPIENT=recipient, BACKUP_UPLOADS=str(uploads).lower())
        run(['bash', PROJECT / 'scripts/backup.sh'], cwd=PROJECT, env=env, stdout=sp.DEVNULL)
        db, = source.glob('trackarr-db-*.sql.gz.age')
        stamp = db.name[len('trackarr-db-'):-len('.sql.gz.age')]
        names = filenames(stamp, uploads)
        require(sorted(p.name for p in source.iterdir()) == sorted(names), 'incomplete backup')
        manifest = {'id': key, 'stamp': stamp, 'uploads': uploads, 'files': [], 'postgres': postgres,
                    'version': json.loads((PROJECT / 'package.json').read_text())['version'],
                    'migration': max(p.name for p in (PROJECT / 'server/db/migrations').glob('[0-9]*.sql')),
                    'pgDump': run(['docker', 'compose', '-f', 'docker-compose.prod.yml', 'exec',
                                   '-T', 'postgres', 'pg_dump', '--version'], cwd=PROJECT,
                                  stdout=sp.PIPE).stdout.decode().strip()}
        require(manifest['pgDump'] and manifest['version'])
        for name in names:
            item = source / name
            require(item.is_file() and not item.is_symlink() and item.stat().st_size > 128)
            with item.open('rb') as f:
                require(f.read(len(AGE)) == AGE, 'unencrypted backup')
                f.seek(0)
                checksum = hashlib.file_digest(f, 'sha256').hexdigest()
            manifest['files'].append({'name': name, 'size': item.stat().st_size, 'sha256': checksum})
        sealed = run(['age', '-r', recipient], input=encode(manifest), stdout=sp.PIPE).stdout
        require(sealed.startswith(AGE) and len(sealed) <= 65536)
        out = scratch / 'generation'
        out.mkdir()
        with (out / 'payload').open('wb') as stream:
            stream.write(len(sealed).to_bytes(4, 'big'))
            stream.write(sealed)
            for name in names:
                with (source / name).open('rb') as f:
                    shutil.copyfileobj(f, stream)
        size = number((out / 'payload').stat().st_size, MAX_BLOCKS * BLOCK)
        with (out / 'payload').open('rb') as f:
            blocks = [digest(chunk) for chunk in iter(lambda: f.read(BLOCK), b'')]
        index = {'id': key, 'bytes': size, 'blocks': blocks, 'format': NAMESPACE}
        signature = run(['ssh-keygen', '-Y', 'sign', '-n', NAMESPACE, '-f', config['signingKey'], '-'],
                        input=encode(index), stdout=sp.PIPE).stdout.decode('ascii')
        raw = encode({'index': index, 'signature': signature})
        verify(raw, config['signers'], key)
        (out / 'index').write_bytes(raw)
        out.rename(root / key)
    print(key)


def check_block(index, n, data):
    require(type(n) is int and 0 <= n < len(index['blocks']))
    require(len(data) == min(BLOCK, index['bytes'] - n * BLOCK)
            and digest(data) == index['blocks'][n], 'block mismatch')


def check_generation(folder, index):
    for n in range(len(index['blocks'])):
        check_block(index, n, (folder / str(n)).read_bytes())


def atomic(path, data):
    temp = path.with_name('.next')
    with temp.open('wb') as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    temp.replace(path)


def charge(root, policy, amount, now):
    # One persisted bucket for both directions of this storage agreement.
    rate = number(policy['bytesPerSecond'])
    burst = number(policy['burstBytes'])
    require(burst >= BLOCK, 'burst must fit one block')
    path = root / '.budget'
    saved = json.loads(path.read_bytes()) if path.exists() else {'at': now, 'left': burst}
    available = min(burst, saved['left'] + max(0, now - saved['at']) * rate)
    require(available >= amount, 'budget exhausted, retry later')
    atomic(path, encode({'at': max(now, saved['at']), 'left': available - amount}))


def inventory(root, policy, now):
    # A pending directory reserves its full signed size even if empty.
    used = count = 0
    for folder in root.iterdir():
        if re.fullmatch(r'\.[0-9a-f]{32}\.new', folder.name) and not folder.is_symlink():
            # Left by an interrupted reservation. The caller holds the lock.
            shutil.rmtree(folder)
            continue
        if not re.fullmatch(r'[0-9a-f]{32}(\.pending)?', folder.name):
            continue
        require(not folder.is_symlink() and folder.is_dir())
        record = folder / 'index'
        if folder.suffix and now - folder.stat().st_mtime >= number(policy['partialSeconds']):
            shutil.rmtree(folder)
            continue
        raw = record.read_bytes()
        used += len(raw) + number(json.loads(raw)['index']['bytes'])
        count += 1
    return used, count


def handle(config, role, request, body):
    # The role and contract file come from sshd's forced command. Neither
    # SSH_ORIGINAL_COMMAND nor any request field can choose a storage root.
    root = storage(config['root'])
    key, op = request['id'], request['op']
    require(ID.fullmatch(key))
    final = root / key
    pending = root / (key + '.pending')
    with (root / '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        now = time.time()
        if role == 'read':
            # Separate, manually opened grant for a named generation. No
            # connection to the missing origin or automatic link reactivation.
            require(config.get('release') == key and now < config['releaseUntil'], 'release closed')
            require(op in ('index', 'get') and final.is_dir() and not final.is_symlink())
            raw = (final / 'index').read_bytes()
            if op == 'index':
                charge(root, config, len(raw), now)
                return raw
            n = request['n']
            index = json.loads(raw)['index']
            require(type(n) is int and 0 <= n < len(index['blocks']))
            block = (final / str(n)).read_bytes()
            check_block(index, n, block)
            charge(root, config, len(block), now)
            return block

        if role == 'maintain':
            inventory(root, config, now)
            if op == 'clean':
                return b'ok'
            require(op == 'prune' and final.is_dir() and not final.is_symlink())
            require(now - final.stat().st_mtime >= number(config['retainSeconds']), 'retention active')
            for other in root.iterdir():
                if (ID.fullmatch(other.name) and not other.is_symlink()
                        and other.stat().st_mtime > final.stat().st_mtime):
                    valid = verify((other / 'index').read_bytes(), config['signers'], other.name)
                    check_generation(other, valid)
                    shutil.rmtree(final)
                    return b'ok'
            raise Refused('no newer verified generation')

        require(role == 'write' and op in ('begin', 'put', 'commit'))
        require(now < config['writeUntil'], 'deposit closed')
        clearance(config)
        now = time.time()
        require(now < config['writeUntil'], 'deposit closed')
        used, count = inventory(root, config, now)
        if op == 'begin':
            index = verify(body, config['signers'], key)
            if final.exists() or pending.exists():
                existing = final if final.exists() else pending
                require((existing / 'index').read_bytes() == body, 'conflicting generation')
                charge(root, config, len(body), now)
                if final.exists():
                    check_generation(final, index)
                    return b'complete'
            else:
                require(count < number(config['versions']) and
                        used + index['bytes'] + len(body) <= number(config['quotaBytes']), 'quota exhausted')
                charge(root, config, len(body), now)
                # A reservation without its index would block every later
                # write. Name it only once complete, under the same lock.
                draft = root / ('.' + key + '.new')
                draft.mkdir()
                try:
                    atomic(draft / 'index', body)
                    draft.rename(pending)
                except BaseException:
                    shutil.rmtree(draft, ignore_errors=True)
                    raise
            return encode([i for i in range(len(index['blocks'])) if not (pending / str(i)).exists()])
        require(pending.is_dir(), 'no pending generation')
        raw = (pending / 'index').read_bytes()
        index = json.loads(raw)['index']
        if op == 'put':
            n = request['n']
            check_block(index, n, body)
            charge(root, config, len(body), now)
            part = pending / str(n)
            if part.exists():
                check_block(index, n, part.read_bytes())
            else:
                atomic(part, body)
        else:
            verify(raw, config['signers'], key)
            check_generation(pending, index)
            os.utime(pending)
            pending.rename(final)
        return b'ok'


def serve(path, role):
    signal.alarm(120)
    header = sys.stdin.buffer.readline(256)
    require(header.endswith(b'\n'))
    request = json.loads(header)
    size = request['length']
    require(type(size) is int and 0 <= size <= BLOCK)
    data = sys.stdin.buffer.read(size)
    require(len(data) == size)
    reply = handle(json.loads(path.read_bytes()), role, request, data)
    sys.stdout.buffer.write(reply)


def expired(signum, frame):
    raise TimeoutError('storage request timed out')


def rpc(target, key, op, data=b'', n=None):
    require(ID.fullmatch(key) and re.fullmatch('[a-zA-Z0-9][a-zA-Z0-9.-]*', target['host']))
    request = encode({'id': key, 'op': op, 'length': len(data), 'n': n}) + b'\n'
    cmd = ['ssh', '-T', '-F', target['sshConfig'], '-oBatchMode=yes', '-oIdentitiesOnly=yes',
           '-oStrictHostKeyChecking=yes', '-oForwardAgent=no', '-oClearAllForwardings=yes',
           '-oConnectTimeout=10', target['host']]
    # Bound a partner's reply even when the SSH account is misconfigured.
    with tempfile.TemporaryFile() as inp:
        inp.write(request + data)
        inp.seek(0)
        with sp.Popen(cmd, stdin=inp, stdout=sp.PIPE) as proc:
            try:
                signal.signal(signal.SIGALRM, expired)
                signal.alarm(130)
                reply = proc.stdout.read(BLOCK + 1)
                require(len(reply) <= BLOCK and proc.wait() == 0, 'storage request refused or interrupted')
                return reply
            finally:
                signal.alarm(0)
                if proc.poll() is None:
                    proc.kill()


def send(config, key, target):
    folder = storage(config['root']) / key
    raw = (folder / 'index').read_bytes()
    index = verify(raw, config['signers'], key)
    with (folder / 'payload').open('rb') as f:
        for i in range(len(index['blocks'])):
            check_block(index, i, f.read(BLOCK))
        require(not f.read(1))
        clearance(target)
        result = rpc(target, key, 'begin', raw)
        if result == b'complete':
            return
        missing = json.loads(result)
        require(isinstance(missing, list) and len(missing) <= len(index['blocks']))
        require(all(type(i) is int and 0 <= i < len(index['blocks']) for i in missing))
        require(missing == sorted(set(missing)))
        for i in missing:
            f.seek(i * BLOCK)
            part = f.read(BLOCK)
            check_block(index, i, part)
            clearance(target)
            require(rpc(target, key, 'put', part, i) == b'ok')
        clearance(target)
        require(rpc(target, key, 'commit') == b'ok')


def unpack(payload, key, identity, folder):
    cmd = ['age', '-d', '-i', identity]
    length = number(int.from_bytes(payload.read(4), 'big'), 65536)
    manifest = json.loads(run(cmd, input=payload.read(length), stdout=sp.PIPE).stdout)
    require(manifest['id'] == key)
    files = manifest['files']
    require([entry['name'] for entry in files] == filenames(manifest['stamp'], manifest['uploads']))
    for entry in files:
        dest = folder / entry['name']
        remaining = number(entry['size'], MAX_BLOCKS * BLOCK)
        checksum = hashlib.sha256()
        with dest.open('xb') as f:
            while remaining:
                chunk = payload.read(min(BLOCK, remaining))
                require(chunk)
                f.write(chunk)
                checksum.update(chunk)
                remaining -= len(chunk)
        require(checksum.hexdigest() == entry['sha256'])
        run([*cmd, dest], stdout=sp.DEVNULL)
    require(not payload.read(1))
    (folder / 'manifest.json').write_bytes(encode(manifest))


def recover(config, key, identity):
    root = storage(config['root'])
    with (root / '.recover.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        require(not (root / key).exists(), 'destination already exists')
        raw = rpc(config, key, 'index')
        index = verify(raw, config['signers'], key)
        require(index['bytes'] <= number(config['maxBytes']))
        # Cache only ciphertext. Even a retry from the other custodian must
        # supply the same signed index, and each cached block is rechecked.
        pending = root / ('.' + key + '.partial')
        pending.mkdir(exist_ok=True)
        pinned = pending / 'index'
        if pinned.exists():
            require(pinned.read_bytes() == raw, 'different recovery generation')
        else:
            atomic(pinned, raw)
        path = pending / 'payload'
        with path.open('r+b' if path.exists() else 'w+b') as payload:
            for i, expected in enumerate(index['blocks']):
                payload.seek(i * BLOCK)
                cached = payload.read(BLOCK)
                if len(cached) == min(BLOCK, index['bytes'] - i * BLOCK) and digest(cached) == expected:
                    continue
                block = rpc(config, key, 'get', n=i)
                check_block(index, i, block)
                payload.seek(i * BLOCK)
                payload.write(block)
                payload.flush()
            payload.truncate(index['bytes'])
            payload.seek(0)
            with tempfile.TemporaryDirectory(dir=root) as work:
                folder = Path(work)
                unpack(payload, key, identity, folder)
                (folder / 'index').write_bytes(raw)
                folder.rename(root / key)
        shutil.rmtree(pending)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest='mode', required=True)
    for mode in ('pack', 'send', 'recover', 'serve', 'clean', 'prune'):
        sub = modes.add_parser(mode)
        sub.add_argument('config', type=Path)
        if mode in ('send', 'recover', 'prune'):
            sub.add_argument('id')
        if mode == 'send':
            sub.add_argument('target')
        if mode == 'recover':
            sub.add_argument('identity')
        if mode == 'serve':
            sub.add_argument('role', choices=['read', 'write'])
    args = parser.parse_args()
    if args.mode == 'serve':
        return serve(args.config, args.role)
    config = json.loads(args.config.read_bytes())
    if args.mode == 'pack':
        return pack(config)
    if args.mode == 'clean':
        return handle(config, 'maintain', {'id': '0'*32, 'op': 'clean'}, b'')
    require(ID.fullmatch(args.id))
    if args.mode == 'send':
        send(config, args.id, config['targets'][args.target])
    elif args.mode == 'recover':
        recover(config, args.id, args.identity)
    else:
        handle(config, 'maintain', {'id': args.id, 'op': 'prune'}, b'')
    print(args.mode, args.id, 'ok')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, sp.SubprocessError) as error:
        # Never echo arbitrary payloads, private paths or command arguments.
        reason = str(error) if isinstance(error, Refused) else type(error).__name__
        print('Archive operation refused:', reason, file=sys.stderr)
        sys.exit(1)
