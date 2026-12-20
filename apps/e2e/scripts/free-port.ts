import { createServer } from 'node:net';

// Ask the kernel for a loopback port rather than assigning the same fixed port to every run.
export async function freeLoopbackPort(): Promise<number> {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close((error) => {
        if (error) reject(error);
        else if (address && typeof address !== 'string') resolve(address.port);
        else reject(new Error('Could not allocate a loopback test port'));
      });
    });
  });
}
