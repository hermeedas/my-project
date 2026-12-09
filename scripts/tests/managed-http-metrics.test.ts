import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { httpMetricRoute, installHttpMetrics } from '../../src/core/observability/http-metrics';

test('HTTP metrics log only static API family and server correlation, never path/query/headers', async () => {
  assert.equal(httpMetricRoute('/account'),null);
  assert.equal(httpMetricRoute('/api/secret-path/raw-secret'),'other');
  const rows:string[]=[];
  const stop=installHttpMetrics(line=>rows.push(line),10000);
  const server=createServer((_req,res)=>{
    res.setHeader('x-request-id','10000000-0000-4000-8000-000000000001');
    res.statusCode=503;res.end('sensitive-response-not-logged');
  });
  try {
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const addr=server.address();assert(addr && typeof addr!=='string');
    assert.equal((await fetch(`http://127.0.0.1:${addr.port}/api/identity/private-value?secret=never-logged`,{headers:{Cookie:'fake-secret-cookie'}})).status,503);
    assert.equal(rows.length,1);
    const value=JSON.parse(rows[0]);
    assert.deepEqual({...value,durationMs:0},{component:'web',event:'api_completed',route:'identity',method:'GET',status:503,durationMs:0,requestId:'10000000-0000-4000-8000-000000000001'});
    assert(value.durationMs>=0);
    assert(!/private-value|fake-secret|sensitive-response|never-logged/.test(rows[0]));
  } finally { stop();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve())); }
});
