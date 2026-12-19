"""Local LLM API configuration (OpenAI-compatible chat completions).

Settings are stored in ``AgriTwin/api_config.json`` (gitignored) and can be
edited at runtime from the assistant settings panel, so no restart is needed.
Environment variables are used as fallback when the file does not define a
value: ``DEEPSEEK_API_KEY`` / ``OPENAI_API_KEY`` / ``LLM_API_KEY``,
``DEEPSEEK_BASE_URL`` / ``OPENAI_BASE_URL`` / ``LLM_BASE_URL`` and
``DEEPSEEK_MODEL`` / ``OPENAI_MODEL`` / ``LLM_MODEL``.
"""

import json
import os
import socket
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT / "api_config.json"

DEFAULTS = {
    "base_url": "https://api.deepseek.com",
    "model": "deepseek-chat",
    "temperature": 0.4,
    "max_tokens": 1536,
    "timeout": 120,
}

ENV_KEYS = ("DEEPSEEK_API_KEY", "OPENAI_API_KEY", "LLM_API_KEY")
ENV_BASE_URLS = ("DEEPSEEK_BASE_URL", "OPENAI_BASE_URL", "LLM_BASE_URL")
ENV_MODELS = ("DEEPSEEK_MODEL", "OPENAI_MODEL", "LLM_MODEL")


def _first_env(names):
    for name in names:
        value = os.environ.get(name, "").strip()
        if value:
            return value
    return ""


def _read_file():
    if not CONFIG_PATH.exists():
        return {}
    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def resolve_endpoint(base_url):
    """Turn a provider base URL into an OpenAI-compatible chat completions URL."""
    url = str(base_url or "").strip().rstrip("/")
    if not url:
        return ""
    path = urlsplit(url).path.rstrip("/")
    if path.endswith("/chat/completions"):
        return url
    host = urlsplit(url).hostname or ""
    if host == "api.deepseek.com":
        return url + "/chat/completions"
    if path.endswith(("/v1", "/v4", "/v2", "/v3")):
        return url + "/chat/completions"
    return url + "/v1/chat/completions"


def mask_key(key):
    key = str(key or "")
    if not key:
        return ""
    if len(key) <= 8:
        return "*" * len(key)
    return key[:4] + "****" + key[-4:]


def load_config():
    """Effective config: defaults < env < file (file key presence overrides env)."""
    data = _read_file()
    cfg = dict(DEFAULTS)
    cfg["base_url"] = _first_env(ENV_BASE_URLS) or cfg["base_url"]
    cfg["model"] = _first_env(ENV_MODELS) or cfg["model"]
    for name in ("base_url", "model", "temperature", "max_tokens", "timeout"):
        if name in data:
            cfg[name] = data[name]
    key_source = "none"
    if "api_key" in data:
        cfg["api_key"] = str(data.get("api_key") or "").strip()
        if cfg["api_key"]:
            key_source = "file"
    else:
        cfg["api_key"] = _first_env(ENV_KEYS)
        if cfg["api_key"]:
            key_source = "env"
    try:
        cfg["temperature"] = max(0.0, min(2.0, float(cfg["temperature"])))
    except (TypeError, ValueError):
        cfg["temperature"] = DEFAULTS["temperature"]
    try:
        cfg["max_tokens"] = max(64, min(16384, int(cfg["max_tokens"])))
    except (TypeError, ValueError):
        cfg["max_tokens"] = DEFAULTS["max_tokens"]
    try:
        cfg["timeout"] = max(5, min(600, int(cfg["timeout"])))
    except (TypeError, ValueError):
        cfg["timeout"] = DEFAULTS["timeout"]
    cfg["base_url"] = str(cfg["base_url"] or DEFAULTS["base_url"]).strip().rstrip("/")
    cfg["model"] = str(cfg["model"] or DEFAULTS["model"]).strip()
    cfg["key_source"] = key_source
    cfg["endpoint"] = resolve_endpoint(cfg["base_url"])
    cfg["configured"] = bool(cfg["api_key"])
    return cfg


