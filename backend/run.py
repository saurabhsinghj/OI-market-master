import socket
import sys

import uvicorn

from app.config import settings


def port_free(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind((host, port))
        except OSError:
            return False
    return True


if __name__ == "__main__":
    # A second copy would run the live engine twice (double Fyers calls, two writers on one database)
    # before failing to get the port, so stop here if one is already serving.
    if not port_free(settings.host, settings.port):
        print(f"Port {settings.port} is in use: X-Ray is already running.", file=sys.stderr)
        sys.exit(3)
    import app.main as main

    server = uvicorn.Server(uvicorn.Config(main.app, host=settings.host, port=settings.port, log_level="warning",
                                           timeout_graceful_shutdown=5))
    main.SERVER = server      # lets the restart watcher stop it cleanly
    server.run()
