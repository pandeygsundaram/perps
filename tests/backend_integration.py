"""Run the real backend services with private Redis and PostgreSQL processes."""

import base64
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from decimal import Decimal
import json
import hashlib
import os
from pathlib import Path
import secrets
import shutil
import socket
import struct
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit, urlunsplit


ROOT = Path(__file__).resolve().parent.parent


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def eventually(check, seconds=12):
    deadline = time.monotonic() + seconds
    last = None
    while time.monotonic() < deadline:
        try:
            result = check()
            if result:
                return result
        except (OSError, subprocess.SubprocessError) as error:
            last = error
        time.sleep(0.08)
    raise AssertionError(f"condition timed out, last error={last!r}")


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def websocket(stack, ws_port, channel="trades.BTCUSDT"):
    sock = stack.enter_context(socket.create_connection(("127.0.0.1", ws_port), timeout=5))
    reader = stack.enter_context(sock.makefile("rb"))
    key = base64.b64encode(secrets.token_bytes(16)).decode()
    sock.sendall(
        f"GET /ws HTTP/1.1\r\nHost: 127.0.0.1:{ws_port}\r\nUpgrade: websocket\r\n"
        f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode()
    )
    assert b"101 Switching Protocols" in reader.readline()
    while reader.readline() != b"\r\n":
        pass

    def send(opcode, payload):
        mask = secrets.token_bytes(4)
        sock.sendall(bytes([0x80 | opcode, 0x80 | len(payload)]) + mask
                     + bytes(byte ^ mask[index % 4] for index, byte in enumerate(payload)))

    def read():
        first, second = reader.read(2)
        length = second & 127
        if length == 126:
            length = struct.unpack("!H", reader.read(2))[0]
        elif length == 127:
            length = struct.unpack("!Q", reader.read(8))[0]
        return first & 15, reader.read(length)

    send(1, json.dumps({"method": "SUBSCRIBE", "params": [channel]}).encode())
    send(9, b"subscribed")
    assert read() == (10, b"subscribed")
    return read


def upstream(stack, listener):
    peer, _ = listener.accept()
    conn = stack.enter_context(peer)
    conn.settimeout(5)
    reader = stack.enter_context(conn.makefile("rb"))
    assert reader.readline().startswith(b"GET /market/stream ")
    headers = {}
    while (line := reader.readline().strip()):
        key, value = line.split(b":", 1)
        headers[key.lower()] = value.strip()
    magic = b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
    accept = base64.b64encode(hashlib.sha1(headers[b"sec-websocket-key"] + magic).digest())
    conn.sendall(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                 b"Sec-WebSocket-Accept: " + accept + b"\r\n\r\n")
    first, second = reader.read(2)
    assert first == 129 and second & 128
    length = second & 127
    if length == 126:
        length = struct.unpack("!H", reader.read(2))[0]
    mask = reader.read(4)
    payload = bytes(byte ^ mask[index % 4] for index, byte in enumerate(reader.read(length)))
    assert "btcusdt@markPrice@1s" in json.loads(payload)["params"]

    def mark(price, market):
        payload = json.dumps({"stream": f"{market.lower()}@markPrice@1s", "data": {
            "e": "markPriceUpdate", "p": str(price), "s": market, "E": int(time.time() * 1000),
        }}, separators=(",", ":")).encode()
        frame = bytes([129, len(payload)]) if len(payload) < 126 else bytes([129, 126]) + struct.pack("!H", len(payload))
        conn.sendall(frame + payload)

    return mark


