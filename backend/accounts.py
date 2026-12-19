"""Local accounts. The greenhouse is shared, acknowledgments belong to each operator."""

import hashlib
import hmac
import re
import secrets
import sqlite3
import time
from http.cookies import SimpleCookie
from pathlib import Path

DB = Path(__file__).resolve().parent.parent / "accounts.sqlite3"
TTL = 12 * 3600


def connect():
    db = sqlite3.connect(DB)
    db.executescript("""
        CREATE TABLE IF NOT EXISTS users (
          name TEXT PRIMARY KEY, salt BLOB, digest BLOB, created INTEGER);
        CREATE TABLE IF NOT EXISTS sessions (
          token TEXT PRIMARY KEY, name TEXT, expires INTEGER);
        CREATE TABLE IF NOT EXISTS acknowledgments (
          name TEXT, event TEXT, PRIMARY KEY(name,event));
    """)
    return db


def password_hash(password, salt):
    return hashlib.scrypt(
        password.encode(), salt=salt, n=2**15, r=8, p=2, maxmem=64 * 1024 * 1024
    )


def account(cookie, params):
    token = SimpleCookie(cookie).get("agri_session")
    token = token.value if token else ""
    now = int(time.time())
    op = params.get("op", "me")
    with connect() as db:
        db.execute("DELETE FROM sessions WHERE expires <= ?", (now,))
        row = db.execute("SELECT name FROM sessions WHERE token=?", (token,)).fetchone()
        name = row[0] if row else None
        header = None
        if op in ("login", "register"):
            name = str(params["name"]).strip()
            password = params["password"]
            if (
                not re.fullmatch(r"[\w-]{2,24}", name)
                or not isinstance(password, str)
                or not 8 <= len(password) <= 128
            ):
                return {
                    "error": "用户名需 2–24 个字母、汉字、数字、下划线或短横线，密码需 8–128 位"
                }, None
            user = db.execute(
                "SELECT salt,digest FROM users WHERE name=?", (name,)
            ).fetchone()
            if op == "register":
                if user:
                    return {"error": "该用户名已注册"}, None
                salt = secrets.token_bytes(16)
                db.execute(
                    "INSERT INTO users VALUES (?,?,?,?)",
                    (name, salt, password_hash(password, salt), now),
                )
            elif not user or not hmac.compare_digest(
                password_hash(password, user[0]), user[1]
            ):
                return {"error": "用户名或密码错误"}, None
            db.execute("DELETE FROM sessions WHERE token=?", (token,))
            token = secrets.token_urlsafe(32)
            db.execute("INSERT INTO sessions VALUES (?,?,?)", (token, name, now + TTL))
            header = f"agri_session={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={TTL}"
        elif op == "logout":
            db.execute("DELETE FROM sessions WHERE token=?", (token,))
            name = None
            header = "agri_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"
        elif op == "ack":
            if not name or name != params.get("name"):
                return {"error": "请重新登录后确认"}, None
            event = params["event"]
            if not isinstance(event, str) or not 1 <= len(event) <= 160:
                raise ValueError
            db.execute(
                "INSERT OR IGNORE INTO acknowledgments VALUES (?,?)", (name, event)
            )
        elif op != "me":
            raise ValueError
        result = {"name": name, "acks": []}
        if name:
            result["created"] = db.execute(
                "SELECT created FROM users WHERE name=?", (name,)
            ).fetchone()[0]
            result["acks"] = [
                r[0]
                for r in db.execute(
                    "SELECT event FROM acknowledgments WHERE name=?", (name,)
                )
            ]
        return result, header
