import json, sys, re, collections
# profile-summary.py <file.cpuprofile> : where the CPU time of a Node process goes
p = json.load(open(sys.argv[1]))
nodes = {n['id']: n for n in p['nodes']}
parent = {}
for n in p['nodes']:
    for c in n.get('children', []): parent[c] = n['id']
self_us = collections.Counter()
for s, d in zip(p['samples'], p['timeDeltas']): self_us[s] += d
total = sum(self_us.values())
def pkg(url, fn):
    if not url: return '(native/' + (fn or 'program') + ')' if fn in ('(idle)', '(program)', '(garbage collector)') else '(native)'
    m = re.search(r'node_modules/((?:@[^/]+/)?[^/]+)', url)
    if m: return m.group(1)
    if url.startswith('node:'): return 'node:' + url[5:].split('/')[0]
    m = re.search(r'\.output/server/(.*)$', url)
    return 'app:' + (m.group(1) if m else url[-40:])
by_pkg = collections.Counter(); by_fn = collections.Counter()
for nid, us in self_us.items():
    cf = nodes[nid]['callFrame']
    by_pkg[pkg(cf['url'], cf['functionName'])] += us
    by_fn[(cf['functionName'] or '(anonymous)', pkg(cf['url'], cf['functionName']))] += us
idle = by_pkg.get('(native/(idle))', 0)
busy = total - idle
print(f'profile {total/1e6:.1f} s, idle {idle/1e6:.1f} s, busy {busy/1e6:.1f} s ({100*busy/total:.0f} % of one core)')
print('\n-- self time by module (% of busy)')
for k, v in by_pkg.most_common(22):
    if k != '(native/(idle))': print(f'{100*v/busy:5.1f} %  {k}')
print('\n-- top functions (self time, % of busy)')
for (fn, k), v in by_fn.most_common(26):
    if fn != '(idle)': print(f'{100*v/busy:5.1f} %  {fn[:42]:<42} {k}')
# inclusive time under a few frames
incl = collections.Counter()
marks = {'unseal': r'unseal|decrypt', 'seal': r'^seal$|encrypt', 'pbkdf2': r'pbkdf2|deriveBits|deriveKey', 'session': r'getUserSession|useSession|getSession', 'drizzle/postgres query': r'queryWithCache|^execute$', 'ioredis': r'sendCommand', 'JSON.stringify': r'^stringify$'}
def chain(nid):
    out = []
    while nid in nodes:
        out.append(nodes[nid]['callFrame']['functionName']); nid = parent.get(nid)
        if nid is None: break
    return out
for nid, us in self_us.items():
    names = chain(nid)
    for label, rx in marks.items():
        if any(re.search(rx, n or '') for n in names): incl[label] += us
print('\n-- time under (inclusive, % of busy)')
for k, v in incl.most_common(): print(f'{100*v/busy:5.1f} %  {k}')
