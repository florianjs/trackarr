"""Whole-schema, single-owner recovery. Only launched by the offline lab."""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess as sp
import time
import uuid

assert __debug__ and Path('/.dockerenv').exists() and Path.cwd() == Path('/lab')
assert os.environ['FULL_RESTORE'] == '1' and set(os.listdir('/sys/class/net')) == {'lo'}
offline = Path('/offline')
clean = offline / 'clean'
host = Path('/etc/trackarr-lab')
password = secrets.token_hex(24)
secret = secrets.token_hex(32)
ip_secret = secrets.token_hex(32)
link = 'b' * 64
epoch = str(uuid.uuid4())
image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
verifier = base64.b64encode(secrets.token_bytes(32)).decode()
salt = base64.b64encode(secrets.token_bytes(32)).decode()
passkey, other = secrets.token_hex(16), secrets.token_hex(16)
guard = ['/usr/bin/test', '-e', '/etc/trackarr-lab/enabled']
enabled = host / 'enabled'
enabled.touch()
Path('.env').write_text(f'NUXT_SESSION_SECRET={secret}\nIP_HASH_SECRET={ip_secret}\nFEDERATION_DISABLED=false\n')
recipient = sp.check_output(['age-keygen', '-y', offline/'age.key']).decode().strip()
settings = dict(root='/sender', recipient=recipient, signingKey='/sender/sign', uploads=True,
                signers=str(host/'signers'), targets={
                    site: dict(host=site, sshConfig='/sender/ssh', clearance=guard) for site in 'bc'})


def sql(statement, db='rehearsal'):
    return sp.check_output(['runuser', '-u', 'postgres', '--', 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
                            '-qAt', '-d', db], input=statement.encode()).decode().strip()


def metadata(n):
    payload = bytes([n]) * 16384
    info = (b'd6:lengthi16384e4:name9:lab-' + str(n).encode() + b'.bin12:piece lengthi16384e6:pieces20:' +
            hashlib.sha1(payload).digest() + b'7:privatei1ee')
    return hashlib.sha1(info).hexdigest(), (b'd4:info' + info + b'e').hex()


# No active or historical federation state on a new standalone installation.
with (clean/'scripts/db-isolate-federation.sql').open('rb') as guard_sql:
    mode = sp.check_output(['runuser','-u','postgres','--','psql','-X','-qAt','-d','rehearsal',
                            '-v','isolate=false'],stdin=guard_sql)
    assert mode.strip() == b'standalone'
# A backup from before the settings table still restores as a standalone site,
# but cannot carry the recovery hold that an isolated restore needs.
sp.run(['runuser','-u','postgres','--','createdb','ancient'],check=True)
for isolate, expected in (('false',b'standalone'),('true',None)):
    with (clean/'scripts/db-isolate-federation.sql').open('rb') as guard_sql:
        done = sp.run(['runuser','-u','postgres','--','psql','-X','-qAt','-d','ancient',
                       '-v','isolate='+isolate],stdin=guard_sql,stdout=sp.PIPE,stderr=sp.PIPE)
    if expected: assert done.returncode == 0 and done.stdout.strip() == expected, done.stderr
    else: assert done.returncode != 0 and b'too old for an isolated restore' in done.stderr
print('OK clean standalone installation remains independent')

