'use strict';
// Unit tests of the S3 source: request signing against the worked example in
// Amazon's Signature Version 4 documentation for S3, addresses, and the
// listing of objects against recorded responses.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { signRequest, encode, addressOf, createS3Client, depthFor, decodeXml, spec } = require('../lib/s3Source');

const EXAMPLE = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', date: new Date('2013-05-24T00:00:00Z') };

test('signature version 4: the GET object example from Amazon\'s documentation', () => {
  const signed = signRequest({ method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', headers: { range: 'bytes=0-9' } }, EXAMPLE);
  assert.equal(signed.signature, 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  assert.equal(
    signed.headers.authorization,
    'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
  );
});

test('signature version 4: the list objects example (query string sorted and encoded)', () => {
  const signed = signRequest({ method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/', query: { prefix: 'J', 'max-keys': '2' } }, EXAMPLE);
  assert.equal(signed.query, 'max-keys=2&prefix=J');
  assert.equal(signed.signature, '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');
});

test('encoding and addresses', () => {
  assert.equal(encode('a b/ü+c.csv', true), 'a%20b/%C3%BC%2Bc.csv');
  assert.equal(encode('a/b'), 'a%2Fb');
  assert.deepEqual(addressOf({ bucket: 'data', region: 'eu-west-1' }), { protocol: 'https:', hostname: 'data.s3.eu-west-1.amazonaws.com', port: 443, host: 'data.s3.eu-west-1.amazonaws.com', basePath: '' });
  assert.equal(addressOf({ bucket: 'my.dotted.bucket' }).basePath, '/my.dotted.bucket', 'dotted names go path-style');
  assert.deepEqual(addressOf({ bucket: 'b', endpoint: 'http://localhost:9000', path_style: true }), { protocol: 'http:', hostname: 'localhost', port: 9000, host: 'localhost:9000', basePath: '/b' });
  assert.equal(addressOf({ bucket: 'b', endpoint: 'acct.r2.cloudflarestorage.com' }).hostname, 'b.acct.r2.cloudflarestorage.com');
  assert.equal(depthFor([{ pattern: '*.csv' }]), 0);
  assert.equal(depthFor([{ pattern: 'in/*.csv' }]), Infinity);
  assert.equal(decodeXml('a&amp;b &lt;c&gt; &#x41;'), 'a&b <c> A');
  const secrets = spec({ groupsSpec: () => ({}) }).connectionSpecification.properties.credentials.oneOf[0].properties;
  assert.equal(secrets.secret_access_key.secret, true);
});

// A recorded ListObjectsV2 answer in two pages, then an error.
const recorded = (pages) => {
  const seen = [];
  const request = (options, onResponse) => {
    seen.push(options);
    const req = new EventEmitter();
    req.end = () => {
      const page = pages.shift();
      const res = Readable.from([page.body]);
      res.statusCode = page.status || 200;
      res.setEncoding = () => {};
      onResponse(res);
    };
    req.destroy = () => {};
    return req;
  };
  return { request, seen };
};

test('listing pages through continuation tokens; keys are decoded', async () => {
  const page1 = '<?xml version="1.0"?><ListBucketResult><IsTruncated>true</IsTruncated><Contents><Key>in/a&amp;b.csv</Key><LastModified>2026-03-01T10:00:00.000Z</LastModified><Size>12</Size></Contents><NextContinuationToken>tok/=1</NextContinuationToken></ListBucketResult>';
  const page2 = '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>in/c.csv</Key><LastModified>2026-03-02T10:00:00.000Z</LastModified><Size>5</Size></Contents></ListBucketResult>';
  const { request, seen } = recorded([{ body: page1 }, { body: page2 }]);
  const client = createS3Client({ bucket: 'b', region: 'eu-west-1', credentials: { auth_method: 'access_key', access_key_id: 'AK', secret_access_key: 'SK' } }, { request });
  const objects = await client.listObjects({ prefix: 'in/' });
  assert.deepEqual(objects.map((o) => o.key), ['in/a&b.csv', 'in/c.csv']);
  assert.match(seen[1].path, /continuation-token=tok%2F%3D1/);
  assert.match(seen[0].headers.authorization, /^AWS4-HMAC-SHA256 Credential=AK\/\d{8}\/eu-west-1\/s3\/aws4_request/);
});

test('S3 errors become plain sentences', async () => {
  const { request } = recorded([{ status: 403, body: '<Error><Code>SignatureDoesNotMatch</Code><Message>The request signature we calculated does not match</Message></Error>' }]);
  const client = createS3Client({ bucket: 'b', credentials: { auth_method: 'access_key', access_key_id: 'AK', secret_access_key: 'SK' } }, { request });
  await assert.rejects(client.listObjects(), /The secret access key does not match the access key ID \(SignatureDoesNotMatch\)/);
  const anon = recorded([{ status: 404, body: '<Error><Code>NoSuchBucket</Code></Error>' }]);
  const open = createS3Client({ bucket: 'gone', credentials: { auth_method: 'anonymous' } }, { request: anon.request });
  await assert.rejects(open.listObjects(), /The bucket gone does not exist/);
  assert.equal(anon.seen[0].headers.authorization, undefined, 'a public bucket is read unsigned');
});