def run():
    metadata = subprocess.check_output(["cargo", "metadata", "--offline", "--no-deps", "--format-version", "1"], cwd=ROOT)
    bins = Path(json.loads(metadata)["target_directory"]) / os.getenv("TEST_BIN_PROFILE", "debug")
    pg_bin = Path(os.environ.get("PG_BINDIR") or subprocess.check_output(["pg_config", "--bindir"], text=True).strip())
    assert shutil.which("redis-server") and (pg_bin / "initdb").exists(), "Redis and PostgreSQL binaries are required"

    timescale_admin = os.getenv("TEST_TIMESCALE_URL")
    timescale_url = None
    with tempfile.TemporaryDirectory(prefix="perp-integration-", dir=os.getenv("TEST_STORAGE_ROOT")) as tmp, ExitStack() as stack:
        tmp = Path(tmp)
        redis_port, pg_port, api_port, ws_port = [port() for _ in range(4)]
        if timescale_admin:
            test_database = f"perp_test_{secrets.token_hex(6)}"
            parsed = urlsplit(timescale_admin)
            timescale_url = urlunsplit(parsed._replace(path=f"/{test_database}"))
            def admin(query):
                subprocess.run([pg_bin / "psql", "-X", "-v", "ON_ERROR_STOP=1", "-d", timescale_admin, "-c", query],
                               check=True, stdout=subprocess.DEVNULL)
            admin(f"CREATE DATABASE {test_database}")
            stack.callback(admin, f"DROP DATABASE {test_database} WITH (FORCE)")
        logs = {}

        def spawn(name, argv, env=None):
            path = tmp / f"{name}.log"
            stream = stack.enter_context(path.open("ab"))
            process = subprocess.Popen(argv, cwd=ROOT, env=env, stdout=stream, stderr=subprocess.STDOUT)
            stack.callback(stop, process)
            logs[name] = path
            return process

        def redis(*args, database=0):
            return subprocess.check_output(["redis-cli", "-p", str(redis_port), "-n", str(database), "--raw", *map(str, args)], text=True).strip()

        def sql(db, query):
            connection = ["-d", timescale_url] if db == "candles" and timescale_url else [
                "-h", "127.0.0.1", "-p", str(pg_port), "-U", "postgres", "-d", db,
            ]
            return subprocess.check_output([
                pg_bin / "psql", "-XAt", *connection, "-v", "ON_ERROR_STOP=1", "-c", query,
            ], text=True).strip()

        def http(path, expected=200, body=None, token=None, key=None, method=None, api=api_port):
            headers = {"Content-Type": "application/json"}
            if token:
                headers["Authorization"] = f"Bearer {token}"
            if key:
                headers["Idempotency-Key"] = key
            request = urllib.request.Request(
                f"http://127.0.0.1:{api}{path}", headers=headers, method=method,
                data=None if body is None else json.dumps(body).encode(),
            )
            try:
                result = urllib.request.urlopen(request, timeout=13)
            except urllib.error.HTTPError as error:
                result = error
            with result:
                data = result.read()
                accepted = (expected,) if isinstance(expected, int) else expected
                assert result.status in accepted, (path, result.status, data)
                return json.loads(data) if data else None

        def order(token, side, qty, price, **kwargs):
            expected = kwargs.pop("expected", 200)
            return http("/orders", expected=expected, token=token, body={
                "market": "BTCUSDT", "side": side, "qty": qty, "price": price, "leverage": 10,
                "order_type": "LIMIT", **kwargs,
            })

        def mark(price, market="BTCUSDT"):
            time.sleep(0.32)
            send_mark(price, market)
            eventually(lambda: json.loads(redis("HGET", "engine:marks", market) or "{}")
                       .get("mark") == int(Decimal(str(price)) * 100))

        try:
            redis_args = ["redis-server", "--bind", "127.0.0.1", "--port", str(redis_port),
                          "--dir", tmp, "--save", "", "--appendonly", "yes",
                          "--appendfsync", os.getenv("TEST_APPEND_FSYNC", "always")]
            redis_process = spawn("redis", redis_args)
            subprocess.run([pg_bin / "initdb", "-D", tmp / "pg", "-U", "postgres", "-A", "trust", "--no-locale"],
                           stdout=subprocess.DEVNULL, check=True)
            spawn("postgres", [pg_bin / "postgres", "-D", tmp / "pg", "-h", "127.0.0.1",
                               "-p", str(pg_port), "-k", tmp])
            eventually(lambda: redis("PING") == "PONG")
            eventually(lambda: sql("postgres", "SELECT 1") == "1")
            sql("postgres", "CREATE DATABASE perp")
            if not timescale_url:
                sql("postgres", "CREATE DATABASE candles")
            if timescale_url or os.getenv("TEST_TIMESCALE") == "1":
                sql("candles", "CREATE EXTENSION IF NOT EXISTS timescaledb")
                print("TimescaleDB extension version=" + sql("candles", "SELECT extversion FROM pg_extension WHERE extname='timescaledb'"), flush=True)
            listener = stack.enter_context(socket.socket())
            listener.bind(("127.0.0.1", 0))
            listener.listen(1)
            listener.settimeout(8)
            env = {
                **os.environ, "REDIS_URL": f"redis://127.0.0.1:{redis_port}",
                "DATABASE_URL": f"postgres://postgres@127.0.0.1:{pg_port}/perp",
                "TIMESCALE_URL": timescale_url or f"postgres://postgres@127.0.0.1:{pg_port}/candles",
                "JWT_SECRET": secrets.token_hex(32), "ENABLE_SIMULATED_TRANSFERS": "true",
                "API_ADDR": f"127.0.0.1:{api_port}", "PORT": str(ws_port),
                "PRICE_FEED_WS_URL": f"ws://127.0.0.1:{listener.getsockname()[1]}/market/stream",
            }
            engine = spawn("engine", [bins / "matching-engine"], env)
            poller = spawn("poller", [bins / "db-poller"], env)
            spawn("api", [bins / "perp-rust"], env)
            spawn("websocket", [bins / "ws-server"], env)
            eventually(lambda: http("/health") is None)
            eventually(lambda: int(redis("PUBSUB", "NUMSUB", "trades.BTCUSDT").splitlines()[-1]) == 1)
            fixture_feed = spawn("price-feed", [bins / "price-feed"], env)
            send_mark = upstream(stack, listener)
            mark(100)
            http("/balance/equity", 401)

            tokens = {}
            ids = {}
            for username in ("maker", "taker", "liquidity"):
                account = {"username": username, "password": "integration-password"}
                signup = http("/signup", body={**account, "name": username})
                assert "password" not in signup["data"]
                ids[username] = signup["data"]["id"]
                token = http("/login", body=account)["token"]
                tokens[username] = token
                for _ in range(2):
                    assert http("/balance/onramp", body={"amount": 50_000}, token=token, key="topup")["available"] == 50_000
            user_levels = os.getenv("USER_LOAD_LEVELS")
            if user_levels:
                import asyncio
                from backend_load import user_phase

                for index in range(24):
                    name = f"virtual-trader-{index}"
                    account = {"username": name, "password": "integration-password"}
                    http("/signup", body={**account, "name": name})
                    token = http("/login", body=account)["token"]
                    http("/balance/onramp", body={"amount": 10**9}, token=token, key="load")
                    tokens[name] = token
                tokens = {name: token for name, token in tokens.items() if name.startswith("virtual-trader-")}
                seconds = float(os.getenv("USER_LOAD_SECONDS", "60"))
                offload_ws = os.getenv("USER_LOAD_OFFLOAD_WS") == "1"
                for level in map(int, user_levels.split(",")):
                    print(f"USER_LOAD starting users={level} duration_s={seconds}", flush=True)
                    asyncio.run(user_phase(api_port, ws_port, tokens, level, seconds, offload_ws=offload_ws))
                    started = time.monotonic()
                    events = int(redis("XLEN", "engine:events"))

                    def projected():
                        fields = redis("XINFO", "GROUPS", "engine:events").splitlines()
                        group = dict(zip(fields[::2], fields[1::2]))
                        return group.get("lag") == "0" and group.get("pending") == "0"

                    eventually(projected, seconds=30)
                    print(f"USER_LOAD projection events={events} drain_s={time.monotonic() - started:.3f}",
                          flush=True)
                return
            read_ws = websocket(stack, ws_port)
            read_depth = websocket(stack, ws_port, "depth.BTCUSDT")
            maker, taker, liquidity = (tokens[name] for name in ("maker", "taker", "liquidity"))
            http("/balance/onramp", 422, {"amount": 1}, token=maker, key="topup")
            http("/signup", 409, {"username": "maker", "name": "duplicate", "password": "integration-password"})
            http("/login", 401, {"username": "maker", "password": "wrong"})
            resting = order(maker, "SHORT", 5, 10_000, post_only=True)
            assert resting["status"] == "Open"
            depth = http("/markets/BTCUSDT/depth")
            assert depth["asks"] == [{"price": 10000, "quantity": 5}]
            depth_opcode, depth_payload = read_depth()
            assert depth_opcode == 1 and json.loads(depth_payload)["Depth"]["asks"] == depth["asks"]
            http("/markets/UNKNOWN/depth", 422)
            order(maker, "LONG", 1, 10_000, expected=422)
            order(taker, "LONG", 1, 10_000, post_only=True, expected=422)
            http(f"/orders/{resting['id']}", 422, token=taker, method="DELETE")
            assert order(taker, "LONG", 2, 0, order_type="MARKET")["filled_qty"] == 2
            opcode, payload = read_ws()
            assert opcode == 1 and json.loads(payload)["Trade"]["quantity"] == 2
            eventually(lambda: http("/orders/open/BTCUSDT", token=maker)
                       and http("/orders/open/BTCUSDT", token=maker)[0]["filled_qty"] == 2)
            assert http("/positions/open/BTCUSDT", token=taker)["qty"] == 2
            assert http("/markets/BTCUSDT/depth")["asks"] == [{"price": 10000, "quantity": 3}]
            funding = {"command": "ApplyFunding", "request_id": "funding:1", "market": "BTCUSDT", "period": 1, "rate_ppm": 1000}
            redis("XADD", "engine:commands", "*", "payload", json.dumps(funding))
            redis("XADD", "engine:commands", "*", "payload", json.dumps({**funding, "request_id": "funding:duplicate-period"}))
            eventually(lambda: sql("perp", "SELECT count(*) FROM transactions WHERE type IN ('FUNDING_PAYMENT','FUNDING_DEDUCTION')") == "2")
            assert sql("perp", "SELECT sum(amount) FROM transactions WHERE type IN ('FUNDING_PAYMENT','FUNDING_DEDUCTION')") == "0"
            order(taker, "SHORT", 3, 12_000, reduce_only=True)
            order(taker, "LONG", 1, 9000, reduce_only=True, expected=422)

            stop_loss = {"market": "BTCUSDT", "trigger_type": "STOP_LOSS", "trigger_price": 9600, "qty": 2, "position_side": "LONG"}
            http("/triggers", token=taker, body=stop_loss)
            order(liquidity, "LONG", 2, 9900)
            mark(96)
            eventually(lambda: http("/positions/open/BTCUSDT", token=taker) is None)
            eventually(lambda: http("/positions/closed/BTCUSDT", token=taker))
            assert http("/triggers/BTCUSDT", token=taker) == []
            eventually(lambda: http("/orders/open/BTCUSDT", token=taker) == [])

            mark(100)
            assert order(taker, "LONG", 1, 0, order_type="MARKET")["filled_qty"] == 1
            order(liquidity, "LONG", 1, 9100)
            mark(90)
            assert http("/positions/open/BTCUSDT", token=taker) is None
            eventually(lambda: sql("perp", "SELECT count(*) FROM transactions WHERE type = 'LIQUIDATION'") == "1")
            assert http(f"/orders/{resting['id']}", token=maker, method="DELETE")["status"] == "Cancelled"
            eventually(lambda: len(http("/fills", token=taker)) == 4)
            eventually(lambda: sql("candles", "SELECT sum(volume) FROM candles WHERE interval='1m'") == "6")
            assert http("/markets/BTCUSDT/candles/1m")

            last_id = redis("XREVRANGE", "engine:events", "+", "-", "COUNT", 1).splitlines()[0]
            eventually(lambda: last_id in redis("XINFO", "GROUPS", "engine:events")
                       and redis("XPENDING", "engine:events", "db_poller_group").splitlines()[0] == "0")
            stop(poller)
            redis("XGROUP", "SETID", "engine:events", "db_poller_group", "0")
            spawn("poller-restarted", [bins / "db-poller"], env)
            last_id = redis("XREVRANGE", "engine:events", "+", "-", "COUNT", 1).splitlines()[0]
            eventually(lambda: last_id in redis("XINFO", "GROUPS", "engine:events")
                       and redis("XPENDING", "engine:events", "db_poller_group").splitlines()[0] == "0")
            assert sql("perp", "SELECT count(*) FROM fills") == "4"
            assert sql("candles", "SELECT sum(volume) FROM candles WHERE interval='1m'") == "6"
            assert sql("perp", f"SELECT count(*) FROM transactions WHERE type='ONRAMP' AND user_id={ids['maker']}") == "1"

            stop(engine)
            started = time.monotonic()
            http("/balance/equity", expected=504, token=maker)
            assert 9.5 <= time.monotonic() - started < 13
            spawn("engine-restarted", [bins / "matching-engine"], env)
            assert http("/balance/equity", token=maker)["locked"] > 0
            # Close a multi-price position and verify rounding does not create PnL.
            order(taker, "LONG", 1, 0, market="ETHUSDT", order_type="MARKET", expected=422)
            prior = http("/balance/equity", token=taker)["available"]
            for price in (10000, 10001):
                order(maker, "SHORT", 1, price, market="SOLUSDC")
                assert order(taker, "LONG", 1, price, market="SOLUSDC")["status"] == "Filled"
            mark("100.01", "SOLUSDC")
            assert http("/positions/open/SOLUSDC", token=taker)["unrealized_pnl"] == 1
            order(maker, "LONG", 2, 10001, market="SOLUSDC", reduce_only=True, post_only=True)
            result = http("/positions/SOLUSDC/close", body={"max_slippage": 0}, token=taker)
            assert result["filled_qty"] == 2
            assert http("/balance/equity", token=taker)["available"] == prior + 1

            # A take-profit uses the same real price feed and matching path.
            order(liquidity, "SHORT", 1, 9000)
            assert order(taker, "LONG", 1, 9000)["filled_qty"] == 1
            take_profit = {"market": "BTCUSDT", "trigger_type": "TAKE_PROFIT", "trigger_price": 9500,
                           "qty": 1, "position_side": "LONG"}
            first_trigger = http("/triggers", token=taker, body=take_profit)
            http(f"/triggers/{first_trigger['id']}", token=taker, method="DELETE")
            http("/triggers", token=taker, body=take_profit)
            order(maker, "LONG", 1, 9500)
            mark(95)
            assert http("/positions/open/BTCUSDT", token=taker) is None
            assert http("/triggers/BTCUSDT", token=taker) == []
            eventually(lambda: sql("perp", "SELECT count(*) FROM fills") == "9")
            eventually(lambda: sql("candles", "SELECT sum(volume) FROM candles WHERE interval='1m'") == "12")
            assert sql("candles", "SELECT open, high, low, close, volume FROM candles WHERE market='SOLUSDC' AND interval='1d'") == "10000|10001|10000|10001|4"
            assert sql("candles", "SELECT count(DISTINCT interval) FROM candles WHERE market='SOLUSDC'") == "7"
            # Best price wins before FIFO among orders at the same price.
            first = order(maker, "SHORT", 1, 10002, market="SOLUSDC")
            second = order(liquidity, "SHORT", 1, 10002, market="SOLUSDC")
            best = order(liquidity, "SHORT", 1, 10001, market="SOLUSDC")
            sweep = order(taker, "LONG", 2, 10002, market="SOLUSDC")
            eventually(lambda: sql("perp", "SELECT count(*) FROM fills") == "11")
            matched = [fill for fill in http("/fills", token=taker) if fill["taker_order_id"] == sweep["id"]]
            assert {fill["maker_order_id"] for fill in matched} == {first["id"], best["id"]}
            assert http("/markets/SOLUSDC/depth")["asks"] == [{"price": 10002, "quantity": 1}]
            http(f"/orders/{second['id']}", token=liquidity, method="DELETE")
            assert http("/markets/SOLUSDC/depth")["asks"] == []
            funds = http("/balance/equity", token=liquidity)["available"]
            http("/balance/offramp", 422, {"amount": funds + 1}, token=liquidity)
            assert http("/balance/offramp", body={"amount": 1}, token=liquidity)["available"] == funds - 1
            eventually(lambda: sql("candles", "SELECT sum(volume) FROM candles WHERE interval='1m'") == "14")
            if timescale_url or os.getenv("TEST_TIMESCALE") == "1":
                assert sql("candles", "SELECT count(*) FROM timescaledb_information.hypertables WHERE hypertable_name='candles'") == "1"
                assert int(sql("candles", "SELECT count(*) FROM timescaledb_information.chunks WHERE hypertable_name='candles'")) > 0
                print("TimescaleDB hypertable and populated chunk verified", flush=True)
            # Restart durable Redis while API, engine, and poller remain running.
            durable_balance = http("/balance/equity", token=maker)
            durable_position = http("/positions/open/SOLUSDC", token=taker)
            durable_events = redis("XLEN", "engine:events")
            stop(redis_process)
            spawn("redis-restarted", redis_args)
            eventually(lambda: redis("PING") == "PONG")
            eventually(lambda: http("/balance/equity", expected=(200, 503, 504), token=maker)
                       == durable_balance, seconds=25)
            assert http("/balance/onramp", body={"amount": 50_000}, token=maker, key="topup")["available"] == 50_000
            assert http("/balance/equity", token=maker) == durable_balance
            assert http("/positions/open/SOLUSDC", token=taker)["qty"] == durable_position["qty"]
            assert redis("XLEN", "engine:events") == durable_events
            print("API and engine recovered across an AOF Redis restart", flush=True)
            # Two API replicas sharing Redis must correlate their own replies even
            # when the same idempotency key races with different request bodies.
            replica_port = port()
            replica = spawn("api-replica", [bins / "perp-rust"], {
                **env, "API_ADDR": f"127.0.0.1:{replica_port}",
            })
            try:
                eventually(lambda: http("/health", api=replica_port) is None)
                with ThreadPoolExecutor(max_workers=2) as pool:
                    futures = [pool.submit(http, "/balance/onramp", expected=(200, 422), token=maker,
                                           body={"amount": amount}, key="replica-race", api=api)
                               for api, amount in [(api_port, 1), (replica_port, 2)]]
                    results = [future.result() for future in futures]
                assert sum("available" in result for result in results) == 1, results
                assert sum("error" in result for result in results) == 1, results
                assert http("/balance/equity", token=maker)["available"] in (
                    durable_balance["available"] + 1, durable_balance["available"] + 2,
                )
            finally:
                stop(replica)
            stop(fixture_feed)
            if os.getenv("TEST_LIVE_BINANCE") == "1":
                live_env = {key: value for key, value in env.items() if key != "PRICE_FEED_WS_URL"}
                live_env.update(REDIS_URL=f"redis://127.0.0.1:{redis_port}/1", MARKETS="BTCUSDT,ETHUSDT,SOLUSDC")
                live_engine = spawn("binance-live-engine", [bins / "matching-engine"], live_env)
                live = spawn("binance-live", [bins / "price-feed"], live_env)
                try:
                    def live_marks():
                        return {market: json.loads(redis("HGET", "engine:marks", market, database=1) or "{}")
                                for market in markets}
                    markets = ("BTCUSDT", "ETHUSDT", "SOLUSDC")
                    eventually(lambda: all(live_marks().get(market, {}).get("mark_timestamp", 0)
                                           > int(time.time() * 1000) - 10_000 for market in markets), seconds=25)
                    first = live_marks()
                    eventually(lambda: all(live_marks()[market]["mark_timestamp"] > first[market]["mark_timestamp"]
                                           for market in markets), seconds=10)
                    for market in markets:
                        next_mark = live_marks()[market]
                        print(f"Binance live {market}: {first[market]['mark']} -> {next_mark['mark']} quote cents; "
                              f"timestamps {first[market]['mark_timestamp']} -> {next_mark['mark_timestamp']}", flush=True)
                finally:
                    stop(live)
                    stop(live_engine)
            if os.getenv("TEST_ENGINE_CHECKPOINTS", "1") == "1":
                # Use a separate Redis database and a short interval to test the
                # same scheduled checkpoint and journal trimming path as production.
                checkpoint_env = {**env, "REDIS_URL": f"redis://127.0.0.1:{redis_port}/2",
                                  "ENGINE_SNAPSHOT_INTERVAL_MS": "1500"}
                checkpoint_engine = spawn("checkpoint-engine", [bins / "matching-engine"], checkpoint_env)

                def checkpoint():
                    return json.loads(redis("GET", "engine:snapshot", database=2) or "{}")

                def credit(index):
                    key = f"checkpoint:{index}"
                    redis("XADD", "engine:commands", "*", "payload", json.dumps({
                        "command": "AddBalance", "request_id": key, "user_id": 42, "amount": 25,
                    }), database=2)
                    eventually(lambda: redis("HGET", "engine:request-results", f"result:{key}", database=2))

                eventually(checkpoint)
                for index in range(5):
                    credit(index)
                head = redis("GET", "engine:journal-head", database=2)
                eventually(lambda: checkpoint().get("journal_head") == head
                           and redis("XLEN", "engine:journal", database=2) == "1")
                assert checkpoint()["state"]["balances"]["42"]["available"] == 125
                credit(5)
                assert checkpoint()["journal_head"] == head
                checkpoint_engine.kill()
                checkpoint_engine.wait(timeout=5)

                # Concurrent engines race the same cursor after recovery. Only one
                # may advance it, append a journal record, and publish its events.
                a = spawn("checkpoint-recovered-a", [bins / "matching-engine"], checkpoint_env)
                b = spawn("checkpoint-recovered-b", [bins / "matching-engine"], checkpoint_env)
                for index in range(5, 12):
                    credit(index)
                eventually(lambda: checkpoint()["state"]["balances"]["42"]["available"] == 300)
                assert redis("XLEN", "engine:events", database=2) == "12"
                eventually(lambda: redis("XLEN", "engine:journal", database=2) == "1")
                stop(a)
                stop(b)
                legacy_env = {**env, "REDIS_URL": f"redis://127.0.0.1:{redis_port}/3"}
                redis("SET", "engine:state", json.dumps(checkpoint()["state"]), database=3)
                redis("SET", "engine:cursor", "1-0", database=3)
                legacy_engine = spawn("checkpoint-legacy-migration", [bins / "matching-engine"], legacy_env)
                eventually(lambda: json.loads(redis("GET", "engine:snapshot", database=3) or "{}")
                           .get("state", {}).get("balances", {}).get("42", {}).get("available") == 300)
                redis("XADD", "engine:commands", "*", "payload", json.dumps({
                    "command": "AddBalance", "request_id": "migrated-credit", "user_id": 42, "amount": 25,
                }), database=3)
                eventually(lambda: json.loads(redis("HGET", "engine:request-results", "result:migrated-credit", database=3) or "{}")
                           .get("Ok", {}).get("available") == 325)
                stop(legacy_engine)
                print("Engine verified checkpoint cadence, journal trimming, crash recovery, cursor fencing, and legacy state migration", flush=True)
            if os.getenv("RUN_BACKEND_LOAD") == "1":
                from backend_load import benchmark
                for principal in ("maker", "taker"):
                    http("/balance/onramp", body={"amount": 10**12}, token=tokens[principal], key="load-balance")
                levels = tuple(map(int, os.getenv("LOAD_LEVELS", "1,4,16,32").split(",")))
                seconds = float(os.getenv("LOAD_SECONDS", "2"))
                expected = 11
                expected_orders = int(sql("perp", "SELECT count(*) FROM orders"))
                modes = tuple(os.getenv("LOAD_MODES", "http,redis").split(","))
                sustain = os.getenv("LOAD_SUSTAIN")
                if sustain:
                    level, duration = sustain.split(",")
                    sustain = (int(level), float(duration))
                for result in benchmark(api_port, redis_port, tokens, ids, levels, seconds, modes=modes, sustain=sustain):
                    assert result["errors"] == 0, result
                    expected += result["successful_orders"] // 2
                    expected_orders += result["successful_orders"]
                    started = time.monotonic()
                    eventually(lambda: int(sql("perp", "SELECT count(*) FROM fills")) == expected, seconds=120)
                    eventually(lambda: int(sql("candles", "SELECT sum(volume) FROM candles WHERE interval='1m'")) == expected + 3, seconds=120)
                    assert int(sql("perp", "SELECT count(*) FROM orders")) == expected_orders
                    print(f"LOAD projection order_total={expected_orders} fill_total={expected} drain_s={time.monotonic() - started:.3f}", flush=True)
                metrics = [line for line in logs["engine-restarted"].read_text().splitlines()
                           if line.startswith("engine batches=")]
                for line in metrics:
                    print("LOAD timing " + line, flush=True)
            if os.getenv("RUN_EXISTING_RUST_TESTS") == "1":
                subprocess.run(["cargo", "test", "--offline", "--workspace", "--", "--test-threads=1"],
                               cwd=ROOT, env=env, check=True)
            print("Backend integration passed: auth, Redis loopback and timeout, orders, triggers, liquidation, candles, replay and WebSocket.")
        except BaseException:
            for name, path in logs.items():
                print(f"\n{name} log tail:\n" + "\n".join(path.read_text(errors="replace").splitlines()[-25:]))
            raise


if __name__ == "__main__":
    run()
