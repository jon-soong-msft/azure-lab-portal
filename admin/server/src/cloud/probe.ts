import net from 'node:net';

/** True when something accepts TCP connections on host:port (the VM's RDP listener). */
export function probeTcp(host: string, port = 3389, timeoutMs = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    if (!host) return resolve(false);
    const socket = net.connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}
