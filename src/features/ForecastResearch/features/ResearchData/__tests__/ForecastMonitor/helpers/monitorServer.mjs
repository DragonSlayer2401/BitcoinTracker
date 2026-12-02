import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { GET, POST } from '@/app/api/research/forecast-v2/route';

const server = createServer(async (incoming, outgoing) => {
  const url = 'http://127.0.0.1:' + server.address().port + incoming.url;
  const request = new Request(url, {
    method: incoming.method,
    headers: incoming.headers,
    ...(incoming.method === 'POST' && { body: Readable.toWeb(incoming), duplex: 'half' }),
  });
  const response = await (incoming.method === 'POST' ? POST : GET)(request);
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  outgoing.end(Buffer.from(await response.arrayBuffer()));
});
server.listen(0, '127.0.0.1', () => process.send(server.address().port));
