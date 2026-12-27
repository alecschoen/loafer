// Mozilla's list of cancelled certificates, CRLite (LOAF-614): the bridge to
// Mozilla's own reader, clubcard-crlite (MPL-2.0, //third_party/rust).

use clubcard_crlite::{CRLiteClubcard, CRLiteKey, CRLiteStatus, IssuerSpkiHash, LogId, Timestamp};

#[cxx::bridge(namespace = "loafer::crlite")]
mod ffi {
    #[derive(Debug)]
    enum Answer {
        // No part of the list says anything about this certificate.
        Unknown,
        Good,
        Revoked,
    }

    extern "Rust" {
        type Filters;

        fn new_filters() -> Box<Filters>;

        // One file of the list, the full one or a daily part. What was wrong
        // with it, or empty.
        fn add(self: &mut Filters, bytes: &[u8]) -> String;

        // `issuer` is the SHA-256 of the issuer's public key (SPKI),
        // `key_hash` the SHA-256 of that and `serial` together. Each log id
        // is 32 bytes of `log_ids`, its timestamp (ms) in `timestamps`.
        fn check(
            self: &Filters,
            issuer: &[u8; 32],
            serial: &[u8],
            key_hash: &[u8; 32],
            log_ids: &[u8],
            timestamps: &[u64],
        ) -> Answer;
    }
}

use ffi::Answer;

pub struct Filters(Vec<CRLiteClubcard>);

fn new_filters() -> Box<Filters> {
    Box::new(Filters(Vec::new()))
}

impl Filters {
    fn add(&mut self, bytes: &[u8]) -> String {
        match CRLiteClubcard::from_bytes(bytes) {
            Ok(filter) => {
                self.0.push(filter);
                String::new()
            }
            Err(error) => error.to_string(),
        }
    }

    fn check(
        &self,
        issuer: &[u8; 32],
        serial: &[u8],
        key_hash: &[u8; 32],
        log_ids: &[u8],
        timestamps: &[u64],
    ) -> Answer {
        let issuer = IssuerSpkiHash(*issuer);
        let key = CRLiteKey::with_hash(&issuer, serial, *key_hash);
        let mut answer = Answer::Unknown;
        // A daily part holds only what was cancelled since the one before, so
        // "good" in one is no answer until every one has been asked.
        for filter in &self.0 {
            let logged = log_ids
                .chunks_exact(32)
                .zip(timestamps)
                .map(|(id, time)| (LogId(id.try_into().unwrap()), Timestamp(*time)));
            match filter.contains(&key, logged) {
                CRLiteStatus::Revoked => return Answer::Revoked,
                CRLiteStatus::Good => answer = Answer::Good,
                CRLiteStatus::NotCovered | CRLiteStatus::NotEnrolled => {}
            }
        }
        answer
    }
}
