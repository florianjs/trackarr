#!/usr/bin/env python3
"""Credentials shared by every seeded account (password: LoadTest123!).

Same derivation as the browser (PBKDF2, then SHA-256) and as the server
(scrypt of the verifier), with fixed salts so that every run gives the same
values. Writes creds.json next to this file, or to the path given.
"""
import base64, hashlib, json, os, sys

password = b'LoadTest123!'
salt = hashlib.sha256(b'trackarr-load-salt').digest()
master = hashlib.pbkdf2_hmac('sha256', password, salt, 100000, 32)
verifier = base64.b64encode(hashlib.sha256(master).digest()).decode()
hash_salt = hashlib.md5(b'trackarr-load-verifier-salt').digest()
key = hashlib.scrypt(verifier.encode(), salt=hash_salt, n=16384, r=8, p=1, dklen=32)
stored = 'scrypt$16384$8$1$%s$%s' % (base64.b64encode(hash_salt).decode(), base64.b64encode(key).decode())
out = {'password': password.decode(), 'salt': base64.b64encode(salt).decode(), 'verifier': verifier, 'stored': stored}
path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'creds.json')
with open(path, 'w') as f:
    json.dump(out, f, indent=1)
print(json.dumps(out, indent=1))
