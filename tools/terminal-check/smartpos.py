#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.15"
# dependencies = ["waitress>=3.0.2,<4"]
# ///
"""One trusted host, one dedicated Npay terminal, one outstanding order."""
import argparse
import base64
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import sys
import threading
import time
import uuid

from waitress import serve


def require(condition):
    if not condition:
        raise ValueError("Unexpected request or terminal response")


def nexi(path, fields):
    user = os.environ["NEXI_POS_USERNAME"]
    password = os.environ["NEXI_POS_PASSWORD"]
    require(user and password and ":" not in user)
    auth = base64.b64encode(f"{user}:{password}".encode()).decode()
    connection = http.client.HTTPSConnection("api.npay.eu", timeout=12)
    try:
        connection.request("POST", "/pos/v1/" + path, json.dumps(fields), headers={
            "Authorization": "Basic " + auth, "Content-Type": "application/json",
            "Accept-Language": "en", "User-Agent": "ReAITerminalCheck/1 (role:server)",
        })
        response = connection.getresponse()
        require(response.status == 200)
        data = response.read(262145)
        require(len(data) <= 262144)
        payload = json.loads(data)
        require(isinstance(payload, dict) and "error" not in payload)
        return payload
    finally:
        connection.close()


def initialize(db, terminal):
    require(re.fullmatch(r"t-(00|19)[0-9]{8}", terminal))
    with db:
        db.execute("CREATE TABLE register(terminal TEXT PRIMARY KEY, token_hash BLOB, expires INTEGER)")
        db.execute("INSERT INTO register(terminal) VALUES (?)", (terminal,))
        db.execute("""
            CREATE TABLE orders(
              id TEXT PRIMARY KEY, reference TEXT UNIQUE NOT NULL, amount INTEGER NOT NULL,
              original TEXT REFERENCES orders(id), phase TEXT NOT NULL DEFAULT 'ready',
              decision TEXT, result TEXT, scheme TEXT, customer TEXT, merchant TEXT,
              created TEXT DEFAULT CURRENT_TIMESTAMP, updated TEXT DEFAULT CURRENT_TIMESTAMP
            )""")
        db.execute("CREATE UNIQUE INDEX pending ON orders((1)) WHERE phase NOT IN ('paid','refunded','failed')")
        db.execute("CREATE UNIQUE INDEX refund ON orders(original) WHERE phase != 'failed'")


def stage(db, reference, amount=None, purchase=None):
    require(re.fullmatch(r"[A-Za-z0-9_-]{1,48}", reference))
    original = None
    with db:
        if purchase:
            sale = db.execute("SELECT id,amount FROM orders WHERE reference=? AND phase='paid'", (purchase,)).fetchone()
            require(sale)
            original, amount = sale
        require(type(amount) is int and 0 < amount <= 9999999999)
        db.execute("INSERT INTO orders(id,reference,amount,original) VALUES (?,?,?,?)",
                   (str(uuid.uuid4()), reference, amount, original))


def current(db):
    return db.execute("SELECT * FROM orders ORDER BY rowid DESC LIMIT 1").fetchone()


def save(db, order, phase, **changes):
    assignments = "".join(f", {key}=?" for key in changes)
    with db:
        count = db.execute(f"UPDATE orders SET phase=?, updated=CURRENT_TIMESTAMP{assignments} WHERE id=? AND phase=?",
                           (phase, *changes.values(), order["id"], order["phase"])).rowcount
        require(count == 1)


def snapshot(terminal, row):
    result = {"terminal": terminal, "phase": "idle"}
    if row:
        result.update({k: row[k] for k in ("id", "reference", "amount", "phase", "result", "scheme", "customer", "merchant")})
        result["operation"] = "refund" if row["original"] else "purchase"
    return result