local, data = metadata(1)
remote, foreign = metadata(2)
withdrawn, late = metadata(3)
sql(f"""
ALTER ROLE postgres PASSWORD '{password}';
INSERT INTO users (id,username,passkey,auth_salt,auth_verifier,uploaded,downloaded)
 VALUES ('owner','marin_lab','{passkey}','{salt}','{verifier}',4194304,1048576),
        ('reader','reader_lab','{other}',NULL,NULL,0,0);
INSERT INTO uploads (name,content_type,data) VALUES ('avatar-mariner.png','image/png',decode('{image}','base64'));
INSERT INTO categories(id,name,slug) VALUES ('lab','Lab','lab');
INSERT INTO settings (key,value) VALUES ('site_name','Mariner'),('warrant_canary','old-publication');
INSERT INTO torrents(id,info_hash,name,size,torrent_data,uploader_id,category_id,is_approved) VALUES
 ('owned','{local}','lab-1.bin',16384,decode('{data}','hex'),'owner','lab',true),
 ('withdrawn','{withdrawn}','lab-3.bin',16384,decode('{late}','hex'),'owner','lab',true),
 ('copy','{remote}','lab-2.bin',16384,decode('{foreign}','hex'),NULL,'lab',true);
INSERT INTO hnr_tracking (id,user_id,torrent_id,seed_time) VALUES ('last','owner','owned',7200);
INSERT INTO torrent_stats(info_hash,seeders,leechers,completed) VALUES ('{local}',9,4,11);
INSERT INTO federation_links(id,generation,state,exports,destination,cursor,audit_cursor,journal_cursor,
   lease_token,lease_until,remote_epoch,canary_until)
 VALUES ('{link}','{epoch}','active','["lab"]','lab','stale','old','past','old-worker',now()+interval '1 hour','epoch',now()+interval '1 hour');
INSERT INTO federation_sources(id,link_id,info_hash,torrent_id,offer_epoch) VALUES ('source','{link}','{remote}','copy','past');
INSERT INTO federation_credentials(link_id,channel,sealed) VALUES ('{link}','old-channel','sealed');
INSERT INTO federation_invitations(id,expires_at,sealed) VALUES ('previous',now()+interval '1 day','sealed');
INSERT INTO federation_peer_scopes VALUES ('scope','{link}','{epoch}','lab');
INSERT INTO federation_peer_choices(id,user_id,scope_id,notice,accepted_at,expires_at)
 VALUES ('former','owner','scope',1,now(),now()+interval '1 day');
INSERT INTO succession_identity VALUES (1,'test-public','sealed');
INSERT INTO succession_cases(id,mandate,custody_link) VALUES ('case','old-mandate','{link}');
INSERT INTO federation_vault(id,mandate,custody_link,packet) VALUES ('vault','mandate','{link}','pending');
""")
tables = int(sql("SELECT count(*) FROM information_schema.tables WHERE table_schema='public'"))
assert tables > 40 and int(sql('SELECT count(*) FROM federation_outbox')) > 0
print('Full schema with', tables, 'public tables')
processes = []


def boot(phase):
    role = 'postgres' if phase == 'source' else 'restored'
    redis_password = secrets.token_hex(24)
    Path('/runtime/redis.conf').write_text('requirepass '+redis_password+'\n')
    env = dict(PATH=os.environ['PATH'], REDIS_PASSWORD=redis_password, NODE_ENV='production', HOST='127.0.0.1', PORT='3100',
               NUXT_APP_SECRET=secret, IP_HASH_SECRET=ip_secret, NUXT_SESSION_COOKIE_SECURE='false',
               REDIS_URL='redis://127.0.0.1:6379', REDIS_KEY_PREFIX='recovery:', DB_SSL='false',
               DATABASE_URL=f'postgres://{role}:{password}@127.0.0.1:5432/rehearsal', UPDATE_CHECK='false',
               NUXT_PUBLIC_TRACKER_HTTP_URL='http://127.0.0.1:8100/announce',
               TRACKER_HTTP_PORT='8100', TRACKER_INTERNAL_PORT='8101', TRACKER_LOOPBACK_ONLY='true',
               TRACKER_WARMUP='600', TRACKER_FLUSH_INTERVAL='600', RUST_LOG='error',
               FEDERATION_DISABLED=str(phase == 'source').lower())
    start = time.monotonic()
    for cmd in [['redis-server','/runtime/redis.conf','--bind','127.0.0.1','--save','','--appendonly','no','--loglevel','warning'],
                ['trackarr-tracker'], ['node','.output/server/index.mjs']]:
        processes.append(sp.Popen(cmd, cwd='/runtime', env=env))
    Path('/runtime/live').touch()
    check(phase)
    print(phase, 'boot through authenticated checks ms', round((time.monotonic()-start)*1000))


def check(phase):
    env = dict(PATH=os.environ['PATH'], HASH=local, REMOTE=remote, WITHDRAWN=withdrawn, PASSKEY=passkey, OTHER=other,
               SALT=salt, VERIFIER=verifier, IMAGE=image)
    sp.run(['node','/runtime/check.mjs',phase], env=env, timeout=30, check=True)


def stop():
    for process in reversed(processes):
        process.kill()
        process.wait()
    processes.clear()
    Path('/runtime/live').unlink(missing_ok=True)


