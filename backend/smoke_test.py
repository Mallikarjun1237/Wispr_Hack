"""Offline API smoke test. It never places a phone call."""
import os
import tempfile

temp = tempfile.TemporaryDirectory()
os.environ["DATABASE_PATH"] = os.path.join(temp.name, "smoke.db")
from fastapi import HTTPException
from app import startup, health, DemandIn, capture_demand, demand_summary, carts, ConsentIn, start_outbound_call

startup()
assert health()["ok"]
body = capture_demand(DemandIn(utterance="Three customers asked for sunflower oil near the entrance; they wanted a cheaper brand."))
assert body["people"] == 3 and body["raw_utterance_saved"] is False, body
summary = demand_summary()
assert summary["people"] == 3 and summary["products"][0]["product"], summary
cart = carts()[0]
assert cart["opted_in"] is False
try:
    start_outbound_call(cart["id"], ConsentIn(recipient_confirmed_opt_in=True, merchant_authorized=True))
    raise AssertionError("Call guard did not block the non-consented demo cart")
except HTTPException as exc:
    assert exc.status_code == 403, exc.detail
print("Smoke test passed: demand capture, summary, and no-consent call guard. No call was placed.")
temp.cleanup()
