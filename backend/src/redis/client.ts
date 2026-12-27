import { createClient } from "@redis/client";

// One pair per process, shared by all its WebSocket rooms and fans.
export function createRedisConnections(url: string, socketTimeout?: number) {
  const publisher = createClient({
    url,
    name: "krikbuzz-publisher",
    socket: {
      connectTimeout: 3000, socketTimeout,
      // The default strategy treats idle socket timeouts as terminal. A
      // suspended host must resubscribe just as it would after a TCP close.
      reconnectStrategy: retries => Math.min(50 * 2 ** retries, 2000) + Math.floor(Math.random() * 200),
    },
    // Don't send stale live events after a disconnection.
    disableOfflineQueue: true,
  });
  const subscriber = publisher.duplicate({ name: "krikbuzz-subscriber" });
  const clients = [publisher, subscriber];

  for (const client of clients) {
    // Error messages may contain credentials. Log only the role and error type.
    client.on("error", (error: Error) => {
      console.error("Redis connection error", client.options?.name, error.name);
    });
  }

  function close() {
    for (const client of clients) {
      if (client.isOpen) client.destroy();
    }
  }

  async function connect() {
    try {
      await Promise.all(clients.map(client => client.connect()));
    } catch (error) {
      close();
      throw error;
    }
  }

  return { publisher, subscriber, connect, close };
}
