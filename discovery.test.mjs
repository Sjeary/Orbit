import test from 'node:test';
import assert from 'node:assert/strict';
import { localEndpoints } from './discovery.mjs';

test('System listener discovery deduplicates loopback proxies, preserving explicit transport', () => {
  assert.deepEqual(localEndpoints({
    env: { http_proxy: 'http://localhost:7890/', ALL_PROXY: 'socks5://[::1]:1080' },
    windows: 'http=127.0.0.1:7890;https=localhost:7891;socks=127.0.0.1:1080',
  }), ['http://127.0.0.1:7890', 'socks5://[::1]:1080', 'http://127.0.0.1:7891', 'socks5://127.0.0.1:1080']);
  assert.deepEqual(localEndpoints({ windows: '127.0.0.1:8899' }), ['http://127.0.0.1:8899']);
});

test('System discovery excludes credentials, nonlocal servers, invalid ports and URLs', () => {
  for (const raw of ['http://user:pwd@127.0.0.1:80', 'http://127.0.0.1.example.org:80',
    '127.0.0.1:80/pac', 'localhost:1080?token=abc', 'localhost:0', '127.0.0.1:65536',
    'ftp://127.0.0.1:80', '10.0.0.2:8080', 'https://localhost:1#test', '127.1:80']) {
    assert.deepEqual(localEndpoints({ env: { HTTPS_PROXY: raw }, windows: raw }), []);
  }
});

test('macOS proxy discovery respects enable bits, ignores PAC and understands IPv6', () => {
  assert.deepEqual(localEndpoints({ mac: `
    HTTPEnable : 1
    HTTPProxy : 127.0.0.1
    HTTPPort : 7890
    HTTPSEnable : 0
    HTTPSProxy : localhost
    HTTPSPort : 3128
    SOCKSEnable : 1
    SOCKSProxy : ::1
    SOCKSPort : 1080
    ProxyAutoConfigURLString : http://localhost:8123/secret
  ` }), ['http://127.0.0.1:7890', 'socks5://[::1]:1080']);
});
