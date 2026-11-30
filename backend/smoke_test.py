"""Offline API smoke test. It never places a phone call."""
import os
import tempfile

temp = tempfile.TemporaryDirectory()
os.environ["DATABASE_PATH"] = os.path.join(temp.name, "smoke.db")
os.environ["CALL_RESULTS_PATH"] = os.path.join(temp.name, "sarvam_call_results.json")
from fastapi import HTTPException
from app import startup, health, DemandIn, CartCreateIn, InstantCartCallIn, capture_demand, create_cart, create_and_call_now, demand_summary, carts, ConsentIn, start_outbound_call, sarvam_results

startup()
assert health()["ok"]
body = capture_demand(DemandIn(utterance="Three customers asked for sunflower oil near the entrance; they wanted a cheaper brand."))
assert body["people"] == 3 and body["raw_utterance_saved"] is False, body
summary = demand_summary()
assert summary["people"] == 3 and summary["products"][0]["product"], summary
saved = create_cart(CartCreateIn(customer_name="Demo Customer", phone_e164="+919876543210", product_name="Demo shirt", cart_value=1200))
assert saved["created"] and saved["opted_in"] is False, saved
cart = carts()[0]
assert cart["opted_in"] is False
try:
    create_and_call_now(InstantCartCallIn(customer_name="No Consent", phone_e164="+919876543210", product_name="Sample", cart_value=100, customer_consented=False))
    raise AssertionError("Instant call route did not block missing consent")
except HTTPException as exc:
    assert exc.status_code == 403, exc.detail
try:
    start_outbound_call(cart["id"], ConsentIn(recipient_confirmed_opt_in=True, merchant_authorized=True))
    raise AssertionError("Call guard did not block the non-consented demo cart")
except HTTPException as exc:
    assert exc.status_code == 403, exc.detail
assert sarvam_results()["results"] == []
print("Smoke test passed: demand capture, cart entry, result feed, and no-consent call guard. No call or Sarvam request was made.")
temp.cleanup()