def archive(op, config, *args, refuse=False):
    cfg = offline/'test.json'
    cfg.write_text(json.dumps(config))
    tool = '/lab/scripts/archive.py' if op == 'pack' else host/'archive.py'
    result = sp.run(['python3','-I',tool,op,cfg,*args],stdout=sp.PIPE)
    assert (result.returncode != 0) == refuse, op
    return result.stdout.decode().strip()


def allow(site, release=None):
    policy = dict(root='/'+site,signers=str(host/'signers'),clearance=guard,writeUntil=time.time()+180,
                  release=release,releaseUntil=time.time()+180,quotaBytes=20000000,versions=2,
                  partialSeconds=600,retainSeconds=600,bytesPerSecond=100000000,burstBytes=100000000)
    config = host/(site+'.json')
    config.write_text(json.dumps(policy))
    config.chmod(0o644)


def reader(site):
    return dict(host=site,sshConfig='/offline/ssh',root='/offline',signers='/offline/signers',maxBytes=20000000)


boot('source')
assert sql("SELECT count(*) FROM federation_peer_choices") == '1'
key = archive('pack',settings)
for site in 'bc':
    allow(site)
    archive('send',settings,key,site)
assert (Path('/b')/key/'index').read_bytes() == (Path('/c')/key/'index').read_bytes()
print('Both signed indexes match')
sql(f"""
UPDATE users SET uploaded=uploaded+4096 WHERE id='owner';
INSERT INTO hnr_tracking(id,user_id,torrent_id) VALUES ('lost','reader','owned');
UPDATE torrents SET is_active=false WHERE id='withdrawn';
DELETE FROM federation_peer_choices;
UPDATE federation_sources SET available=false;
UPDATE federation_links SET state='revoked' WHERE id='{link}';
UPDATE succession_cases SET decision='reserved-after-backup' WHERE id='case';
""")
# Model the independent operator inventory of post-backup notices. It can
# only restrict this installation. No peer can submit it through HTTP.
notices = dict(withdrawn=[sql("SELECT info_hash FROM torrents WHERE id='withdrawn' AND NOT is_active")],
               revoked=[sql("SELECT id FROM federation_links WHERE state='revoked'")],
               succession=[hashlib.sha256(sql("SELECT decision FROM succession_cases WHERE id='case'").encode()).hexdigest()])
(offline/'notices.json').write_text(json.dumps(notices))
check('pending')
assert sql("SELECT uploaded FROM users WHERE id='owner'") == '4198400'
stop()
sp.run(['pg_dropcluster','--stop','17','main'],check=True)
os.chdir('/')
shutil.rmtree('/lab')
shutil.rmtree('/sender')
enabled.unlink()
print('Origin offline, cluster, live peers, sender keys and original files removed')
sp.run(['pg_createcluster','--start','17','main'],check=True,stdout=sp.DEVNULL)
os.environ['PATH']='/offline/clean/bin:'+os.environ['PATH']
sql(f"CREATE ROLE restored LOGIN PASSWORD '{password}'; CREATE DATABASE rehearsal;",'postgres')
for site in 'bc':
    allow(site,key)
start = time.monotonic()
(Path('/b')/key/'1').write_bytes(b'damaged')
archive('recover',reader('b'),key,offline/'age.key',refuse=True)
assert (offline/('.'+key+'.partial')/'payload').stat().st_size == 4194304
(Path('/c')/key/'0').write_bytes(b'damaged')
archive('recover',reader('c'),key,offline/'wrong.key',refuse=True)
assert not (offline/key).exists()
archive('recover',reader('c'),key,offline/'age.key')
print('Cross-store retrieval, wrong-key rejection and integrity checks ms',round((time.monotonic()-start)*1000))
dest = offline/key
db = next(dest.glob('*.sql.gz.age'))
uploads = next(dest.glob('*.tar.gz.age'))
configuration = next(dest.glob('trackarr-env-*.age'))
original = sp.check_output(['age','-d','-i',offline/'age.key',configuration]).decode()
assert f'NUXT_SESSION_SECRET={secret}\nIP_HASH_SECRET={ip_secret}\n' in original
cmd = ['bash',clean/'scripts/restore.sh',db,'--identity',offline/'age.key']
start = time.monotonic()
verified = sp.check_output([*cmd,'--verify','--uploads',uploads])
assert f'{tables} tables, 2 users, 3 torrents'.encode() in verified
print('Verified PostgreSQL scratch restore ms',round((time.monotonic()-start)*1000))
# A normal invocation must also catch a previously federated backup.
# The adapter rejects "up", so any attempt to auto-start fails this test.
# Status 3 tells the caller that services were left stopped on purpose.
assert sp.run([*cmd,'--yes','--no-safety-backup']).returncode == 3
old_marker = sql("SELECT value FROM settings WHERE key='federation_restore_hold'")
assert old_marker and sql("SELECT state FROM federation_links") == 'revoked'
print('OK automatic hold on a federated dump without a command-line override')
start = time.monotonic()
before = int(sql("SELECT max(session_version) FROM users"))
sp.run([*cmd,'--isolated','--yes'],check=True,env=dict(os.environ,BACKUP_UPLOADS='true',BACKUP_DIR='/runtime/safety'))
assert int(sql("SELECT min(session_version) FROM users")) >= before > 1_700_000_000
# A version left above the clock by an earlier restore must still move well past
# any later sign-out, and never land twice on the same number.
versions = set()
for _ in range(2):
    sql("UPDATE users SET session_version=2000000000")
    with (clean/'scripts/db-isolate-federation.sql').open('rb') as guard_sql:
        sp.check_output(['runuser','-u','postgres','--','psql','-X','-qAt','-d','rehearsal',
                         '-v','isolate=true'],stdin=guard_sql)
    versions.add(int(sql("SELECT min(session_version) FROM users")))
