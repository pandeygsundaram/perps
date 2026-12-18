"""Closed-loop order benchmark for the isolated integration environment."""

from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from http.client import HTTPConnection
import json
import math
import socket
import threading
import time
import uuid


class RedisConnection:
    def __init__(self, port):
        self.socket = socket.create_connection(("127.0.0.1", port), timeout=12)
        self.reader = self.socket.makefile("rb")

    def close(self):
        self.socket.shutdown(socket.SHUT_RDWR)
        self.reader.close()
        self.socket.close()

    def send(self, *args):
        parts = [str(arg).encode() for arg in args]
        self.socket.sendall(f"*{len(parts)}\r\n".encode() + b"".join(
            f"${len(part)}\r\n".encode() + part + b"\r\n" for part in parts))

    def read(self):
        line = self.reader.readline()
        if not line:
            raise EOFError("Redis disconnected")
        data = line[1:-2]
        if line.startswith(b"+"):
            return data
        if line.startswith(b"-"):
            raise RuntimeError(data.decode())
        if line.startswith(b":"):
            return int(data)
        if line.startswith(b"$"):
            size = int(data)
            return self.reader.read(size + 2)[:-2] if size >= 0 else None
        if line.startswith(b"*"):
            return [self.read() for _ in range(int(data))]
        raise RuntimeError(f"unexpected Redis frame {line!r}")


class Replies:
    def __init__(self, port):
        self.connection = RedisConnection(port)
        self.connection.send("SUBSCRIBE", "engine:acks")
        assert self.connection.read()[:2] == [b"subscribe", b"engine:acks"]
        self.waiting = {}
        self.lock = threading.Lock()
        self.closed = False
        self.thread = threading.Thread(target=self.listen, daemon=True)
        self.thread.start()

    def listen(self):
        try:
            while True:
                _, _, payload = self.connection.read()
                reply = json.loads(payload)
                with self.lock:
                    waiting = self.waiting.get(reply["request_id"])
                    if waiting:
                        event, box = waiting
                        box.append(reply["result"])
                        event.set()
        except (EOFError, OSError):
            if not self.closed:
                raise

    @contextmanager
    def register(self, request_id):
        event, box = threading.Event(), []
        with self.lock:
            self.waiting[request_id] = (event, box)
        try:
            yield event, box
        finally:
            with self.lock:
                self.waiting.pop(request_id, None)

    def close(self):
        self.closed = True
        self.connection.close()
        self.thread.join(timeout=3)


def percentiles(samples):
    if not samples:
        return {}
    ordered = sorted(samples)
    return {f"p{p}_ms": round(ordered[math.ceil(len(ordered) * p / 100) - 1], 3)
            for p in (50, 95, 99)} | {"max_ms": round(ordered[-1], 3)}


def phase(mode, api_port, redis_port, markets, concurrency, seconds, tokens, ids, replies):
    active = defaultdict(int)
    peaks = defaultdict(int)
    activity = threading.Lock()
    deadline = start = 0.0

    def begin():
        nonlocal start, deadline
        start = time.monotonic()
        deadline = start + seconds

    ready = threading.Barrier(len(markets) * concurrency + 1, action=begin)

    def worker(market):
        connection = HTTPConnection("127.0.0.1", api_port, timeout=12) if mode == "http" else RedisConnection(redis_port)
        samples = []
        errors = deque(maxlen=3)
        failures = 0
        try:
            ready.wait(timeout=15)
            while time.monotonic() < deadline:
                for side, principal in (("SHORT", "maker"), ("LONG", "taker")):
                    request_id = str(uuid.uuid4())
                    body = {"market": market, "side": side, "order_type": "LIMIT", "price": 10_000,
                            "qty": 1, "leverage": 10}
                    now = time.perf_counter()
                    with activity:
                        active[market] += 1
                        peaks[market] = max(peaks[market], active[market])
                    try:
                        if mode == "http":
                            connection.request("POST", "/orders", json.dumps(body), {
                                "Content-Type": "application/json", "Authorization": f"Bearer {tokens[principal]}",
                                "Idempotency-Key": request_id,
                            })
                            response = connection.getresponse()
                            data = response.read()
                            if response.status != 200:
                                raise RuntimeError(f"HTTP {response.status}: {data!r}")
                        else:
                            with replies.register(request_id) as (event, box):
                                connection.send("XADD", "engine:commands", "*", "payload", json.dumps({
                                    **body, "command": "CreateOrder", "request_id": request_id, "user_id": ids[principal],
                                }))
                                connection.read()
                                if not event.wait(10):
                                    raise TimeoutError("Redis reply timeout")
                                if "Ok" not in box[0]:
                                    raise RuntimeError(str(box[0]))
                        samples.append((time.perf_counter() - now) * 1000)
                    except (OSError, EOFError, RuntimeError) as error:
                        failures += 1
                        errors.append(str(error))
                        return market, samples, failures, list(errors)
                    finally:
                        with activity:
                            active[market] -= 1
        finally:
            connection.close()
        return market, samples, failures, list(errors)

    with ThreadPoolExecutor(max_workers=len(markets) * concurrency) as pool:
        pending = [pool.submit(worker, market) for market in markets for _ in range(concurrency)]
        ready.wait(timeout=15)
        results = [future.result() for future in pending]
        elapsed = time.monotonic() - start
    grouped = defaultdict(list)
    failed, errors = 0, []
    for market, samples, failures, messages in results:
        grouped[market].extend(samples)
        failed += failures
        errors.extend(messages)
    combined = [latency for samples in grouped.values() for latency in samples]
    return {
        "mode": mode, "concurrency_per_market": concurrency, "elapsed_s": round(elapsed, 3),
        "successful_orders": len(combined), "errors": failed, "error_samples": errors[:5],
        "orders_per_s": round(len(combined) / elapsed, 1), **percentiles(combined),
        "markets": {market: {
            "orders": len(grouped[market]), "orders_per_s": round(len(grouped[market]) / elapsed, 1),
            "peak_in_flight": peaks[market], **percentiles(grouped[market]),
        } for market in markets},
    }


