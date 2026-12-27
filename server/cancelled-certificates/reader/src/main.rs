//! Asks Mozilla's list of cancelled certificates about certificates.
//!
//!   reader <file of the list>... < questions
//!
//! Every file is read with Mozilla's own reader; one it refuses ends the
//! program with exit code 3. A question is a line of hex:
//!
//!   <SHA-256 of the issuer's public key> <serial> [<log id>:<timestamp, ms>]...
//!
//! and its answer a line: cancelled, good, or unknown when the list says
//! nothing about it.

use clubcard_crlite::{CRLiteClubcard, CRLiteKey, CRLiteStatus, IssuerSpkiHash, LogId, Timestamp};
use std::io::BufRead;
use std::process::exit;

fn hex(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 || !text.is_ascii() {
        return None;
    }
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok()).collect()
}

fn answer(list: &[CRLiteClubcard], line: &str) -> Option<&'static str> {
    let mut words = line.split_whitespace();
    let issuer = IssuerSpkiHash(hex(words.next()?)?.try_into().ok()?);
    let serial = hex(words.next()?)?;
    let mut stamps = Vec::new();
    for word in words {
        let (id, time) = word.split_once(':')?;
        stamps.push((LogId(hex(id)?.try_into().ok()?), Timestamp(time.parse().ok()?)));
    }
    let key = CRLiteKey::new(&issuer, &serial);
    let mut said = "unknown";
    for file in list {
        match file.contains(&key, stamps.iter().copied()) {
            CRLiteStatus::Revoked => return Some("cancelled"),
            CRLiteStatus::Good => said = "good",
            CRLiteStatus::NotCovered | CRLiteStatus::NotEnrolled => {}
        }
    }
    Some(said)
}

fn main() {
    let mut list = Vec::new();
    for path in std::env::args().skip(1) {
        let bytes = std::fs::read(&path).unwrap_or_else(|e| {
            eprintln!("{path}: {e}");
            exit(3)
        });
        match CRLiteClubcard::from_bytes(&bytes) {
            Ok(file) => list.push(file),
            Err(e) => {
                eprintln!("{path}: Mozilla's reader refuses it: {e}");
                exit(3)
            }
        }
    }
    if list.is_empty() {
        eprintln!("usage: reader <file of the list>... < questions");
        exit(2)
    }
    for line in std::io::stdin().lock().lines() {
        let line = line.expect("stdin");
        match answer(&list, &line) {
            Some(said) => println!("{said}"),
            None => {
                eprintln!("not a question: {line}");
                exit(2)
            }
        }
    }
}
