"""DemandEcho API: structured demand memory and guarded outbound voice calls."""
from __future__ import annotations

import json
import os
import re
import sqlite3
import urllib.error
import urllib.request
from uuid import uuid4
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

load_dotenv()
DB_PATH = Path(os.getenv("DATABASE_PATH", "./demand_echo.db"))
app = FastAPI(title="DemandEcho", version="0.1.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

CALL_RESULTS_PATH = Path(os.getenv("CALL_RESULTS_PATH", "./data/sarvam_call_results.json"))


@contextmanager
def db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db():
    with db() as c:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS demand_signals (
          id INTEGER PRIMARY KEY, product TEXT NOT NULL, people INTEGER NOT NULL,
          requested_quantity TEXT, preference TEXT, location TEXT,
          captured_at TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'counter'
        );
        CREATE TABLE IF NOT EXISTS carts (
          id TEXT PRIMARY KEY, customer_name TEXT NOT NULL, phone TEXT NOT NULL,
          opted_in INTEGER NOT NULL DEFAULT 0, product TEXT NOT NULL,
          price INTEGER NOT NULL, details TEXT NOT NULL, alternatives TEXT NOT NULL,
          approved_offer TEXT, status TEXT NOT NULL DEFAULT 'abandoned', past_purchases TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS calls (
          id INTEGER PRIMARY KEY, cart_id TEXT NOT NULL, provider_call_id TEXT,
          status TEXT NOT NULL, created_at TEXT NOT NULL, outcome TEXT
        );
        """)
        columns = {row[1] for row in c.execute("PRAGMA table_info(carts)")}
        if "past_purchases" not in columns:
            c.execute("ALTER TABLE carts ADD COLUMN past_purchases TEXT NOT NULL DEFAULT ''")
        c.execute("INSERT OR IGNORE INTO carts (id,customer_name,phone,opted_in,product,price,details,alternatives,approved_offer,status) VALUES (?,?,?,?,?,?,?,?,?,?)", (
          "demo-1042", "Priya (demo)", "", 0,
          "Indigo cotton kurta · Size M", 1499,
          "100% cotton; Indigo; Size M", json.dumps([
            {"name":"Olive cotton kurta · Size M","price":1399,"details":"100% cotton"},
            {"name":"Indigo linen blend · Size M","price":1799,"details":"Lighter linen blend"}
          ]), "DEMO10: 10% off, ₹150 discount", "abandoned"))


@app.on_event("startup")
def startup():
    init_db()


class DemandIn(BaseModel):
    utterance: str = Field(min_length=3, max_length=3000)
    location: Optional[str] = Field(default=None, max_length=120)
    product: Optional[str] = Field(default=None, max_length=160)
    people: int = Field(default=1, ge=1, le=500)
    quantity: Optional[str] = Field(default=None, max_length=80)
    preference: Optional[str] = Field(default=None, max_length=200)


class ConsentIn(BaseModel):
    recipient_confirmed_opt_in: bool
    merchant_authorized: bool


class ConsentRecordIn(BaseModel):
    recipient_confirmed_opt_in: bool


class CartPhoneIn(BaseModel):
    phone_e164: str = Field(min_length=9, max_length=16)


class CartCreateIn(BaseModel):
    customer_name: str = Field(min_length=1, max_length=100)
    phone_e164: str = Field(min_length=9, max_length=16)
    product_name: str = Field(min_length=1, max_length=160)
    cart_value: int = Field(ge=0, le=100000000)
    details: str = Field(default="", max_length=500)
    discount_offer: str = Field(default="", max_length=200)
    past_purchases: str = Field(default="", max_length=300)


class InstantCartCallIn(CartCreateIn):
    customer_consented: bool


def extract_signal(text: str):
    """Deterministic fallback for demo capture; only structured fields persist."""
    number_words={"one":1,"two":2,"three":3,"four":4,"five":5,"six":6,"seven":7,"eight":8,"nine":9,"ten":10}
    m = re.search(r"\b(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:customers?|people|shoppers?)\b", text, re.I)
    people = max(1, min(500, int(m.group(1)) if m and m.group(1).isdigit() else number_words.get(m.group(1).lower(),1) if m else 1))
    q = re.search(r"\b(\d+(?:\.\d+)?)\s*(kg|g|litres?|liters?|l|ml|packs?|pieces?|bottles?)\b", text, re.I)
    quantity = f"{q.group(1)} {q.group(2)}" if q else None
    loc = re.search(r"\b(?:near|at|by)\s+([^,;.!?]{2,80})", text, re.I)
    pref = next((x for x in ["budget/price", "brand", "quality", "color/size"] if re.search({"budget/price":r"cheap|price|cost|budget|₹", "brand":r"brand|instead of|rather", "quality":r"quality|fresh|organic", "color/size":r"colou?r|size|design"}[x], text, re.I)), None)
    product_match=re.search(r"\b(?:asked for|wanted|looking for|requested|need|needed)\s+(.+?)(?=\s+(?:but|however|because|near|at|by|they|we\s+(?:were|ran|didn't))|[,;.!?]|$)",text,re.I)
    product=product_match.group(1).strip() if product_match else text.strip()[:160]
    product=re.sub(r"\b\d+(?:\.\d+)?\s*(?:kg|g|litres?|liters?|l|ml|packs?|pieces?|bottles?)\b", "", product, flags=re.I).strip(" -,") or text.strip()[:160]
    return people, quantity, (loc.group(1).strip() if loc else None), pref, product


@app.get("/api/health")
def health():
    required = ("SARVAM_API_KEY", "SARVAM_ORG_ID", "SARVAM_WORKSPACE_ID", "SARVAM_AGENT_ID", "SARVAM_APP_VERSION", "SARVAM_CONNECTION_ID", "SARVAM_AGENT_PHONE_NUMBER")
    configured = all(os.getenv(k) for k in required)
    enabled = os.getenv("SARVAM_INSTANT_CALLS_ENABLED", "false").lower() == "true"
    return {"ok": True, "outbound_calls_enabled": enabled and configured, "sarvam_configured": configured, "instant_calls_enabled": enabled}


@app.post("/api/sarvam/webhook")
def sarvam_webhook(payload: dict):
    """Persist one Sarvam call-attempt callback as a timestamped JSON record."""
    result = payload.get("final_agent_variables") or payload.get("output_agent_variables") or {}
    record = {
        "received_at": datetime.now(timezone.utc).isoformat(),
        "user_identifier": payload.get("user_identifier"),
        "user_phone_number": payload.get("user_phone_number"),
        "connectivity_status": payload.get("connectivity_status"),
        "status": payload.get("status"),
        "sale_status": result.get("sale_status"),
        "call_summary": result.get("call_summary"),
        "callback_requested": result.get("callback_requested"),
        "grievance_note": result.get("grievance_note"),
        "interaction_id": payload.get("interaction_id"),
        "recording_url": payload.get("recording_url"),
        "duration": payload.get("duration"),
        "failure_reason": payload.get("failure_reason"),
        "interaction_transcript": payload.get("interaction_transcript"),
        "raw_payload": payload,
    }
    CALL_RESULTS_PATH.parent.mkdir(parents=True, exist_ok=True)
    records = []
    if CALL_RESULTS_PATH.exists():
        try:
            records = json.loads(CALL_RESULTS_PATH.read_text(encoding="utf-8"))
            if not isinstance(records, list):
                records = []
        except (json.JSONDecodeError, OSError):
            records = []
    records.append(record)
    CALL_RESULTS_PATH.write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"ok": True, "stored": True, "records": len(records)}


@app.post("/api/demand")
def capture_demand(data: DemandIn):
    people, qty, location, preference, extracted_product = extract_signal(data.utterance)
    product = data.product or extracted_product
    record = (product, data.people if data.people != 1 else people, data.quantity or qty, data.preference or preference, data.location or location, datetime.now(timezone.utc).isoformat())
    with db() as c:
        cur = c.execute("INSERT INTO demand_signals(product,people,requested_quantity,preference,location,captured_at) VALUES(?,?,?,?,?,?)", record)
        signal_id = cur.lastrowid
    return {"id": signal_id, "product":record[0], "people":record[1], "quantity":record[2], "preference":record[3], "location":record[4], "captured_at":record[5], "raw_utterance_saved":False}


@app.get("/api/demand/summary")
def demand_summary():
    with db() as c:
        rows=c.execute("SELECT product,SUM(people) people,MAX(captured_at) last_seen,MAX(preference) preference FROM demand_signals GROUP BY product ORDER BY people DESC").fetchall()
        count=c.execute("SELECT COALESCE(SUM(people),0) FROM demand_signals").fetchone()[0]
        recent=c.execute("SELECT id,product,people,requested_quantity,preference,location,captured_at FROM demand_signals ORDER BY id DESC LIMIT 30").fetchall()
    return {"people":count,"products":[dict(r) for r in rows],"signals":[dict(r) for r in recent]}


@app.get("/api/carts")
def carts():
    with db() as c: rows=c.execute("SELECT * FROM carts ORDER BY status,id").fetchall()
    return [{**dict(r),"opted_in":bool(r["opted_in"]),"alternatives":json.loads(r["alternatives"])} for r in rows]


@app.post("/api/carts")
def create_cart(data: CartCreateIn):
    if not re.fullmatch(r"\+[1-9]\d{7,14}", data.phone_e164):
        raise HTTPException(400, "Enter the phone number in E.164 format, such as +919876543210.")
    cart_id = "cart-" + uuid4().hex[:10]
    with db() as c:
        c.execute("INSERT INTO carts (id,customer_name,phone,opted_in,product,price,details,alternatives,approved_offer,status,past_purchases) VALUES (?,?,?,?,?,?,?,?,?,?,?)", (
            cart_id, data.customer_name.strip(), data.phone_e164, 0, data.product_name.strip(), data.cart_value,
            data.details.strip(), "[]", data.discount_offer.strip(), "abandoned", data.past_purchases.strip()
        ))
    return {"cart_id": cart_id, "created": True, "opted_in": False, "message": "Cart saved. Record customer consent before queuing a call."}


@app.get("/api/sarvam/results")
def sarvam_results():
    if not CALL_RESULTS_PATH.exists():
        return {"results": []}
    try:
        records = json.loads(CALL_RESULTS_PATH.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return {"results": []}
    safe = [{k: record.get(k) for k in (
        "received_at", "user_identifier", "connectivity_status", "sale_status", "call_summary",
        "callback_requested", "grievance_note", "interaction_id", "duration"
    )} for record in reversed(records[-30:])]
    return {"results": safe}


@app.post("/api/carts/{cart_id}/consent")
def record_cart_consent(cart_id: str, consent: ConsentRecordIn):
    with db() as c:
        row=c.execute("SELECT id,phone FROM carts WHERE id=?",(cart_id,)).fetchone()
        if not row: raise HTTPException(404,"Cart not found.")
        if consent.recipient_confirmed_opt_in and not re.fullmatch(r"\+[1-9]\d{7,14}",row["phone"] or ""):
            raise HTTPException(400,"Store a valid E.164 customer phone number before recording call consent.")
        c.execute("UPDATE carts SET opted_in=? WHERE id=?",(int(consent.recipient_confirmed_opt_in),cart_id))
    return {"cart_id":cart_id,"opted_in":consent.recipient_confirmed_opt_in}


@app.put("/api/carts/{cart_id}/phone")
def update_cart_phone(cart_id: str, data: CartPhoneIn):
    if not re.fullmatch(r"\+[1-9]\d{7,14}",data.phone_e164):
        raise HTTPException(400,"Enter the customer number in E.164 format, e.g. +9198XXXXXXXX.")
    with db() as c:
        cur=c.execute("UPDATE carts SET phone=?,opted_in=0 WHERE id=?",(data.phone_e164,cart_id))
        if cur.rowcount==0: raise HTTPException(404,"Cart not found.")
    return {"cart_id":cart_id,"phone_saved":True,"opted_in":False}


@app.post("/api/calls/{cart_id}")
def start_outbound_call(cart_id: str, consent: ConsentIn):
    if not consent.recipient_confirmed_opt_in or not consent.merchant_authorized:
        raise HTTPException(403,"A confirmed customer opt-in and merchant authorization are required.")
    with db() as c: row=c.execute("SELECT * FROM carts WHERE id=?",(cart_id,)).fetchone()
    if not row: raise HTTPException(404,"Cart not found.")
    if not row["opted_in"]: raise HTTPException(403,"This cart has no stored customer opt-in.")
    if not re.fullmatch(r"\+[1-9]\d{7,14}",row["phone"] or ""):
        raise HTTPException(400,"This cart has no valid customer phone number.")
    if os.getenv("SARVAM_INSTANT_CALLS_ENABLED", "false").lower() != "true":
        raise HTTPException(503,"Instant calls are disabled. Enable SARVAM_INSTANT_CALLS_ENABLED after caller-number setup.")
    required=["SARVAM_API_KEY","SARVAM_ORG_ID","SARVAM_WORKSPACE_ID","SARVAM_AGENT_ID","SARVAM_APP_VERSION","SARVAM_CONNECTION_ID","SARVAM_AGENT_PHONE_NUMBER"]
    missing=[k for k in required if not os.getenv(k)]
    if missing: raise HTTPException(503,"Sarvam is not configured. Missing: "+", ".join(missing))
    user = {
        "user_phone_number": row["phone"],
        "user_identifier": row["id"],
        "app_variables": {
            "customer_name": row["customer_name"],
            "business_name": os.getenv("SARVAM_BUSINESS_NAME", "the store"),
            "product_name": row["product"],
            "cart_value": str(row["price"]),
            "discount_offer": row["approved_offer"] or "",
            "past_purchases": row["past_purchases"] or "",
        },
    }
    payload = {
        "app_config": {
            "app_id": os.environ["SARVAM_AGENT_ID"],
            "app_version": int(os.environ["SARVAM_APP_VERSION"]),
            "connection_config": {
                "connection_id": os.environ["SARVAM_CONNECTION_ID"],
                "agent_phone_number": os.environ["SARVAM_AGENT_PHONE_NUMBER"],
            },
            "agent_variables": user["app_variables"],
        },
        "user_config": {"user_phone_number": row["phone"]},
        "webhook_config": {"url": os.getenv("SARVAM_WEBHOOK_URL", "https://demand-echo-webhook.onrender.com/api/sarvam/webhook"), "metadata": {"user_identifier": row["id"]}},
    }
    url = "https://apps.sarvam.ai/api/outbounds/v1/orgs/{}/workspaces/{}/outbounds".format(
        os.environ["SARVAM_ORG_ID"], os.environ["SARVAM_WORKSPACE_ID"]
    )
    req=urllib.request.Request(url,data=json.dumps(payload,ensure_ascii=False).encode(),headers={"X-API-Key":os.environ["SARVAM_API_KEY"],"Content-Type":"application/json"},method="POST")
    try:
        with urllib.request.urlopen(req,timeout=20) as response: result=json.loads(response.read())
    except urllib.error.HTTPError as e:
        raise HTTPException(502,"Sarvam rejected the instant-call request. Check the agent version and phone connection settings.") from e
    except Exception as e:
        raise HTTPException(502,"Could not submit the cart to Sarvam.") from e
    cohort_id=result.get("attempt_id")
    if not cohort_id: raise HTTPException(502,"Sarvam did not return a call attempt ID.")
    created_at=datetime.now(timezone.utc).isoformat()
    with db() as c: c.execute("INSERT INTO calls(cart_id,provider_call_id,status,created_at,outcome) VALUES(?,?,?,?,?)",(cart_id,cohort_id,result.get("status","processing"),created_at,json.dumps(result)))
    return {"call_id":cohort_id,"status":"calling","note":"Sarvam accepted an immediate outbound call attempt."}


@app.post("/api/call-now")
def create_and_call_now(data: InstantCartCallIn):
    if not data.customer_consented:
        raise HTTPException(403, "Confirm that this customer explicitly agreed to receive this call.")
    created = create_cart(CartCreateIn(
        customer_name=data.customer_name, phone_e164=data.phone_e164,
        product_name=data.product_name, cart_value=data.cart_value,
        details=data.details, discount_offer=data.discount_offer,
        past_purchases=data.past_purchases,
    ))
    cart_id = created["cart_id"]
    record_cart_consent(cart_id, ConsentRecordIn(recipient_confirmed_opt_in=True))
    result = start_outbound_call(cart_id, ConsentIn(recipient_confirmed_opt_in=True, merchant_authorized=True))
    return {**result, "cart_id": cart_id, "status": "call_started"}


@app.get("/api/calls")
def call_history():
    with db() as c: return [dict(r) for r in c.execute("SELECT * FROM calls ORDER BY id DESC LIMIT 50").fetchall()]