def benchmark(api_port, redis_port, tokens, ids, levels, seconds, modes=("http", "redis"), sustain=None):
    markets = ("BTCUSDT", "ETHUSDT", "SOLUSDC")
    replies = Replies(redis_port)
    try:
        for mode in modes:
            phases = [(level, seconds) for level in levels]
            if sustain and mode == "http":
                phases.append(sustain)
            for level, duration in phases:
                result = phase(mode, api_port, redis_port, markets, level, duration, tokens, ids, replies)
                print("LOAD " + json.dumps(result, sort_keys=True), flush=True)
                yield result
    finally:
        replies.close()


async def user_phase(api_port, ws_port, tokens, users, seconds, *, offload_ws=False):
    """Measure the same connected-user journey for each load level."""
    import asyncio
    import random
    from websockets.asyncio.client import connect
    from websockets.exceptions import WebSocketException

    loop = asyncio.get_running_loop()
    rng = random.Random(71)
    markets = ("BTCUSDT", "ETHUSDT", "SOLUSDC")
    accounts = tuple(tokens.values())
    request_samples = defaultdict(list)
    failures = defaultdict(int)
    examples = deque(maxlen=6)
    sockets = {}
    socket_failures = 0
    frames = 0
    probe_samples = []
    ready = asyncio.Semaphore(256)
    start = deadline = 0.0
    thread_state = threading.local()
    connections = []
    peak = 0
    in_flight = 0
    completed_in_window = 0

    def request(method, path, token, body):
        conn = getattr(thread_state, "conn", None)
        if conn is None:
            conn = thread_state.conn = HTTPConnection("127.0.0.1", api_port, timeout=12)
            connections.append(conn)
        headers = {"Authorization": f"Bearer {token}"}
        if method != "GET":
            headers["Idempotency-Key"] = str(uuid.uuid4())
        if body is not None:
            headers["Content-Type"] = "application/json"
        try:
            conn.request(method, path, None if body is None else json.dumps(body), headers)
            response = conn.getresponse()
            data = response.read()
            if response.status != 200:
                raise RuntimeError(f"{response.status}: {data[:120]!r}")
            return json.loads(data)["id"] if method == "POST" else None
        except (OSError, EOFError, RuntimeError, ValueError, KeyError):
            conn.close()
            raise

    async def send(pool, when, method, path, token, body=None):
        nonlocal peak, in_flight, completed_in_window
        if when >= deadline:
            return None
        await asyncio.sleep(max(0, when - loop.time()))
        label = method if method != "GET" else path.split("/")[1]
        in_flight += 1
        peak = max(peak, in_flight)
        try:
            result = await loop.run_in_executor(pool, request, method, path, token, body)
            return result
        except (OSError, EOFError, RuntimeError, ValueError, KeyError) as error:
            failures[label] += 1
            examples.append(f"{method} {path}: {error}")
            return None
        finally:
            in_flight -= 1
            completed = loop.time()
            if completed < deadline:
                completed_in_window += 1
            request_samples[label].append((completed - when) * 1000)

    async def open_socket(index):
        nonlocal socket_failures
        market = markets[index % len(markets)]
        async with ready:
            ws = None
            try:
                ws = await connect(
                    f"ws://127.0.0.1:{ws_port}/ws", compression=None, proxy=None,
                    ping_interval=None, open_timeout=7, close_timeout=1,
                    local_addr=(f"127.0.0.{1 + (index // 10000) % 200}", 0),
                )
                await ws.send(json.dumps({"method": "SUBSCRIBE", "params": [
                    f"depth.{market}", f"trades.{market}"]}))
                await asyncio.wait_for(await ws.ping(), 5)
                sockets[index] = ws
            except (OSError, TimeoutError, EOFError, WebSocketException) as error:
                socket_failures += 1
                examples.append(f"WS connect: {error}")
                if ws is not None:
                    ws.transport.close()

    async def consume(ws):
        nonlocal frames, socket_failures
        failed = False
        try:
            async for _ in ws:
                if start and loop.time() < deadline:
                    frames += 1
        except (OSError, EOFError, WebSocketException) as error:
            if not deadline or loop.time() < deadline:
                examples.append(f"WS read: {error}")
                failed = True
        if failed or not deadline or loop.time() < deadline:
            socket_failures += 1

    async def probe(index, ws):
        await asyncio.sleep(2 + index % 15)
        while loop.time() < deadline:
            try:
                before = loop.time()
                await asyncio.wait_for(await ws.ping(), 5)
                probe_samples.append((loop.time() - before) * 1000)
            except (OSError, TimeoutError, EOFError, WebSocketException):
                probe_samples.append(5000)
                return
            await asyncio.sleep(15)

    async def journey(pool, index, offset):
        market = markets[index % len(markets)]
        token = accounts[(index // len(markets)) % len(accounts)]
        # Twelve evenly paced actions every 288 seconds, with randomized user offsets.
        actions = [
            ("GET", f"/markets/{market}/depth"),
            ("GET", f"/markets/{market}/candles/1m"),
            ("GET", f"/orders/open/{market}"),
            ("GET", f"/positions/open/{market}"),
            ("GET", "/balance/equity"),
            ("GET", f"/markets/{market}/depth"),
            ("POST", "/orders"),
            ("DELETE", ""),
            ("GET", f"/orders/open/{market}"),
            ("GET", "/fills"),
            ("GET", f"/markets/{market}/candles/1m"),
            ("GET", f"/markets/{market}/depth"),
        ]
        # Start users at different points in their sessions. A cancel follows its place.
        slot, delay = divmod(offset, 24)
        when = start + delay
        order_id = None
        while when < deadline:
            method, path = actions[int(slot)]
            if method == "POST":
                order_id = await send(pool, when, method, path, token, {
                    "market": market, "side": "LONG", "order_type": "LIMIT",
                    "price": 100, "qty": 1, "leverage": 10, "post_only": True,
                })
            elif method == "DELETE":
                if order_id:
                    await send(pool, when, method, f"/orders/{order_id}", token)
                    order_id = None
            else:
                await send(pool, when, method, path, token)
            when += 24
            slot = (slot + 1) % len(actions)
        return order_id, token

    socket_target = len(markets) if offload_ws else users
    open_start = loop.time()
    await asyncio.gather(*(open_socket(index) for index in range(socket_target)))
    open_elapsed = loop.time() - open_start
    readers = [asyncio.create_task(consume(ws)) for ws in sockets.values()]
    with ThreadPoolExecutor(max_workers=96) as pool:
        try:
            start = loop.time()
            deadline = start + seconds
            probes = [asyncio.create_task(probe(index, ws)) for index, ws in sockets.items()
                      if offload_ws or index % max(1, users // 150) == 0]
            user_indices = range(users) if offload_ws else sockets
            finished = await asyncio.gather(*(journey(pool, index, rng.random() * 288)
                                               for index in user_indices))
            await asyncio.sleep(max(0, deadline - loop.time()))
            connected_end = sum(ws.close_code is None for ws in sockets.values())
            for task in probes:
                task.cancel()
            await asyncio.gather(*probes, return_exceptions=True)
        finally:
            for ws in sockets.values():
                ws.transport.close()
            await asyncio.gather(*readers, return_exceptions=True)

        samples = [latency for group in request_samples.values() for latency in group]
        errors = sum(failures.values())
        latency = percentiles(samples)
        error_rate = errors / len(samples) if samples else 1
        probe_latency = percentiles(probe_samples)
        result = {
            "users": users, "ws_target": socket_target,
            "connected_start": len(sockets), "connected_end": connected_end,
            "ws_failures": socket_failures, "ws_frames": frames, "ws_ping": probe_latency,
            "connect_s": round(open_elapsed, 2), "duration_s": seconds,
            "http_requests": len(samples), "offered_http_rps": round(len(samples) / seconds, 1),
            "http_completed_in_window": completed_in_window,
            "http_rps": round(completed_in_window / seconds, 1),
            "request_drain_s": round(max(0, loop.time() - deadline), 3),
            "http_errors": errors, "http_error_pct": round(error_rate * 100, 3),
            "error_samples": list(examples), "peak_in_flight_http": peak, **latency,
            "http_by_action": {name: {"requests": len(group), "errors": failures[name],
                                      **percentiles(group)} for name, group in request_samples.items()},
            "pass": bool(samples and latency["p95_ms"] < 500 and latency["p99_ms"] < 1000
                         and error_rate < 0.01 and connected_end / socket_target > 0.99
                         and probe_samples and probe_latency["p99_ms"] < 1000 and frames),
        }
        print("USER_LOAD " + json.dumps(result, sort_keys=True), flush=True)
        # Close orders whose scheduled cancellation falls beyond the measurement window.
        pending = [(order_id, token) for order_id, token in finished if order_id]
        for batch_start in range(0, len(pending), 48):
            batch = pending[batch_start:batch_start + 48]
            await asyncio.gather(*(loop.run_in_executor(
                pool, request, "DELETE", f"/orders/{order_id}", token, None,
            ) for order_id, token in batch), return_exceptions=True)
        for conn in connections:
            conn.close()
    return result