class Register:
    def __init__(self, db):
        self.db = db
        self.terminal = db.execute("SELECT terminal FROM register").fetchone()[0]
        self.lock = threading.Lock()

    def verify(self):
        state = nexi("terminal/status", {"terminal_id": self.terminal})["status"]
        require(state["terminal_id"] == self.terminal and state.get("connected") is not False
                and state.get("transaction_state", "READY") == "READY")

    def request(self, action, identifier):
        with self.lock:
            row = current(self.db)
            if action == "current" and identifier is not None:
                # Another order may have been staged before the till saw the final result.
                row = self.db.execute("SELECT * FROM orders WHERE id=?", (identifier,)).fetchone()
                require(row)
            elif action != "current":
                require(row and identifier == row["id"])
                self.advance(row, action)
                row = self.db.execute("SELECT * FROM orders WHERE id=?", (identifier,)).fetchone()
            return snapshot(self.terminal, row)

    def advance(self, row, action):
        phase = row["phase"]
        keys = {"terminal_id": self.terminal, "external_id": row["id"]}
        kind = "refund" if row["original"] else "purchase"
        if action == "start" and phase == "ready":
            self.verify()
            # From this commit onward a lost response can only trigger lookup or cancellation.
            save(self.db, row, "pending")
            fields = dict(keys, currency="NOK", requested_amount=row["amount"], options={"wait_seconds": 2})
            if row["original"]:
                fields.update(original_purchase_terminal_id=self.terminal, original_purchase_external_id=row["original"])
            reply = nexi("transaction/" + kind, fields)
        elif action == "cancel" and phase == "ready":
            save(self.db, row, "failed", result="ABORTED")
            return
        elif action == "confirm" or action == "cancel":
            require(phase == "review" or (phase in ("pending", "unsupported") and action == "cancel"))
            # Persist the irrevocable operator decision before the network call.
            save(self.db, row, "settling", decision="SUCCESS" if action == "confirm" else "ABORTED")
            self.settle(current(self.db))
            return
        elif action == "check" and phase in ("settling", "verifying"):
            self.settle(row)
            return
        elif action == "check" and phase != "pending":
            return
        else:
            require(action == "check" and phase == "pending")
            reply = nexi("transaction/get", dict(keys, options={"wait_seconds": 2}))
        row = current(self.db)
        tx = reply["transaction"]
        require(all(tx[k] == v for k, v in keys.items()) and tx["type"] == kind.upper()
                and tx["currency"] == "NOK" and type(tx["requested_amount"]) is int
                and tx["requested_amount"] == row["amount"])
        if tx["state"] == "PROCESSING":
            return
        require(tx["state"] == "AWAITING_CONFIRM")
        code = tx["result_code"]
        require(re.fullmatch(r"[A-Z0-9_]{1,255}", code))
        method = tx.get("payment_method_details") or {}
        scheme = method.get("card_scheme", "UNKNOWN")
        require(re.fullmatch(r"[A-Z0-9_]{1,32}", scheme))
        receipt = dict(customer=tx.get("receipt_details_customer"), merchant=tx.get("receipt_details_merchant"))
        for text in receipt.values():
            require(text is None or re.fullmatch(r"([ -~\u00a0-\u00ff]{0,32}\n){1,31}", text))
        if code != "SUCCESS":
            save(self.db, row, "settling", decision=code, scheme=scheme, result=code, **receipt)
            self.settle(current(self.db))
            return
        # No tip, cashback, partial approval, surcharge, signature or currency conversion in this pilot.
        supported = (all(type(tx.get(k)) is int and tx[k] == row["amount"]
                         for k in ("total_amount", "authorized_amount"))
                     and not any(tx.get(k) for k in ("tip_amount", "cashback_amount", "surcharge_amount", "dcc"))
                     and method.get("cardholder_verification") not in ("SIGNATURE", "PIN_AND_SIGNATURE")
                     and (not row["original"] or (tx.get("original_purchase_external_id") == row["original"]
                                                  and tx.get("original_purchase_terminal_id") == self.terminal))
                     and receipt["customer"] and receipt["customer"].strip())
        save(self.db, row, "review" if supported else "unsupported", scheme=scheme, **receipt)

    def settle(self, row):
        keys = {"terminal_id": self.terminal, "external_id": row["id"]}
        decision = row["decision"]
        if row["phase"] == "settling":
            fields = dict(keys, result_code=decision)
            if decision == "SUCCESS":
                fields["options"] = {"commit_window_seconds": 0}
            nexi("transaction/confirm", fields)
            save(self.db, row, "verifying")
            row = current(self.db)
        tx = nexi("transaction/get", dict(keys, options={"wait_seconds": 0}))["transaction"]
        require(all(tx[k] == v for k, v in keys.items()))
        if tx["state"] != "COMMITTED":
            return
        if decision != "SUCCESS":
            require(re.fullmatch(r"[A-Z0-9_]{1,255}", tx["result_code"]) and tx["result_code"] != "SUCCESS"
                    and tx.get("captured_amount", 0) == 0)
            save(self.db, row, "failed", result=row["result"] or "ABORTED")
            return
        require(tx["result_code"] == "SUCCESS" and tx["currency"] == "NOK"
                and tx["type"] == ("REFUND" if row["original"] else "PURCHASE")
                and all(type(tx.get(k)) is int and tx[k] == row["amount"]
                        for k in ("captured_amount", "requested_amount", "total_amount", "authorized_amount"))
                and (not row["original"] or (tx.get("original_purchase_external_id") == row["original"]
                                             and tx.get("original_purchase_terminal_id") == self.terminal))
                and (tx.get("payment_method_details") or {}).get("card_scheme", "UNKNOWN") == row["scheme"])
        save(self.db, row, "refunded" if row["original"] else "paid", result="SUCCESS")

    def recover(self):
        delay = 1
        while True:
            time.sleep(delay)
            try:
                with self.lock:
                    row = current(self.db)
                    if row and row["phase"] == "pending":
                        self.advance(row, "check")
                    elif row and row["phase"] in ("settling", "verifying"):
                        self.settle(row)
                delay = 1
            except Exception:
                print("Transaction unresolved. Retrying lookup or the recorded decision.", file=sys.stderr)
                delay = min(delay * 2, 60)

    def app(self, env, start):
        def respond(status, payload=None):
            start(status, [("Content-Type", "application/json"), ("Cache-Control", "no-store")])
            return [json.dumps(payload or {}).encode()]

        if (env["REQUEST_METHOD"] != "POST" or env["PATH_INFO"] != "/v1/terminal"
                or env.get("CONTENT_TYPE") != "application/json" or env.get("QUERY_STRING")):
            return respond("400 Bad Request")
        bearer = env.get("HTTP_AUTHORIZATION", "")
        if not re.fullmatch(r"Bearer [a-f0-9]{64}", bearer):
            return respond("401 Unauthorized")
        try:
            with self.lock:
                digest, expiry = self.db.execute("SELECT token_hash,expires FROM register").fetchone()
            if not digest or time.time() >= expiry or not secrets.compare_digest(
                    digest, hashlib.sha256(bearer[7:].encode()).digest()):
                return respond("401 Unauthorized")
            size = int(env["CONTENT_LENGTH"])
            require(0 < size <= 512)
            data = json.loads(env["wsgi.input"].read(size))
            require(data["terminal"] == self.terminal)
            if data["action"] == "confirm":
                require(data.get("recorded") is True)
            return respond("200 OK", self.request(data["action"], data.get("id")))
        except Exception:
            return respond("409 Conflict")


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("init").add_argument("terminal")
    sale = commands.add_parser("purchase")
    sale.add_argument("reference")
    sale.add_argument("ore", type=int)
    refund = commands.add_parser("refund")
    refund.add_argument("reference")
    refund.add_argument("purchase_reference")
    commands.add_parser("pair").add_argument("hostname")
    commands.add_parser("revoke")
    commands.add_parser("status")
    commands.add_parser("serve").add_argument("--live", action="store_true")
    args = parser.parse_args()
    if args.action == "init":
        args.database.touch(exist_ok=False)
    db = sqlite3.connect(args.database.resolve().as_uri() + "?mode=rw", uri=True, check_same_thread=False)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA synchronous=FULL")
    if args.action == "init":
        initialize(db, args.terminal)
        return
    register = Register(db)
    if args.action == "purchase":
        stage(db, args.reference, args.ore)
    elif args.action == "refund":
        stage(db, args.reference, purchase=args.purchase_reference)
    elif args.action == "status":
        for row in db.execute("SELECT reference,id,amount,phase,scheme,result,updated FROM orders ORDER BY rowid DESC LIMIT 20"):
            print(*row)
    elif args.action == "pair":
        require(re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,}", args.hostname))
        token = secrets.token_hex(32)
        with db:
            db.execute("UPDATE register SET token_hash=?, expires=?",
                       (hashlib.sha256(token.encode()).digest(), int(time.time()) + 3600))
        print(f"{args.hostname}/{register.terminal}/{token}")
    elif args.action == "revoke":
        with db:
            db.execute("UPDATE register SET token_hash=NULL, expires=NULL")
    else:
        require(args.live == register.terminal.startswith("t-00"))
        require(os.environ.get("NEXI_POS_USERNAME") and os.environ.get("NEXI_POS_PASSWORD"))
        # Lock a separate file so advisory locking cannot conflict with SQLite on macOS.
        with Path(str(args.database.resolve()) + ".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            threading.Thread(target=register.recover, daemon=True).start()
            serve(register.app, host="127.0.0.1", port=8765, threads=1, max_request_body_size=1024)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, sqlite3.Error, OSError):
        sys.exit("Check terminal, mode, credentials, storage and outstanding orders. Use status before retrying.")
