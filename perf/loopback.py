"""Local test servers that also close idle browser preconnections during outages."""
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class LocalHandler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_CONNECT(self):
        try:
            self.send_error(502)
        except ConnectionError:
            pass  # Browser background requests may be cancelled during shutdown.


class TestProxy(ThreadingHTTPServer):
    # shutdown() stops accept(), but Chrome may have idle sockets in handler threads.
    def __init__(self, *args):
        super().__init__(*args)
        self.clients = set()
        self.lock = threading.Lock()

    def get_request(self):
        client, address = super().get_request()
        with self.lock:
            self.clients.add(client)
        return client, address

    def close_request(self, client):
        with self.lock:
            self.clients.discard(client)
        super().close_request(client)

    def disconnect(self):
        self.shutdown()
        self.server_close()
        with self.lock:
            for client in self.clients:
                try:
                    client.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass  # Already disconnected by the browser.
