"""Measure fresh HTTP/1.1 connections with the same compact reply over HTTP and HTTPS."""
import os
import re
import ssl
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

HERE = Path(__file__).resolve().parent


class Reply(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def do_GET(self):
        count = int(parse_qs(urlsplit(self.path).query)['numwant'][0])
        assert count in (0, 50)
        peers = b''.join(bytes([10, 0, 0, i, 26, 225]) for i in range(1, count + 1))
        body = (b'd8:completei500e10:incompletei50e8:intervali600e5:peers'
                + str(len(peers)).encode() + b':' + peers + b'6:peers60:e')
        self.send_response_only(200)
        self.send_header('Content-Type', 'text/plain')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Connection', 'close')
        self.end_headers()
        self.wfile.write(body)


def run(context):
    with ThreadingHTTPServer(('127.0.0.1', 0), Reply) as server:
        scheme = 'http'
        if context:
            server.socket = context.wrap_socket(server.socket, server_side=True)
            scheme = 'https'
        url = f'{scheme}://127.0.0.1:{server.server_port}'
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            for count in (50, 0):
                result = subprocess.run([
                    'k6', 'run', '--quiet', '--no-usage-report', '--address=',
                    '-e', f'TRACKER_URL={url}', '-e', 'USERS=100', '-e', 'TORRENTS=200',
                    '-e', 'RATE=50', '-e', 'DURATION=2s', '-e', 'REUSE=0',
                    '-e', f'NUMWANT={count}', str(HERE / 'k6/announce.js'),
                ], text=True, capture_output=True, timeout=30,
                    env={k: v for k, v in os.environ.items() if not k.startswith('K6_')})
                lines = result.stdout.splitlines()
                accepted = any(re.fullmatch(r'announce_ok ok=100.00% \(0 failed of [1-9]\d*\)', line)
                               for line in lines)
                if result.returncode or not accepted or 'announce_dropped 0' not in lines:
                    raise RuntimeError(result.stdout + result.stderr)
                print(scheme, f'numwant={count}', next(line for line in lines if line.startswith('network ')))
        finally:
            server.shutdown()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as tmp:
        cert, key = Path(tmp) / 'cert.pem', Path(tmp) / 'key.pem'
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'ec', '-pkeyopt',
                        'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1',
                        '-subj', '/CN=localhost', '-keyout', key, '-out', cert], check=True)
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.minimum_version = ssl.TLSVersion.TLSv1_3
        tls.load_cert_chain(cert, key)
        print(ssl.OPENSSL_VERSION)
        run(None)
        run(tls)