assert len(versions) == 2 and min(versions) > 2000100000
print('Database replacement, ownership and isolation ms',round((time.monotonic()-start)*1000))
assert sql("SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname='rehearsal'") == 'restored'
assert sql("SELECT count(*) FROM settings WHERE key='federation_restore_hold'") == '1'
assert sql("SELECT value FROM settings WHERE key='site_name'") == 'Mariner'
assert sql("SELECT seed_time FROM hnr_tracking WHERE id='last'") == '7200'
assert sql("SELECT count(*) FROM hnr_tracking WHERE id='lost'") == '0'
assert sql("SELECT uploaded FROM users WHERE id='owner'") == '4194304'
assert sql("SELECT (seeders,leechers,completed) FROM torrent_stats WHERE info_hash='"+local+"'") == '(0,0,11)'
assert sql(f"""SELECT count(*) FROM federation_links WHERE state='revoked' AND generation<>'{epoch}'
    AND cursor='' AND journal_cursor='' AND audit_cursor='' AND remote_epoch IS NULL AND lease_token IS NULL""") == '1'
for table in ['federation_peer_choices','federation_peer_scopes','federation_outbox','federation_credentials',
              'federation_invitations','succession_identity']:
    assert sql('SELECT count(*) FROM '+table) == '0', table
assert sql('SELECT count(*) FROM federation_sources WHERE available') == '0'
assert sql('SELECT count(*) FROM federation_vault WHERE packet IS NOT NULL') == '0'
assert sql('SELECT count(*) FROM succession_cases WHERE custody_link IS NOT NULL OR decision IS NOT NULL') == '0'
assert sql("SELECT count(*) FROM settings WHERE key='warrant_canary'") == '0'
print('OK 4096 persisted bytes and later event absent, old authority, choices and queued sends invalidated')
assert sql("SELECT is_active FROM torrents WHERE id='withdrawn'") == 't'
marker = sql("SELECT value FROM settings WHERE key='federation_restore_hold'")
assert marker != old_marker
review = json.loads((offline/'notices.json').read_text())


def reconcile(token):
    env = dict(os.environ, TRACKARR_RECOVERY_REVIEW=json.dumps(dict(review,hold=token)))
    with (clean/'scripts/db-review-recovery.sql').open('rb') as program:
        return sp.run(['runuser','-u','postgres','--','psql','-X','-q','-d','rehearsal'],
                      stdin=program,env=env,stderr=sp.PIPE)


assert reconcile(old_marker).returncode != 0
assert sql("SELECT is_active FROM torrents WHERE id='withdrawn'") == 't'
for _ in range(2):
    result = reconcile(marker)
    assert result.returncode == 0, result.stderr
assert sql("SELECT count(*) FROM settings WHERE key LIKE 'recovery_review_%'") == '1'
assert sql("SELECT is_active FROM torrents WHERE id='withdrawn'") == 'f'
assert sql("SELECT value FROM settings WHERE key='federation_restore_hold'") == marker
print('OK wrong recovery rejected, later withdrawal hidden, revocation and decision recorded once, hold intact')
boot('restored')
stop()
print('OK single restored site shut down')
