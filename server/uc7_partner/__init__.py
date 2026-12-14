"""Strangler package for UC7 Closed B2B Partner Portal & Salesforce Human-in-the-Loop ops."""

from .collab_service import PartnerCollabService, PartnerServiceError
from .partner_db import (
    DEMO_PERSONAS,
    connect_partner_db,
    init_partner_db,
    is_demo_persona_allowed,
    resolve_partner_account,
    seed_demo_data,
)
from .partner_router import partner_router as router, verify_partner_caller
from .pricing_provider import (
    DELIVERY_TIER_LABELS,
    DELIVERY_TIER_RATES_USD,
    PricingProvider,
    ReferenceBandPricingProvider,
    build_mandatory_accessories,
    derive_pricing_status,
)
from .submittal_audit import build_submittal_audit

__all__ = [
    "DEMO_PERSONAS",
    "DELIVERY_TIER_LABELS",
    "DELIVERY_TIER_RATES_USD",
    "PartnerCollabService",
    "PartnerServiceError",
    "PricingProvider",
    "ReferenceBandPricingProvider",
    "build_mandatory_accessories",
    "build_submittal_audit",
    "connect_partner_db",
    "derive_pricing_status",
    "init_partner_db",
    "is_demo_persona_allowed",
    "resolve_partner_account",
    "router",
    "seed_demo_data",
    "verify_partner_caller",
]
