// Loafer's ad and tracker blocker (LOAF-381): the bridge to adblock-rust,
// Brave's filtering engine (MPL-2.0, //third_party/rust/adblock). One engine
// per filter list, so a block can be told an ad or a tracker by the list
// that matched.

use std::collections::HashSet;

use adblock::lists::{FilterSet, ParseOptions};
use adblock::request::Request;
use adblock::resources::{PermissionMask, Resource};

// uBO's "trusted" scriptlets carry this bit (gen-ubo-scriptlets.mjs); only
// lists parsed with it may call them.
const TRUSTED: PermissionMask = PermissionMask::from_bits(0b0000_0001);

#[cxx::bridge(namespace = "loafer::adblock")]
mod ffi {
    // What a page's own rules say (LOAF-383): the selectors to hide -- its
    // site's own, and apart from them the generic ones not keyed by a class
    // or id (LOAF-396: Leave checks those, never a site's own) -- the
    // generic ones excepted, whether generic hiding is off for it, and the
    // scriptlets to run (LOAF-384; empty without a scriptlet library).
    struct Cosmetic {
        hide_selectors: Vec<String>,
        generic_selectors: Vec<String>,
        exceptions: Vec<String>,
        generichide: bool,
        injected_script: String,
    }

    extern "Rust" {
        type Engine;

        // An engine from lists in EasyList's format: `lists` as anyone's,
        // `trusted_lists` (uBO's own) allowed uBO's trusted scriptlets, and
        // `resources_json` the scriptlets and redirect resources rules may
        // name (LOAF-384), as adblock-rust's Resource list; empty for none.
        // Rules it can't parse are skipped, and so is a resources file that
        // doesn't parse.
        fn new_engine(lists: &str, trusted_lists: &str, resources_json: &str) -> Box<Engine>;

        // `request_type` as the engine names them: "image", "script",
        // "stylesheet", "font", "media", "xmlhttprequest", "sub_frame",
        // "object", "ping", "other".
        fn should_block(self: &Engine, url: &str, source_url: &str, request_type: &str) -> bool;

        // A page's own cosmetic rules, for its URL.
        fn url_cosmetic(self: &Engine, url: &str) -> Cosmetic;

        // The generic rules that the page's class and id names call for,
        // less the page's `exceptions`.
        fn hidden_selectors(
            self: &Engine,
            classes: &Vec<String>,
            ids: &Vec<String>,
            exceptions: &Vec<String>,
        ) -> Vec<String>;
    }
}

pub struct Engine {
    engine: adblock::Engine,
    // The generic selectors adblock-rust adds to every page's own (those not
    // keyed by a class or id), to tell them from a site's own: what a host no
    // list names gets.
    generic: HashSet<String>,
}

// A host no list has rules for: its cosmetic rules are the generic ones only.
const NO_SITE: &str = "https://loafer-generic.invalid/";

fn new_engine(lists: &str, trusted_lists: &str, resources_json: &str) -> Box<Engine> {
    let mut set = FilterSet::new(false);
    set.add_filter_list(lists.to_string(), ParseOptions::default());
    if !trusted_lists.is_empty() {
        set.add_filter_list(
            trusted_lists.to_string(),
            ParseOptions { permissions: TRUSTED, ..ParseOptions::default() },
        );
    }
    let mut engine = adblock::Engine::new_with_filter_set(set);
    if !resources_json.is_empty() {
        if let Ok(resources) = serde_json::from_str::<Vec<Resource>>(resources_json) {
            engine.use_resources(resources);
        }
    }
    let generic = engine.url_cosmetic_resources(NO_SITE).hide_selectors;
    Box::new(Engine { engine, generic })
}

impl Engine {
    fn should_block(&self, url: &str, source_url: &str, request_type: &str) -> bool {
        match Request::new(url, source_url, request_type, "GET") {
            Ok(request) => self.engine.check_network_request(&request).should_block(),
            Err(_) => false,
        }
    }

    fn url_cosmetic(&self, url: &str) -> ffi::Cosmetic {
        let r = self.engine.url_cosmetic_resources(url);
        // With $generichide they're all the site's own.
        let (generic_selectors, hide_selectors): (Vec<String>, Vec<String>) = if r.generichide {
            (Vec::new(), r.hide_selectors.into_iter().collect())
        } else {
            r.hide_selectors.into_iter().partition(|s| self.generic.contains(s))
        };
        ffi::Cosmetic {
            hide_selectors,
            generic_selectors,
            exceptions: r.exceptions.into_iter().collect(),
            generichide: r.generichide,
            injected_script: r.injected_script,
        }
    }

    fn hidden_selectors(
        &self,
        classes: &Vec<String>,
        ids: &Vec<String>,
        exceptions: &Vec<String>,
    ) -> Vec<String> {
        let exceptions: HashSet<String> = exceptions.iter().cloned().collect();
        self.engine.hidden_class_id_selectors(classes, ids, &exceptions)
    }
}
