import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertSafeRemoteImageUrl,
  isBlockedIpv4,
  isBlockedIpv6,
  isBlockedRemoteHost,
} from '../src/utils/remoteImageUrlGuard.ts';

test('remote image guard blocks private, loopback and metadata IPv4 addresses', () => {
  for (const host of [
    '127.0.0.1',
    '10.1.2.3',
    '172.16.5.4',
    '192.168.1.1',
    '169.254.169.254', // 云元数据
    '100.64.0.1', // CGNAT
    '0.0.0.0',
    '224.0.0.1', // 组播
  ]) {
    assert.equal(isBlockedIpv4(host), true, `${host} 应被拦截`);
  }
  assert.equal(isBlockedIpv4('8.8.8.8'), false);
  assert.equal(isBlockedIpv4('93.184.216.34'), false);
  assert.equal(isBlockedIpv4('999.1.1.1'), true, '越界 octet 应拒绝');
});

test('remote image guard blocks IPv6 loopback, ULA, link-local and mapped v4', () => {
  for (const host of [
    '::1',
    '::',
    'fc00::1',
    'fd12:3456:789a::1',
    'fe80::1',
    '[::1]',
    '::ffff:127.0.0.1',
  ]) {
    assert.equal(isBlockedIpv6(host), true, `${host} 应被 IPv6 拦截`);
  }
  assert.equal(isBlockedIpv6('2606:4700:4700::1111'), false);
});

test('isBlockedRemoteHost covers localhost, reserved suffixes and IP literals', () => {
  for (const host of ['localhost', 'foo.localhost', 'printer.local', 'svc.internal', 'x.home.arpa', '127.0.0.1', '::1']) {
    assert.equal(isBlockedRemoteHost(host), true, `${host} 应被拦截`);
  }
  assert.equal(isBlockedRemoteHost('example.com'), false);
  assert.equal(isBlockedRemoteHost('images.example.com'), false);
});

test('assertSafeRemoteImageUrl accepts public https and rejects unsafe URLs', () => {
  assert.equal(assertSafeRemoteImageUrl('https://example.com/a.png').hostname, 'example.com');
  assert.throws(() => assertSafeRemoteImageUrl('http://127.0.0.1/a.png'), /拒绝/);
  assert.throws(() => assertSafeRemoteImageUrl('http://localhost/a.png'), /拒绝/);
  assert.throws(() => assertSafeRemoteImageUrl('http://foo.internal/a.png'), /拒绝/);
  assert.throws(() => assertSafeRemoteImageUrl('http://169.254.169.254/latest/meta-data/'), /拒绝/);
  assert.throws(() => assertSafeRemoteImageUrl('ftp://example.com/a.png'), /仅支持/);
  assert.throws(() => assertSafeRemoteImageUrl('http://user:pass@example.com/a.png'), /用户信息/);
  assert.throws(() => assertSafeRemoteImageUrl('not a url'), /无效/);
});
