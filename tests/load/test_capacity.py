import unittest

from capacity import UNEXPLAINED, bottleneck, estimate, load_for, next_tier, problems_of, report, round_down, test_caddyfile


def tier(members, problems=(), **values):
    base = {'members': members, **load_for(members), 'page_p95': 200, 'login_p95': 300, 'announce_p95': 50,
            'errors': 0, 'missed': 0, 'generator_cpu': 0.5, 'busy': 0.5, 'steal': 0, 'iowait': 0, 'memory': 900,
            'cpu': {'app': 0.4, 'postgres': 0.2, 'caddy': 0.2, 'pgbouncer': 0.1, 'redis': 0.05, 'tracker': 0.05}}
    return {**base, **values, 'problems': list(problems)}


def walk(capacity, limit=64000):
    results = []
    while (members := next_tier(results, limit)) is not None:
        results.append(tier(members, [] if members <= capacity else ['slow pages']))
    return [r['members'] for r in results]


class Capacity(unittest.TestCase):
    def test_load_matches_the_documented_model(self):
        load = load_for(10000)
        self.assertEqual((load['tabs'], load['announces'], load['logins_per_min'], load['torznab_per_min']), (500, 333, 100, 133))

    def test_tiers_double_then_refine_once(self):
        self.assertEqual(walk(3500), [1000, 2000, 4000, 3000])
        self.assertEqual(walk(2100), [1000, 2000, 4000, 3000])

    def test_tiers_go_down_on_a_weak_server(self):
        self.assertEqual(walk(600), [1000, 500, 750])
        self.assertEqual(walk(0), [1000, 500, 250])

    def test_tiers_stop_at_the_limit(self):
        self.assertEqual(walk(99999, 5000), [1000, 2000, 4000, 5000])
        self.assertEqual(walk(99999, 300), [300])

    def test_problems(self):
        self.assertEqual(problems_of(tier(1000)), [])
        self.assertEqual(problems_of(tier(1000, page_p95=500, errors=0.02)), ['slow pages', 'errors'])
        self.assertEqual(problems_of(tier(1000, page_p95=None, stopped=['app'])), ['stopped: app', 'no measurement'])

    def test_estimate_gives_the_generator_cpu_back_and_no_more(self):
        self.assertEqual(estimate(tier(1000), cores=16), 1500)

    def test_estimate_stops_at_the_single_core_of_the_app(self):
        busy = {**tier(1000)['cpu'], 'app': 0.6}
        self.assertEqual(estimate(tier(1000, cpu=busy, generator_cpu=3), cores=16), 1100)

    def test_estimate_keeps_headroom_even_below_the_measure(self):
        self.assertEqual(estimate(tier(1000, generator_cpu=0), cores=1), 700)
        busy = {**tier(1000)['cpu'], 'app': 0.8}
        self.assertEqual(estimate(tier(1000, cpu=busy), cores=4), 870)

    def test_the_production_caddyfile_can_still_be_adapted(self):
        self.assertEqual(test_caddyfile().count('X-Test-Client'), 4)

    def test_rounding_keeps_two_digits(self):
        self.assertEqual([round_down(v) for v in (87, 999, 1278, 45678)], [87, 990, 1200, 45000])

    def test_bottleneck(self):
        self.assertIn('Node.js', bottleneck(tier(1, cpu={'app': 0.9}), 4))
        self.assertIn('steal', bottleneck(tier(1, steal=0.2), 4))
        self.assertEqual(bottleneck(tier(1, busy=0.95), 4), 'CPU')
        self.assertEqual(bottleneck(tier(1, page_p95=900), 4), UNEXPLAINED)
        self.assertIn('memory', bottleneck(tier(1, stopped=['app']), 4))

    def test_report_is_a_complete_markdown_table(self):
        text = report([('CPU', '4 x Test')], [tier(1000), tier(2000, ['slow pages'], page_p95=900)], 4)
        self.assertIn('Estimate: about 1,500 members', text)
        self.assertIn('Limit met at 2,000 members', text)
        rows = [line for line in text.splitlines() if line.startswith('| ')]
        sizes = {line.count('|') for line in rows if 'ms' in line or 'Page p95' in line}
        self.assertEqual(sizes, {16})

    def test_report_when_nothing_passed(self):
        self.assertIn('Below 250 members', report([], [tier(250, ['slow pages'])], 1))


if __name__ == '__main__':
    unittest.main()