def public_config(cfg=None):
    cfg = cfg or load_config()
    return {
        "ok": True,
        "configured": cfg["configured"],
        "has_key": bool(cfg["api_key"]),
        "api_key_hint": mask_key(cfg["api_key"]),
        "key_source": cfg["key_source"],
        "base_url": cfg["base_url"],
        "endpoint": cfg["endpoint"],
        "model": cfg["model"],
        "temperature": cfg["temperature"],
        "max_tokens": cfg["max_tokens"],
        "timeout": cfg["timeout"],
        "config_path": CONFIG_PATH.name,
        "env_keys": list(ENV_KEYS),
    }


def _validate_url(value):
    url = str(value or "").strip().rstrip("/")
    if not url:
        raise ValueError("Base URL 不能为空")
    if len(url) > 300 or any(ch.isspace() for ch in url):
        raise ValueError("Base URL 格式不正确")
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ValueError("Base URL 必须以 http:// 或 https:// 开头")
    return url


def update_config(params):
    """Validate and persist settings. Blank api_key keeps the current key."""
    if not isinstance(params, dict):
        return {"ok": False, "error": "参数格式不正确"}
    current = _read_file()
    updated = dict(current)
    try:
        if "base_url" in params:
            updated["base_url"] = _validate_url(params["base_url"])
        if "model" in params:
            model = str(params["model"] or "").strip()
            if not model or len(model) > 120 or any(ord(ch) < 32 for ch in model):
                raise ValueError("模型名称不能为空且不超过 120 个字符")
            updated["model"] = model
        if "temperature" in params:
            temp = float(params["temperature"])
            if not 0 <= temp <= 2:
                raise ValueError("温度需在 0 到 2 之间")
            updated["temperature"] = round(temp, 2)
        if "max_tokens" in params:
            tokens = int(params["max_tokens"])
            if not 64 <= tokens <= 16384:
                raise ValueError("最大输出 tokens 需在 64 到 16384 之间")
            updated["max_tokens"] = tokens
        if "timeout" in params:
            timeout = int(params["timeout"])
            if not 5 <= timeout <= 600:
                raise ValueError("请求超时需在 5 到 600 秒之间")
            updated["timeout"] = timeout
    except (TypeError, ValueError) as error:
        return {"ok": False, "error": str(error)}

    if params.get("clear_key"):
        updated["api_key"] = ""
    elif "api_key" in params:
        key = str(params["api_key"] or "").strip()
        if key:
            if len(key) > 400 or any(ch.isspace() for ch in key):
                return {"ok": False, "error": "API Key 格式不正确"}
            updated["api_key"] = key

    try:
        temp = CONFIG_PATH.with_suffix(".tmp")
        temp.write_text(
            json.dumps(updated, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        os.replace(temp, CONFIG_PATH)
    except OSError as error:
        return {"ok": False, "error": f"写入配置失败：{error}"}
    return {"ok": True, "config": public_config()}


class ApiError(Exception):
    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status


def friendly_error(error):
    """Map HTTP/network exceptions to short Chinese messages."""
    if isinstance(error, urllib.error.HTTPError):
        detail = ""
        try:
            raw = error.read().decode("utf-8", "replace")
            try:
                body = json.loads(raw)
                err = body.get("error") if isinstance(body, dict) else None
                if isinstance(err, dict):
                    detail = err.get("message") or err.get("code") or ""
                elif isinstance(err, str):
                    detail = err
                if not detail and isinstance(body, dict):
                    detail = body.get("message") or body.get("detail") or ""
            except ValueError:
                detail = raw
        except Exception:
            detail = ""
        detail = (detail or "").strip()[:200]
        mapping = {
            400: "请求参数被服务端拒绝（400）",
            401: "API Key 无效或已失效（401），请检查 Key 是否正确",
            402: "账户余额不足（402）",
            403: "无权限访问该接口或模型（403）",
            404: "接口地址或模型不存在（404），请检查 Base URL 与模型名",
            408: "服务端请求超时（408）",
            409: "请求冲突（409）",
            422: "请求参数格式错误（422）",
            429: "请求过于频繁或额度受限（429），请稍后重试",
            500: "服务端内部错误（500）",
            502: "网关错误（502）",
            503: "服务暂不可用（503），请稍后重试",
            504: "网关超时（504）",
        }
        base = mapping.get(error.code)
        if not base:
            base = (
                f"服务端错误（HTTP {error.code}）"
                if error.code >= 500
                else f"请求失败（HTTP {error.code}）"
            )
        return f"{base}：{detail}" if detail else base
    if isinstance(error, urllib.error.URLError):
        reason = getattr(error, "reason", error)
        if isinstance(reason, (TimeoutError, socket.timeout)):
            return "连接超时，请检查网络或代理设置"
        return f"无法连接到 API 服务：{reason}"
    if isinstance(error, (TimeoutError, socket.timeout)):
        return "连接超时，请检查网络或代理设置"
    if isinstance(error, ValueError):
        return f"API 返回内容解析失败，请检查 Base URL 是否正确：{error}"
    return f"调用失败：{error}"


def _post_json(endpoint, payload, api_key, timeout):
    request = urllib.request.Request(
        endpoint,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + api_key,
            "Accept": "application/json",
            "User-Agent": "AgriTwin/1.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, socket.timeout, ValueError) as error:
        raise ApiError(friendly_error(error), getattr(error, "code", None)) from error


def chat_completions(payload, cfg=None, timeout=None):
    """Send an OpenAI-compatible chat/completions request."""
    cfg = cfg or load_config()
    endpoint = cfg.get("endpoint") or resolve_endpoint(cfg.get("base_url", ""))
    if not endpoint:
        raise ApiError("Base URL 未配置")
    if not cfg.get("api_key"):
        raise ApiError("API Key 未配置")
    return _post_json(
        endpoint, payload, cfg["api_key"], timeout or cfg.get("timeout", 120)
    )


def test_connection(params=None):
    """Test connectivity with the given (possibly unsaved) settings."""
    params = params if isinstance(params, dict) else {}
    cfg = load_config()
    try:
        if str(params.get("base_url") or "").strip():
            cfg["base_url"] = _validate_url(params["base_url"])
        if str(params.get("model") or "").strip():
            model = str(params["model"]).strip()
            if len(model) > 120 or any(ord(ch) < 32 for ch in model):
                raise ValueError("模型名称不正确")
            cfg["model"] = model
    except (TypeError, ValueError) as error:
        return {"ok": False, "error": str(error)}
    key = str(params.get("api_key") or "").strip()
    if key:
        cfg["api_key"] = key
    cfg["configured"] = bool(cfg.get("api_key"))
    cfg["endpoint"] = resolve_endpoint(cfg["base_url"])
    if not cfg["api_key"]:
        return {"ok": False, "error": "请先填写 API Key"}
    payload = {
        "model": cfg["model"],
        "messages": [{"role": "user", "content": "ping"}],
        "temperature": 0,
        "max_tokens": 32,
        "stream": False,
    }
    started = time.time()
    try:
        body = chat_completions(payload, cfg, timeout=min(cfg.get("timeout", 120), 30))
        choices = body.get("choices") if isinstance(body, dict) else None
        if not isinstance(choices, list) or not choices:
            return {
                "ok": False,
                "error": "服务返回了 HTTP 200 但缺少 choices 字段，请检查 Base URL 是否为 OpenAI 兼容接口",
            }
        message = choices[0].get("message") or {}
        reply = str(message.get("content") or "").strip()
        return {
            "ok": True,
            "latency_ms": int((time.time() - started) * 1000),
            "model": cfg["model"],
            "endpoint": cfg["endpoint"],
            "reply": reply[:80],
        }
    except ApiError as error:
        return {
            "ok": False,
            "error": str(error),
            "endpoint": cfg["endpoint"],
            "model": cfg["model"],
        }
