import unittest
from unittest.mock import patch

from network import counters, docker_counters, rates


class ContainerNetwork(unittest.TestCase):
    def test_sums_interfaces_without_loopback(self):
        def interface(name, rx, tx):
            return f'{name}: {rx} 0 0 0 0 0 0 0 {tx} 0 0 0 0 0 0 0'

        self.assertEqual(counters(['Inter-| Receive | Transmit', interface('lo', 100, 100),
                                   interface('eth0', 2, 4), interface('eth1', 3, 5)]), (5, 9))

    @patch('network.subprocess.check_output')
    def test_docker_vm_reads_exact_bytes_from_local_socket(self, request):
        request.return_value = b'{"networks":{"eth0":{"rx_bytes":3104,"tx_bytes":2011},"eth1":{"rx_bytes":10,"tx_bytes":250}}}'
        self.assertEqual(docker_counters('/tmp/test.sock', 'abc'), (3114, 2261))
        args = request.call_args.args[0]
        self.assertIn('/tmp/test.sock', args)
        self.assertIn('/containers/abc/stats?stream=false&one-shot=true', args[-1])

    def test_weights_intervals_and_ignores_restarts_and_counter_resets(self):
        samples = [(0, 'web', 1, 0, 0), (1, 'web', 1, 125000, 250000),
                   (2, 'web', 2, 1000000, 1000000), (3, 'web', 2, 0, 0),
                   (6, 'web', 2, 0, 250000)]
        self.assertEqual(list(rates(samples)), [('web', 4, [0.25, 1], [1, 2])])


if __name__ == '__main__':
    unittest.main()
