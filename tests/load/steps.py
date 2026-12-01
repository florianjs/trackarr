import csv, sys, collections
# steps.py <csv> <step seconds> <steps> : average CPU per container and per step
rows = list(csv.DictReader(open(sys.argv[1]))); step = int(sys.argv[2]); n = int(sys.argv[3])
t0 = min(int(r['ts']) for r in rows) + 4
acc = collections.defaultdict(lambda: collections.defaultdict(list))
for r in rows:
    name = r['name'][9:]
    try: acc[(int(r['ts']) - t0) // step][(r['ts'], 'app' if name.startswith('app') else name)].append(float(r['cpu_pct']))
    except ValueError: pass
names = ['app', 'caddy', 'db', 'pgbouncer', 'redis', 'tracker']
print('step  ' + ' '.join(f'{x:>9}' for x in names) + '     total')
for i in range(n):
    # Instances of the app are added up at each sample, then averaged over the step
    per = collections.defaultdict(list)
    for (ts, x), v in acc[i].items(): per[x].append(sum(v))
    vals = [sum(per[x]) / len(per[x]) if per[x] else 0 for x in names]
    print(f'{i:<5} ' + ' '.join(f'{v:8.0f}%' for v in vals) + f' {sum(vals):8.0f}%')
