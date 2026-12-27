//! The tiny list Loafer's own check uses (scripts/verify-cancelled-certs.mjs):
//! one issuer, serials 1 to 64, a full file and a later part.
//!
//!   make-test-list <SHA-256 of the issuer's public key> <folder>
//!
//! full.filter says serial 0x11 is cancelled, part.filter 0x12, both in
//! today's format (v3); full-v4.filter is the full one in the next.

use clubcard::builder::{ApproximateRibbon, ClubcardBuilder, ExactRibbon};
use clubcard_crlite::builder::CRLiteBuilderItem;
use clubcard_crlite::{CRLiteClubcard, CRLiteCoverage, CRLiteQuery, Encoding, IssuerSpkiHash};

fn list(issuer: [u8; 32], cancelled: u8) -> CRLiteClubcard {
    let mut builder = ClubcardBuilder::new();
    let revoked = || CRLiteBuilderItem::revoked(IssuerSpkiHash(issuer), vec![cancelled]);
    let mut approx = builder.new_approx_builder(&issuer);
    approx.insert(revoked());
    approx.set_universe_size(64);
    builder.collect_approx_ribbons(vec![ApproximateRibbon::from(approx)]);
    let mut exact = builder.new_exact_builder(&issuer);
    for serial in 1u8..=64 {
        exact.insert(if serial == cancelled {
            revoked()
        } else {
            CRLiteBuilderItem::not_revoked(IssuerSpkiHash(issuer), vec![serial])
        });
    }
    builder.collect_exact_ribbons(vec![ExactRibbon::from(exact)]);
    // One log, its id 32 times 0x01, watched since ever and for ever.
    let logs = r#"[{"LogID": "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=",
        "MaxTimestamp": 9000000000000, "MinTimestamp": 0, "MMD": 0, "MinEntry": 0}]"#;
    let coverage = CRLiteCoverage::from_mozilla_ct_logs_json(logs.as_bytes());
    CRLiteClubcard::from(builder.build::<CRLiteQuery>(coverage, ()))
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let issuer: Vec<u8> = (0..64)
        .step_by(2)
        .map(|i| u8::from_str_radix(&args[0][i..i + 2], 16).expect("hex"))
        .collect();
    let issuer: [u8; 32] = issuer.try_into().expect("32 bytes");
    for (name, cancelled, encoding) in [
        ("full.filter", 0x11, Encoding::V3),
        ("part.filter", 0x12, Encoding::V3),
        ("full-v4.filter", 0x11, Encoding::V4),
    ] {
        let bytes = list(issuer, cancelled).to_bytes(encoding).expect("encoded");
        std::fs::write(format!("{}/{name}", args[1]), bytes).expect("written");
    }
}
